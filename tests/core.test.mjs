// Runs the page's own core script (src/world_news.html, <script id="core">) in Node.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const PAGE = readFileSync(new URL('../src/world_news.html', import.meta.url), 'utf8');
const core = (() => {
  const src = /<script id="core">([\s\S]*?)<\/script>/.exec(PAGE)[1];
  const ctx = { URL };   // the browser globals the core script uses
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.NewsCore;
})();

test('lists all 196 countries, each with a unique two-letter code and name', () => {
  assert.equal(core.COUNTRIES.length, 196);
  assert.equal(new Set(core.COUNTRIES.map((c) => c.code)).size, 196);
  assert.equal(new Set(core.COUNTRIES.map((c) => c.name)).size, 196);
  for (const c of core.COUNTRIES) assert.match(c.code, /^[A-Z]{2}$/, c.name);
  assert.ok(core.findCountry(core.CONFIG.defaultCountry));
});

test('offers the expected categories', () => {
  assert.deepEqual(Object.keys(core.CATEGORIES),
    ['top', 'politics', 'business', 'sports', 'technology', 'entertainment', 'health', 'science']);
  assert.ok(core.CATEGORIES[core.CONFIG.defaultCategory]);
});

test('search links for every country and category, last 24 hours', () => {
  for (const c of core.COUNTRIES) for (const k of Object.keys(core.CATEGORIES)) {
    const links = core.searchLinks(c, k);
    assert.equal(links.length, core.SEARCHES.length);
    for (const l of links) assert.match(l.url, /^https:\/\//);
  }
  const g = new URL(core.searchLinks(core.findCountry('KE'), 'sports')[0].url);
  assert.equal(g.searchParams.get('q'), 'Kenya sports when:1d');
  assert.equal(core.searchLinks(core.findCountry('UK'), 'top')[0].query, 'Britain');
  assert.throws(() => core.searchLinks(core.findCountry('KE'), 'nope'), /unknown/);
  assert.throws(() => core.searchLinks(core.findCountry('KE'), 'constructor'), /unknown/);
});

test('share links round-trip and reject junk', () => {
  for (const c of core.COUNTRIES) {
    const back = core.parseChoice(core.choiceHash(c.code, 'health'));
    assert.equal(back.country, c.code);
    assert.equal(back.category, 'health');
  }
  assert.deepEqual({ ...core.parseChoice('#ke') }, { country: 'KE', category: 'top' });
  for (const bad of ['', '#', '#ZZ/sports', '#KE/nope', '#KE/sports/x', '#<script>', 'javascript:1', '#KE/constructor', '#KE/toString']) {
    assert.equal(core.parseChoice(bad), null, bad);
  }
});

test('surprise me picks any country but the current one', () => {
  assert.equal(core.randomCountry('AF', () => 0).code, 'AL');
  assert.equal(core.randomCountry('AF', () => 0.999999).code, 'ZI');
  for (let i = 0; i < 200; i++) assert.notEqual(core.randomCountry('KE').code, 'KE');
});

test('page loads nothing third-party and fetches nothing', () => {
  assert.ok(!/<script[^>]+src=/i.test(PAGE));
  assert.ok(!/<link[^>]+stylesheet/i.test(PAGE));
  assert.ok(!/@import|@font-face/i.test(PAGE));
  assert.ok(!/\bfetch\(|XMLHttpRequest/.test(PAGE));
});

test('outlets: only well-formed http(s) entries reach the page', () => {
  const data = { countries: { KE: [
    { name: 'Daily Nation', url: 'https://nation.africa/' },
    { name: 'Bad', url: 'javascript:alert(1)' },
    { name: 'Data', url: 'data:text/html,hi' },
    { name: '', url: 'https://x.example/' },
    { name: 'No url' },
    null,
    { name: 'Plain http', url: 'http://www.example.co.ke/news' },
  ] } };
  const out = core.outletsFor(data, 'KE');
  assert.deepEqual(out.map((o) => o.host), ['nation.africa', 'example.co.ke']);
  assert.deepEqual([...core.outletsFor(data, 'ZZ')], []);
  assert.deepEqual([...core.outletsFor(data, 'constructor')], []);
  assert.deepEqual([...core.outletsFor({ countries: { KE: 'oops' } }, 'KE')], []);
  assert.deepEqual([...core.outletsFor(null, 'KE')], []);
});

test('embedded outlet data parses and covers known codes only', () => {
  const block = /<script id="outlets" type="application\/json">([\s\S]*?)<\/script>/.exec(PAGE)[1];
  const data = JSON.parse(block);
  const codes = new Set(core.COUNTRIES.map((c) => c.code));
  for (const code of Object.keys(data.countries)) assert.ok(codes.has(code), code);
  assert.ok(!/<\/script|<!--/i.test(block));
});
