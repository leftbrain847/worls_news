// Runs the page's own core script (src/world_news.html, <script id="core">) in Node, against a fake news service.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const PAGE = readFileSync(new URL('../src/world_news.html', import.meta.url), 'utf8');
const core = (() => {
  const src = /<script id="core">([\s\S]*?)<\/script>/.exec(PAGE)[1];
  const ctx = { URL, URLSearchParams, Set, Date };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.NewsCore;
})();

const art = (title, domain, seendate = '20261204T120000Z', url = `https://${domain}/${encodeURIComponent(title)}`) =>
  ({ title, domain, url, seendate, language: 'English', sourcecountry: 'Kenya' });
const reply = (articles) => JSON.stringify({ articles });
const WORDS = ['river', 'budget', 'stadium', 'airline', 'harvest', 'museum', 'railway', 'drought', 'festival', 'vaccine',
  'satellite', 'election', 'bridge', 'coffee', 'tourism', 'refinery', 'wildlife', 'currency', 'school', 'pipeline'];
// n headlines with no words in common, so each is its own story
const distinct = (n, prefix, domain) => Array.from({ length: n }, (_, i) =>
  art(`${WORDS[i]} ${prefix}${i}`, `${domain}${i}.com`));

test('lists all 196 countries, each with a unique two-letter code and name', () => {
  assert.equal(core.COUNTRIES.length, 196);
  assert.equal(new Set(core.COUNTRIES.map((c) => c.code)).size, 196);
  assert.equal(new Set(core.COUNTRIES.map((c) => c.name)).size, 196);
  for (const c of core.COUNTRIES) assert.match(c.code, /^[A-Z]{2}$/, c.name);
  assert.ok(core.findCountry(core.CONFIG.defaultCountry));
});

test('offers the expected categories', () => {
  for (const k of ['top', 'politics', 'business', 'sports', 'technology', 'entertainment', 'health', 'science']) {
    assert.ok(core.CATEGORIES[k], k);
  }
  assert.ok(core.CATEGORIES[core.CONFIG.defaultCategory]);
});

test('builds source and mention queries', () => {
  const ke = core.findCountry('KE');
  assert.equal(core.buildQuery(ke, 'top'), 'sourcecountry:KE');
  const q = core.buildQuery(ke, 'technology', { englishOnly: true });
  assert.match(q, /^sourcecountry:KE \(technology OR tech OR .*"artificial intelligence".*\) sourcelang:english$/);
  assert.equal(core.buildQuery(core.findCountry('UK'), 'top', { mode: 'mention' }), '"Britain"');
  assert.throws(() => core.buildQuery(ke, 'nope'), /unknown/);
});

test('url asks for a 24h article list as JSON, ranked by relevance', () => {
  const u = new URL(core.buildUrl('sourcecountry:KE'));
  assert.equal(u.origin + u.pathname, 'https://api.gdeltproject.org/api/v2/doc/doc');
  assert.equal(u.searchParams.get('query'), 'sourcecountry:KE');
  assert.equal(u.searchParams.get('mode'), 'artlist');
  assert.equal(u.searchParams.get('format'), 'json');
  assert.equal(u.searchParams.get('timespan'), '24h');
});

test('parses replies: empty, plain-text errors, unsafe links', () => {
  assert.deepEqual(core.parseResponse('{}'), []);
  assert.deepEqual(core.parseResponse(''), []);
  assert.throws(() => core.parseResponse('Your search contained a keyword that is too short.'), /news service said/);
  const out = core.parseResponse(reply([art('Fine', 'a.com'), { title: 'Bad', url: 'javascript:alert(1)', domain: 'x' }]));
  assert.equal(out.length, 1);
  assert.equal(out[0].seen.toISOString(), '2026-12-04T12:00:00.000Z');
});

test('groups the same story across outlets and ranks by outlet count', () => {
  const arts = core.parseResponse(reply([
    art('Local market reopens downtown', 'solo.com'),
    art('Kenya wins the rugby sevens final in Dubai - Daily Nation', 'nation.africa'),
    art('Kenya wins rugby sevens final in Dubai', 'standardmedia.co.ke'),
    art('Kenya wins the rugby sevens final in Dubai | The Star', 'the-star.co.ke'),
  ]));
  const ranked = core.rankStories(core.groupStories(arts));
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].domains.size, 3);
  assert.equal(ranked[1].lead.domain, 'solo.com');
});

test('end to end: tops up with stories naming the country when local outlets give fewer than 10', async () => {
  const calls = [];
  const local = distinct(4, 'loc', 'local');
  const abroad = distinct(12, 'abr', 'abroad');
  const fetchText = async (url) => {
    const q = new URL(url).searchParams.get('query');
    calls.push(q);
    return reply(q.startsWith('sourcecountry:') ? local : abroad);
  };
  const r = await core.loadTrending({ countryCode: 'KE', categoryKey: 'business', fetchText });
  assert.deepEqual(calls.map((q) => q.split(' ')[0]), ['sourcecountry:KE', '"Kenya"']);
  assert.equal(r.widened, true);
  assert.equal(r.stories.length, 10);
});

test('end to end: one request when local outlets already give 10 stories', async () => {
  let n = 0;
  const many = distinct(15, 'jp', 'site');
  const r = await core.loadTrending({ countryCode: 'JA', categoryKey: 'sports', fetchText: async () => { n++; return reply(many); } });
  assert.equal(n, 1);
  assert.equal(r.stories.length, 10);
});

test('end to end: keeps first-query stories when the wider query fails', async () => {
  let n = 0;
  const r = await core.loadTrending({ countryCode: 'TV', categoryKey: 'top', fetchText: async () => {
    if (n++ === 0) return reply(distinct(3, 'tv', 'tuvalu'));
    throw new Error('busy');
  } });
  assert.equal(r.stories.length, 3);
  assert.equal(r.widened, false);
  await assert.rejects(core.loadTrending({ countryCode: 'TV', categoryKey: 'top', fetchText: async () => { throw new Error('busy'); } }), /busy/);
});

test('search links for every country and category, last 24 hours', () => {
  for (const c of core.COUNTRIES) for (const k of Object.keys(core.CATEGORIES)) {
    const links = core.searchLinks(c, k);
    assert.equal(links.length, 3);
    for (const l of links) assert.match(l.url, /^https:\/\//);
  }
  const g = new URL(core.searchLinks(core.findCountry('KE'), 'sports')[0].url);
  assert.equal(g.searchParams.get('q'), 'Kenya sports when:1d');
});

test('time labels', () => {
  const now = new Date('2026-12-04T12:00:00Z');
  assert.equal(core.timeAgo(new Date('2026-12-04T11:45:00Z'), now), '15 min ago');
  assert.equal(core.timeAgo(new Date('2026-12-04T07:00:00Z'), now), '5 h ago');
  assert.equal(core.timeAgo(null, now), '');
});

test('page loads nothing third-party', () => {
  assert.ok(!/<script[^>]+src=/i.test(PAGE));
  assert.ok(!/<link[^>]+stylesheet/i.test(PAGE));
  assert.ok(!/@import|@font-face/i.test(PAGE));
});
