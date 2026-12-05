import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { ISO2, pickOutlets, embeddable, embed, pageCountries, safeSite } from '../scripts/build_outlets.mjs';

const PAGE = readFileSync(new URL('../src/world_news.html', import.meta.url), 'utf8');

test('every page country has a distinct ISO code', () => {
  const codes = pageCountries(PAGE).map((c) => c.code);
  for (const c of codes) assert.match(ISO2[c] || '', /^[A-Z]{2}$/, c);
  assert.equal(new Set(codes.map((c) => ISO2[c])).size, 196);
});

test('picks the best-known outlets, one per item and per site', () => {
  const rows = [
    { item: 'Q1', name: 'Big Paper', site: 'http://big.example/', links: 30 },
    { item: 'Q1', name: 'Big Paper', site: 'https://big.example/', links: 30 },
    { item: 'Q2', name: 'Big Paper Sunday', site: 'https://www.big.example/sunday', links: 5 },
    { item: 'Q3', name: 'Small Paper', site: 'https://small.example/', links: 2 },
    { item: 'Q4', name: 'Q4', site: 'https://nolabel.example/', links: 50 },
    { item: 'Q5', name: 'Evil', site: 'javascript:alert(1)', links: 99 },
  ];
  assert.deepEqual(pickOutlets(rows), [
    { name: 'Big Paper', url: 'https://big.example/' },
    { name: 'Small Paper', url: 'https://small.example/' },
  ]);
  assert.equal(pickOutlets(rows, 1).length, 1);
  assert.equal(safeSite('https://user:pw@x.example/'), '');
});

test('embedded JSON cannot close the script block', () => {
  const evil = { countries: { KE: [{ name: '</script><script>alert(1)</script><!--', url: 'https://x.example/' }] } };
  const s = embeddable(evil);
  assert.ok(!/<|>/.test(s));
  assert.deepEqual(JSON.parse(s), evil);
  const html = embed('<script id="outlets" type="application/json">{}</script>', evil);
  assert.equal((html.match(/<\/script>/g) || []).length, 1);
  assert.throws(() => embed('<p>no block</p>', evil), /no <script id="outlets"/);
});
