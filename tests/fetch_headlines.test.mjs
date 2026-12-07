import { test } from 'node:test';
import assert from 'node:assert';
import { parseFeed, discoverFeeds, decode, categoriesOf, rankCountry, CONFIG, get, containUndici } from '../scripts/fetch_headlines.mjs';
import { createServer } from 'node:http';

const RSS = `<?xml version="1.0"?><rss><channel><title>Daily Nation</title>
<item><title><![CDATA[Kenya wins <b>rugby</b> sevens final]]></title><link>https://nation.africa/sport/1</link>
<pubDate>Fri, 04 Dec 2026 10:00:00 GMT</pubDate></item>
<item><title>Parliament passes budget &amp; tax bill</title><link>/news/2</link><pubDate>Fri, 04 Dec 2026 09:00:00 GMT</pubDate></item>
<item><title>Evil</title><link>javascript:alert(1)</link></item>
<item><title>&lt;script&gt;alert(1)&lt;/script&gt;Clean title</title><link>https://nation.africa/3</link></item>
</channel></rss>`;

const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html">Storm hits coast</title>
<link rel="alternate" href="https://example.com/a"/><updated>2026-12-04T08:00:00Z</updated></entry></feed>`;

test('parses RSS: CDATA, entities, relative links; drops unsafe links and markup', () => {
  const items = parseFeed(RSS, 'https://nation.africa/rss');
  assert.deepEqual(items.map((i) => i.title), ['Kenya wins rugby sevens final', 'Parliament passes budget & tax bill', 'alert(1) Clean title']);
  assert.equal(items[1].url, 'https://nation.africa/news/2');
  assert.equal(items[0].date, '2026-12-04T10:00:00.000Z');
  assert.equal(items[2].date, null);
  assert.ok(!items.some((i) => /javascript|<|>/.test(i.url + i.title)));
});

test('parses Atom entries', () => {
  assert.deepEqual(parseFeed(ATOM, 'https://example.com/'), [{ title: 'Storm hits coast', url: 'https://example.com/a', date: '2026-12-04T08:00:00.000Z' }]);
  assert.deepEqual(parseFeed('not xml at all', 'https://x.example/'), []);
});

test('finds feeds advertised on a homepage, skipping comment feeds', () => {
  const html = `<head><link rel="alternate" type="application/rss+xml" href="/feed/">
    <link rel="alternate" type="application/rss+xml" href="/comments/feed/">
    <link rel='alternate' type='application/atom+xml' href='https://cdn.example.com/atom.xml'>
    <link rel="stylesheet" href="/x.css"><link rel="alternate" type="application/rss+xml" href="javascript:1"></head>`;
  assert.deepEqual(discoverFeeds(html, 'https://news.example.com/'), ['https://news.example.com/feed/', 'https://cdn.example.com/atom.xml']);
});

test('decodes numeric entities and strips encoded markup', () => {
  assert.equal(decode('Caf&#233; &#x2014; &lt;i&gt;news&lt;/i&gt;'), 'Café — news');
});

test('categories come from whole words in the headline', () => {
  assert.deepEqual(categoriesOf('Kenya wins rugby sevens final'), ['top', 'sports']);
  assert.deepEqual(categoriesOf('Central bank raises rates as inflation bites'), ['top', 'business']);
  assert.deepEqual(categoriesOf('Paint dries slowly'), ['top']);
  assert.ok(!categoriesOf('Captain of the team').includes('technology'));   // "ai" only as a whole word
});

test('ranks stories by how many outlets run them, then recency, within the window', () => {
  const now = new Date('2026-12-04T12:00:00Z');
  const at = (h) => new Date(now - h * 3600e3).toISOString();
  const items = [
    { title: 'Kenya wins rugby sevens final in Dubai', url: 'https://a/1', date: at(1), outlet: 'A' },
    { title: 'Kenya wins the rugby sevens final in Dubai - Star', url: 'https://b/1', date: at(2), outlet: 'B' },
    { title: 'Kenya wins rugby sevens final in Dubai', url: 'https://c/1', date: at(3), outlet: 'C' },
    { title: 'Parliament passes new budget', url: 'https://a/2', date: at(0.5), outlet: 'A' },
    { title: 'Old story about elections', url: 'https://a/3', date: at(CONFIG.windowHours + 1), outlet: 'A' },
    { title: 'Undated story', url: 'https://a/4', date: null, outlet: 'A' },
  ];
  const r = rankCountry(items, now);
  assert.deepEqual(r.top.map((s) => [s.title, s.outlets]), [['Kenya wins rugby sevens final in Dubai', 3], ['Parliament passes new budget', 1]]);
  assert.deepEqual(r.sports.map((s) => s.outlets), [3]);
  assert.deepEqual(r.politics.map((s) => s.title), ['Parliament passes new budget']);
  assert.deepEqual(Object.keys(r), ['top', 'politics', 'business', 'sports', 'technology', 'entertainment', 'health', 'science']);
});

test('caps each category at 10', () => {
  const now = new Date('2026-12-04T12:00:00Z');
  const words = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike'.split(' ');
  const items = words.map((w, i) => ({ title: `${w} ${w}x story number${i}`, url: `https://x/${i}`, date: now.toISOString(), outlet: 'X' }));
  assert.equal(rankCountry(items, now).top.length, CONFIG.perCategory);
});

test('hostile input parses in linear time and long links are dropped', () => {
  const big = 3 * 1024 * 1024;
  const cases = [
    () => discoverFeeds('<link'.repeat(big / 5), 'https://a.example/'),
    () => parseFeed('<item>'.repeat(big / 6), 'https://a.example/'),
    () => parseFeed('<item><title>'.repeat(big / 13), 'https://a.example/'),
    () => parseFeed('<rss><item><title>' + '<![CDATA['.repeat(big / 9), 'https://a.example/'),
    () => decode('<'.repeat(big)),
  ];
  for (const run of cases) {
    const t = Date.now();
    run();
    assert.ok(Date.now() - t < 2000, `took ${Date.now() - t} ms`);
  }
  const long = 'https://a.example/' + 'x'.repeat(3000);
  assert.deepEqual(parseFeed(`<item><title>A long one</title><link>${long}</link></item>`, 'https://a.example/'), []);
  assert.equal(parseFeed('<item><title>Ok</title><link>https://a.example/1</link></item><item>', 'https://a.example/').length, 1);
});

test('atom link fallback stays fast on repeated href=', () => {
  const item = '<entry><title>T</title><link ' + 'href='.repeat(6500) + '</entry>';
  const t = Date.now();
  parseFeed(item.repeat(Math.floor(3e6 / item.length)), 'https://a.example/');
  assert.ok(Date.now() - t < 1000, `took ${Date.now() - t} ms`);
  assert.equal(parseFeed('<entry><title>T</title><link rel="alternate" href="https://a.example/x"/></entry>', 'https://a.example/')[0].url, 'https://a.example/x');
});

test('get reads, rejects and drops bodies without leaving sockets paused', async () => {
  const srv = createServer((req, res) => {
    if (req.url === '/ok') return res.end('<rss></rss>');
    if (req.url === '/404') { res.statusCode = 404; return res.end('x'.repeat(200000)); }
    if (req.url === '/huge') { res.write('x'.repeat(65536)); const t = setInterval(() => res.write('x'.repeat(65536)), 1); req.on('close', () => clearInterval(t)); return; }
    if (req.url === '/cut') { res.write('partial'); return setTimeout(() => res.destroy(), 20); }
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const cfg = { ...CONFIG, maxBytes: 300000, timeoutMs: 3000 };
  try {
    assert.equal((await get(`${base}/ok`, cfg)).text, '<rss></rss>');
    await assert.rejects(get(`${base}/404`, cfg), /HTTP 404/);
    await assert.rejects(get(`${base}/huge`, cfg), /too big/);
    await assert.rejects(get(`${base}/cut`, cfg));
    for (let i = 0; i < 20; i++) await Promise.allSettled([get(`${base}/404`, cfg), get(`${base}/huge`, cfg), get(`${base}/cut`, cfg)]);
    await new Promise((r) => setTimeout(r, 200));      // give any late socket error time to surface
  } finally { srv.closeAllConnections(); srv.close(); }
});

test('only undici-internal errors are contained', () => {
  const e = new Error('x'); e.stack = 'AssertionError\n    at Parser.finish (node:internal/deps/undici/undici:7449:9)';
  assert.equal(containUndici(e), true);
  assert.equal(containUndici(new Error('boom')), false);
});
