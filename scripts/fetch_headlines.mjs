#!/usr/bin/env node
// Daily headlines: read each country's outlets' RSS/Atom feeds, group stories several outlets are running, and write
// the top 10 per category to <out>/headlines/<CODE>.json for the page to load.
//   node scripts/fetch_headlines.mjs <out-dir> [CODE ...]
// Outlets come from data/outlets.json (Wikidata). Feeds are found on each outlet's homepage (<link rel="alternate">)
// and remembered in <out>/feeds.json, so later runs fetch only the feeds. Runs in .github/workflows/headlines.yml with
// no token in its environment; everything it reads from the web is treated as untrusted text.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const CONFIG = {
  userAgent: 'world-news-sprint-page/0.1 (+https://github.com/leftbrain847/worls_news)',
  timeoutMs: 10000,
  maxBytes: 3 * 1024 * 1024,   // a feed or homepage bigger than this is skipped
  parseChars: 512 * 1024,      // only this much of a page is parsed (keeps the regexes fast on hostile input)
  maxUrl: 2048,                // longer story or feed links are dropped
  maxBlock: 32 * 1024,         // a feed item bigger than this is skipped
  maxField: 8 * 1024,          // text decoded from one field (title, link, date) is cut to this
  concurrency: 8,
  windowHours: 36,             // stories newer than this count (a daily run, so a little over a day)
  perCategory: 10,
  maxFeedsPerOutlet: 2,
  rediscoverDays: 7,           // outlets with no feed found are retried after this many days
  similarity: 0.5,             // headline word overlap (Jaccard) for two items to count as one story
  fallbackPaths: ['/feed', '/rss', '/rss.xml'],
};

// Keyword tags; "top" is every story. Words match whole words in the headline, case-insensitive.
export const CATEGORIES = {
  top: [],
  politics: ['election', 'elections', 'parliament', 'president', 'minister', 'government', 'senate', 'congress', 'opposition', 'vote', 'voters', 'party', 'policy', 'prime minister', 'cabinet', 'diplomat', 'sanctions', 'protest', 'protests'],
  business: ['economy', 'economic', 'business', 'market', 'markets', 'stocks', 'shares', 'inflation', 'company', 'companies', 'trade', 'bank', 'banks', 'investment', 'investors', 'oil', 'prices', 'gdp', 'tariff', 'tariffs', 'startup', 'profit', 'revenue'],
  sports: ['sport', 'sports', 'football', 'soccer', 'cricket', 'basketball', 'tennis', 'rugby', 'match', 'league', 'olympic', 'olympics', 'cup', 'coach', 'goal', 'championship', 'tournament', 'fifa', 'nba', 'nfl', 'athletics', 'marathon', 'golf', 'boxing', 'f1'],
  technology: ['technology', 'tech', 'software', 'ai', 'artificial intelligence', 'smartphone', 'cyber', 'cyberattack', 'internet', 'app', 'apple', 'google', 'microsoft', 'chip', 'chips', 'digital', 'robot', 'telecom', '5g', 'hackers'],
  entertainment: ['film', 'movie', 'movies', 'music', 'celebrity', 'actor', 'actress', 'singer', 'television', 'tv', 'concert', 'album', 'festival', 'netflix', 'oscar', 'grammy'],
  health: ['health', 'hospital', 'hospitals', 'disease', 'vaccine', 'vaccines', 'outbreak', 'medical', 'doctors', 'virus', 'cancer', 'patients', 'covid', 'malaria', 'cholera', 'mental health', 'drug', 'drugs'],
  science: ['science', 'scientists', 'research', 'researchers', 'space', 'climate', 'study', 'discovery', 'nasa', 'planet', 'species', 'fossil', 'rocket', 'satellite', 'earthquake', 'environment', 'wildlife'],
};

const STOP = new Set(('the and for with from that this have has had are was were will would into over after about than then '
  + 'they them their there what when where which while who whom why how its not but you your our out new news says said say '
  + 'amid more most also just can could may might live update updates video watch photos').split(' '));

// ---------- parsing (pure) ----------

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decode(s) {
  return String(s || '').slice(0, CONFIG.maxField)   // bounded input keeps the lazy CDATA match cheap
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^<>]*>/g, ' ')                      // feeds put markup in titles; keep the text only
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
      }
      return ENT[e.toLowerCase()] ?? m;
    })
    .replace(/<[^<>]*>/g, ' ')                      // markup that was entity-encoded
    .replace(/\s+/g, ' ')
    .trim();
}

export function safeUrl(u, base) {
  try {
    const url = new URL(String(u).trim().slice(0, CONFIG.maxUrl + 1), base);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
      && url.href.length <= CONFIG.maxUrl ? url.href : '';
  } catch { return ''; }
}

// Linear-time scanning: find an opening tag, then its closing tag once from there. (A lazy
// `<x>([\s\S]*?)</x>` regex rescans to the end for every unclosed opener: quadratic on hostile input.)
const esc = (name) => name.replace(/[^a-z0-9]/gi, (c) => '\\' + c);
function element(text, names, from = 0) {
  const open = new RegExp(`<(${names.map(esc).join('|')})(?:\\s[^<>]*)?>`, 'gi');
  open.lastIndex = from;
  const m = open.exec(text);
  if (!m) return null;
  const close = new RegExp(`</${esc(m[1])}\\s*>`, 'gi');
  close.lastIndex = open.lastIndex;
  const c = close.exec(text);
  if (!c) return null;                       // unclosed: nothing after it can close either, so stop
  return { inner: text.slice(open.lastIndex, c.index), end: close.lastIndex };
}
const tag = (block, name) => element(block, [name])?.inner ?? '';

// RSS <item> and Atom <entry> -> [{ title, url, date }]
export function parseFeed(xml, base) {
  const out = [];
  const text = String(xml || '').slice(0, CONFIG.parseChars);
  for (let pos = 0, el; (el = element(text, ['item', 'entry'], pos)); pos = el.end) {
    const block = el.inner;
    if (block.length > CONFIG.maxBlock) continue;
    const title = decode(tag(block, 'title')).slice(0, 240);
    let link = decode(tag(block, 'link'));
    if (!link) {
      const links = (block.match(/<link\b[^<>]*>/gi) || []).filter((t) => t.length <= 2048);
      const alt = links.find((t) => /rel=["']?alternate\b/i.test(t)) || links.find((t) => /href=/i.test(t));
      const href = alt && /href=["']([^"']+)["']/i.exec(alt);
      link = href ? decode(href[1]) : '';
    }
    if (!link) link = decode(tag(block, 'guid'));
    const url = safeUrl(link, base);
    const raw = decode(tag(block, 'pubDate') || tag(block, 'published') || tag(block, 'updated') || tag(block, 'dc:date'));
    const t = Date.parse(raw);
    if (title && url) out.push({ title, url, date: Number.isNaN(t) ? null : new Date(t).toISOString() });
  }
  return out;
}

// <link rel="alternate" type="application/rss+xml|atom+xml" href="..."> on a homepage -> feed URLs
export function discoverFeeds(html, base) {
  const found = [];
  for (const m of String(html || '').slice(0, CONFIG.parseChars).matchAll(/<link\b[^<>]*>/gi)) {
    const t = m[0];
    if (t.length > 2048) continue;
    if (!/rel=["']?[^"'>]*alternate/i.test(t) || !/type=["']?application\/(rss|atom)\+xml/i.test(t)) continue;
    const href = /href=["']([^"']+)["']/i.exec(t);
    const u = href && safeUrl(decode(href[1]), base);
    if (u && !/comments/i.test(u) && !found.includes(u)) found.push(u);
  }
  return found;
}

// ---------- grouping and ranking (pure) ----------

export function tokens(title) {
  const t = title.replace(/\s+[-|–—]\s+[^-|–—]{2,40}$/, '').toLowerCase();
  const words = t.match(/[\p{L}\p{N}]+/gu) || [];
  return new Set(words.filter((w) => w.length > 2 && !STOP.has(w)));
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / (a.size + b.size - n);
}

export function categoriesOf(title) {
  const t = ` ${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  return Object.entries(CATEGORIES).filter(([k, words]) => k === 'top' || words.some((w) => t.includes(` ${w} `))).map(([k]) => k);
}

// items: [{ title, url, date, outlet, host }] -> { category: [story, ...] }, stories most-covered first, then newest
export function rankCountry(items, now = new Date(), cfg = CONFIG) {
  const since = now.getTime() - cfg.windowHours * 3600e3;
  const fresh = items.filter((i) => i.date && Date.parse(i.date) >= since && Date.parse(i.date) <= now.getTime() + 3600e3);
  const stories = [];
  const seen = new Set();
  for (const it of fresh.sort((a, b) => Date.parse(b.date) - Date.parse(a.date))) {
    if (seen.has(it.url)) continue;
    seen.add(it.url);
    const tk = tokens(it.title);
    const hit = stories.find((s) => jaccard(s.tokens, tk) >= cfg.similarity);
    if (hit) { hit.outlets.add(it.outlet); continue; }
    stories.push({ tokens: tk, lead: it, outlets: new Set([it.outlet]) });
  }
  stories.sort((a, b) => b.outlets.size - a.outlets.size || Date.parse(b.lead.date) - Date.parse(a.lead.date));
  const out = Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, []]));
  for (const s of stories) {
    const story = { title: s.lead.title, url: s.lead.url, outlet: s.lead.outlet, date: s.lead.date, outlets: s.outlets.size };
    for (const k of categoriesOf(s.lead.title)) if (out[k].length < cfg.perCategory) out[k].push(story);
  }
  return out;
}

// ---------- network ----------

export async function get(url, cfg = CONFIG) {
  const res = await fetch(url, {
    headers: { 'User-Agent': cfg.userAgent, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8' },
    redirect: 'follow',
    signal: AbortSignal.timeout(cfg.timeoutMs),
  });
  // Every response body is either read to the end or cancelled: a body left paused can crash
  // Node's HTTP client later, outside any try/catch, when the server closes the socket.
  const drop = (why) => { res.body?.cancel().catch(() => {}); throw new Error(why); };
  if (!res.ok) drop(`HTTP ${res.status}`);
  if (Number(res.headers.get('content-length') || 0) > cfg.maxBytes) drop('too big');
  if (!res.body) return { text: '', url: res.url || url };
  const reader = res.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > cfg.maxBytes) { reader.cancel().catch(() => {}); throw new Error('too big'); }
    parts.push(value);
  }
  const buf = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { buf.set(p, at); at += p.length; }
  return { text: new TextDecoder('utf-8', { fatal: false }).decode(buf), url: res.url || url };
}

// Backstop: an internal assertion in Node's HTTP client (undici) on one bad connection must not end
// the whole run. Only errors raised inside undici are contained; anything else still crashes.
let contained = 0;
export function containUndici(err) {
  if (!String(err?.stack || '').includes('undici')) return false;
  if (!contained++) console.warn(`contained an HTTP client error: ${err.message}`);
  return true;
}

async function pool(list, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) { const k = i++; await fn(list[k], k); }
  }));
}

async function findFeeds(site, cfg) {
  try {
    const home = await get(site, cfg);
    const feeds = discoverFeeds(home.text, home.url).slice(0, cfg.maxFeedsPerOutlet);
    if (feeds.length) return feeds;
  } catch { /* try the usual paths */ }
  for (const p of cfg.fallbackPaths) {
    const u = safeUrl(p, site);
    try {
      const f = await get(u, cfg);
      if (parseFeed(f.text, f.url).length) return [f.url];
    } catch { /* next */ }
  }
  return [];
}

async function main(outDir, only) {
  const cfg = CONFIG;
  const outlets = JSON.parse(readFileSync(new URL('../data/outlets.json', import.meta.url), 'utf8')).countries;
  const codes = Object.keys(outlets).filter((c) => !only.length || only.includes(c));
  const cachePath = join(outDir, 'feeds.json');
  const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {};
  const now = new Date();
  const jobs = codes.flatMap((code) => outlets[code].map((o) => ({ code, ...o })));

  // 1. feeds per outlet (cached; outlets with none are retried weekly)
  await pool(jobs, cfg.concurrency, async (j) => {
    const c = cache[j.url];
    const stale = !c || (!c.feeds.length && now - Date.parse(c.checked) > cfg.rediscoverDays * 86400e3);
    if (stale) cache[j.url] = { feeds: await findFeeds(j.url, cfg), checked: now.toISOString() };
  });

  // 2. items per feed
  const items = Object.fromEntries(codes.map((c) => [c, []]));
  let feedsOk = 0, feedsFailed = 0;
  const tasks = jobs.flatMap((j) => cache[j.url].feeds.map((feed) => ({ ...j, feed })));
  await pool(tasks, cfg.concurrency, async (t) => {
    try {
      const f = await get(t.feed, cfg);
      for (const it of parseFeed(f.text, f.url)) items[t.code].push({ ...it, outlet: t.name });
      feedsOk++;
    } catch { feedsFailed++; }
  });

  // 3. rank and write one small file per country
  mkdirSync(join(outDir, 'headlines'), { recursive: true });
  const summary = { generated: now.toISOString(), feedsOk, feedsFailed, countries: {} };
  for (const code of codes) {
    const ranked = rankCountry(items[code], now, cfg);
    writeFileSync(join(outDir, 'headlines', `${code}.json`), JSON.stringify({ generated: now.toISOString(), categories: ranked }));
    summary.countries[code] = {
      outlets: outlets[code].length,
      withFeeds: outlets[code].filter((o) => cache[o.url] && cache[o.url].feeds.length).length,
      top: ranked.top.length,
    };
  }
  writeFileSync(cachePath, JSON.stringify(cache, null, 1));
  writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 1));
  const n = Object.values(summary.countries);
  console.log(`feeds ok ${feedsOk}, failed ${feedsFailed}; countries with headlines ${n.filter((c) => c.top).length}/${n.length}; `
    + `with a full top 10 ${n.filter((c) => c.top >= cfg.perCategory).length}; contained HTTP client errors ${contained}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [outDir, ...only] = process.argv.slice(2);
  if (!outDir) { console.error('usage: node scripts/fetch_headlines.mjs <out-dir> [CODE ...]'); process.exit(2); }
  process.on('uncaughtException', (e) => { if (!containUndici(e)) { console.error(e); process.exit(1); } });
  main(outDir, only).catch((e) => { console.error(`fetch_headlines: ${e.message}`); process.exit(1); });
}
