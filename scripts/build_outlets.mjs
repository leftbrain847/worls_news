#!/usr/bin/env node
// Builds each country's main news outlets from Wikidata (CC0) and embeds them in the page, so the page fetches nothing.
//   node scripts/build_outlets.mjs            # all 196 countries, ~15 min (one query at a time, politely)
//   node scripts/build_outlets.mjs KE US      # just these page codes; others keep their current list
// Writes data/outlets.json and the <script id="outlets"> block in src/world_news.html. Re-run any time; then refresh
// the living version (node scripts/snapshot.mjs src/world_news.html --live --public).
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';

export const CONFIG = {
  endpoint: 'https://query.wikidata.org/sparql',
  userAgent: 'world-news-sprint-page/0.1 (https://github.com/leftbrain847/worls_news)',
  perCountry: 8,          // outlets kept per country
  perType: 15,            // candidates fetched per outlet type
  popularFloor: 5,        // first pass: outlets in 5+ Wikipedias (keeps big countries fast); small countries get a second pass
  gapMs: 300,             // pause between queries
  timeoutMs: 70000,
  // newspaper, daily newspaper, news website, news agency, online newspaper
  types: ['Q11032', 'Q1110794', 'Q17232649', 'Q192283', 'Q1153191'],
};

// page code (FIPS 10-4) -> ISO 3166-1 alpha-2, which Wikidata stores as P297. Checked against Wikidata: all 196 resolve.
export const ISO2 = { AF: 'AF', AL: 'AL', AG: 'DZ', AN: 'AD', AO: 'AO', AC: 'AG', AR: 'AR', AM: 'AM', AS: 'AU', AU: 'AT', AJ: 'AZ', BF: 'BS', BA: 'BH', BG: 'BD', BB: 'BB', BO: 'BY', BE: 'BE', BH: 'BZ', BN: 'BJ', BT: 'BT', BL: 'BO', BK: 'BA', BC: 'BW', BR: 'BR', BX: 'BN', BU: 'BG', UV: 'BF', BY: 'BI', CV: 'CV', CB: 'KH', CM: 'CM', CA: 'CA', CT: 'CF', CD: 'TD', CI: 'CL', CH: 'CN', CO: 'CO', CN: 'KM', CF: 'CG', CG: 'CD', CS: 'CR', IV: 'CI', HR: 'HR', CU: 'CU', CY: 'CY', EZ: 'CZ', DA: 'DK', DJ: 'DJ', DO: 'DM', DR: 'DO', EC: 'EC', EG: 'EG', ES: 'SV', EK: 'GQ', ER: 'ER', EN: 'EE', WZ: 'SZ', ET: 'ET', FJ: 'FJ', FI: 'FI', FR: 'FR', GB: 'GA', GA: 'GM', GG: 'GE', GM: 'DE', GH: 'GH', GR: 'GR', GJ: 'GD', GT: 'GT', GV: 'GN', PU: 'GW', GY: 'GY', HA: 'HT', VT: 'VA', HO: 'HN', HU: 'HU', IC: 'IS', IN: 'IN', ID: 'ID', IR: 'IR', IZ: 'IQ', EI: 'IE', IS: 'IL', IT: 'IT', JM: 'JM', JA: 'JP', JO: 'JO', KZ: 'KZ', KE: 'KE', KR: 'KI', KN: 'KP', KS: 'KR', KU: 'KW', KG: 'KG', LA: 'LA', LG: 'LV', LE: 'LB', LT: 'LS', LI: 'LR', LY: 'LY', LS: 'LI', LH: 'LT', LU: 'LU', MA: 'MG', MI: 'MW', MY: 'MY', MV: 'MV', ML: 'ML', MT: 'MT', RM: 'MH', MR: 'MR', MP: 'MU', MX: 'MX', FM: 'FM', MD: 'MD', MN: 'MC', MG: 'MN', MJ: 'ME', MO: 'MA', MZ: 'MZ', BM: 'MM', WA: 'NA', NR: 'NR', NP: 'NP', NL: 'NL', NZ: 'NZ', NU: 'NI', NG: 'NE', NI: 'NG', MK: 'MK', NO: 'NO', MU: 'OM', PK: 'PK', PS: 'PW', WE: 'PS', PM: 'PA', PP: 'PG', PA: 'PY', PE: 'PE', RP: 'PH', PL: 'PL', PO: 'PT', QA: 'QA', RO: 'RO', RS: 'RU', RW: 'RW', SC: 'KN', ST: 'LC', VC: 'VC', WS: 'WS', SM: 'SM', TP: 'ST', SA: 'SA', SG: 'SN', RI: 'RS', SE: 'SC', SL: 'SL', SN: 'SG', LO: 'SK', SI: 'SI', BP: 'SB', SO: 'SO', SF: 'ZA', OD: 'SS', SP: 'ES', CE: 'LK', SU: 'SD', NS: 'SR', SW: 'SE', SZ: 'CH', SY: 'SY', TW: 'TW', TI: 'TJ', TZ: 'TZ', TH: 'TH', TT: 'TL', TO: 'TG', TN: 'TO', TD: 'TT', TS: 'TN', TU: 'TR', TX: 'TM', TV: 'TV', UG: 'UG', UP: 'UA', AE: 'AE', UK: 'GB', US: 'US', UY: 'UY', UZ: 'UZ', NH: 'VU', VE: 'VE', VM: 'VN', YM: 'YE', ZA: 'ZM', ZI: 'ZW' };

const PAGE = new URL('../src/world_news.html', import.meta.url);
const DATA = new URL('../data/outlets.json', import.meta.url);
const BLOCK = /(<script id="outlets" type="application\/json">)([\s\S]*?)(<\/script>)/;

export function pageCountries(html) {
  const src = /<script id="core">([\s\S]*?)<\/script>/.exec(html)[1];
  const ctx = { URL };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.NewsCore.COUNTRIES;
}

export function safeSite(u) {
  try {
    const url = new URL(String(u));
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

// rows: [{ item, name, site, links }] -> top outlets, one per item and per site host, best-known first.
export function pickOutlets(rows, n = CONFIG.perCountry) {
  const byItem = new Map();
  for (const r of rows) {
    const site = safeSite(r.site);
    const name = String(r.name || '').replace(/\s+/g, ' ').trim();
    if (!site || !name || /^Q\d+$/.test(name)) continue;
    const prev = byItem.get(r.item);
    // prefer an https address for the same outlet
    if (!prev || (site.startsWith('https:') && !prev.url.startsWith('https:'))) byItem.set(r.item, { name, url: site, links: Number(r.links) || 0 });
  }
  const seenHost = new Set();
  return [...byItem.values()]
    .sort((a, b) => b.links - a.links || a.name.localeCompare(b.name))
    .filter((o) => { const h = new URL(o.url).hostname.replace(/^www\./, ''); if (seenHost.has(h)) return false; seenHost.add(h); return true; })
    .slice(0, n)
    .map(({ name, url }) => ({ name, url }));
}

// JSON that is safe inside <script>: no "</script>" or "<!--" can close or confuse the block.
export function embeddable(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function embed(html, outlets) {
  if (!BLOCK.test(html)) throw new Error('page has no <script id="outlets" type="application/json"> block');
  return html.replace(BLOCK, (_, open, __, close) => `${open}${embeddable(outlets)}${close}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function sparql(query) {
  await sleep(CONFIG.gapMs);
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(CONFIG.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json', 'User-Agent': CONFIG.userAgent },
      body: new URLSearchParams({ query }),
      signal: AbortSignal.timeout(CONFIG.timeoutMs),
    }).catch((e) => ({ ok: false, status: String(e.name) }));
    if (res.ok) return (await res.json()).results.bindings;
    if (attempt < 2) await sleep(5000 * (attempt + 1));
    else throw new Error(`Wikidata answered ${res.status}`);
  }
}
const val = (b, k) => (b[k] ? b[k].value : '');
const qid = (uri) => uri.replace('http://www.wikidata.org/entity/', '');

async function countryItems(isoCodes) {
  const rows = await sparql(`SELECT ?iso ?c WHERE { VALUES ?iso { ${isoCodes.map((c) => `"${c}"`).join(' ')} } ?c wdt:P297 ?iso. }`);
  return Object.fromEntries(rows.map((b) => [val(b, 'iso'), qid(val(b, 'c'))]));
}

async function candidates(countryQid, floor) {
  const found = new Map();
  for (const t of CONFIG.types) {
    const rows = await sparql(`SELECT ?o ?links WHERE { ?o wdt:P31 wd:${t}; wdt:P17 wd:${countryQid}; wikibase:sitelinks ?links. `
      + `${floor ? `FILTER(?links >= ${floor}) ` : ''}} ORDER BY DESC(?links) LIMIT ${CONFIG.perType}`);
    for (const b of rows) found.set(qid(val(b, 'o')), Number(val(b, 'links')));
  }
  return found;
}

async function details(items) {
  if (!items.size) return [];
  const rows = await sparql(`SELECT ?o ?site ?name WHERE { VALUES ?o { ${[...items.keys()].map((q) => `wd:${q}`).join(' ')} } `
    + '?o wdt:P856 ?site. FILTER NOT EXISTS { ?o wdt:P576 ?ended } '
    + 'OPTIONAL { ?o rdfs:label ?en. FILTER(LANG(?en) = "en") } OPTIONAL { ?o rdfs:label ?mul. FILTER(LANG(?mul) = "mul") } '
    + 'BIND(COALESCE(?en, ?mul) AS ?name) }');
  return rows.map((b) => ({ item: qid(val(b, 'o')), site: val(b, 'site'), name: val(b, 'name'), links: items.get(qid(val(b, 'o'))) }));
}

async function main(only) {
  const html = readFileSync(PAGE, 'utf8');
  const countries = pageCountries(html).filter((c) => !only.length || only.includes(c.code));
  if (only.length && countries.length !== only.length) throw new Error(`unknown page code in: ${only.join(' ')}`);
  let out = { source: 'Wikidata (CC0)', generated: '', countries: {} };
  try { out = JSON.parse(readFileSync(DATA, 'utf8')); } catch { /* first run */ }
  const items = await countryItems(countries.map((c) => ISO2[c.code]));
  let failed = 0;
  for (const c of countries) {
    try {
      const q = items[ISO2[c.code]];
      if (!q) throw new Error('no Wikidata item');
      let picked = pickOutlets(await details(await candidates(q, CONFIG.popularFloor)));
      if (picked.length < CONFIG.perCountry) {
        const more = await candidates(q, 0);
        picked = pickOutlets(await details(more));
      }
      out.countries[c.code] = picked;
      console.log(`${c.code} ${c.name}: ${picked.length}`);
    } catch (e) {
      failed++;
      console.log(`${c.code} ${c.name}: kept previous list (${e.message})`);
    }
  }
  out.source = 'Wikidata (CC0)';
  out.generated = new Date().toISOString().slice(0, 10);
  writeFileSync(DATA, JSON.stringify(out, null, 1) + '\n');
  writeFileSync(PAGE, embed(readFileSync(PAGE, 'utf8'), out));   // re-read: the page may have changed during the run
  console.log(`done: ${countries.length - failed} countries updated, ${failed} kept their previous list`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => { console.error(`build_outlets: ${e.message}`); process.exit(1); });
}
