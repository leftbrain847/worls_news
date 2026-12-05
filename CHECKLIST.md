# World News: build checklist

MVP first, then one add-on per PR. Each shipped item gets its date and PR, and refreshes the living version
(`live/World News.html`). The sprint day's snapshot (`snapshots/2026-12-04 - World News.html`) stays frozen.

- [x] 2026-12-04: Day build: 196 countries × 8 categories, in-page top 10 from GDELT (#2). GDELT rate-limited real visitors, replaced next day.
- [x] 2026-12-05: MVP: country + category open last-24h searches on Google News, Bing News and DuckDuckGo News; page fetches nothing (#3)
- [x] 2026-12-05: Cleanup + share links: dead GDELT code removed; `#KE/sports` opens straight to that choice (#4)
- [x] 2026-12-05: Surprise me: random country (World Radio style) (#5)
- [x] 2026-12-05: Each country's main news outlets from Wikidata, built into the page by `scripts/build_outlets.mjs` (a live query timed out for big countries, so it's built in) (#6)
- [x] 2026-12-05: Real headlines: a daily workflow reads each country's outlets' RSS feeds and the page shows the top 10 per category (most outlets first), with searches as fallback
- [ ] Local-language search links for countries with their own Google News edition
