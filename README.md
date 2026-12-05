# World News

Pick a country (all 196) and a category (top stories, politics, business, sports, technology, entertainment, health,
science) and see the 10 stories most of that country's outlets are running, refreshed daily, plus last-24h search links
(Google News, Bing News, DuckDuckGo News) and the country's main outlets. No keys anywhere.
Share links: `#KE/sports` opens straight to that choice. "Surprise me" picks a random country.

**Headlines** come from `.github/workflows/headlines.yml`, once a day: `scripts/fetch_headlines.mjs` finds each outlet's
RSS/Atom feed (from its homepage), reads it, groups stories several outlets are running, tags categories by keyword and
writes `headlines/<CODE>.json` to the `news-data` branch. The page loads that one small file from
raw.githubusercontent.com. Run it by hand from Actions -> headlines -> Run workflow.

**Outlets** come from Wikidata (CC0). `scripts/build_outlets.mjs` queries it once per country and embeds the result in the
page (`<script id="outlets">`) and in `data/outlets.json`. A live per-visit query timed out for big countries, so the
list is built ahead of time instead. Re-run it to refresh:
```
node scripts/build_outlets.mjs            # all countries, about 25 minutes
node scripts/build_outlets.mjs KE US      # just these
```
(Behind a proxy, Node needs `NODE_USE_ENV_PROXY=1`.)

`CHECKLIST.md` is the build log: the MVP, then dated add-ons.

## Run
```
# open the page in a browser; it calls the API directly
xdg-open src/world_news.html    # or: open src/world_news.html (macOS)
```

## Test
```
node --test
```
`tests/core.test.mjs` runs the page's own core script (countries, search links, share links, outlet filtering);
`tests/build_outlets.test.mjs` covers the outlet builder (picking, safe embedding, ISO codes).

## Deployed
- Live: the Agentic Builds sprint site (public day)
- Day snapshot: `2026-12-04 - World News` (frozen; never edited; the first in-page GDELT version)
- Living version: `live/World News.html` (updated by every later change)

## Ship a sprint day
`project` is set in `sprint.config.json`. Freeze the day's page:
```
node scripts/snapshot.mjs src/world_news.html --public
```
After the day, changes refresh the living version instead (never a new snapshot):
```
node scripts/snapshot.mjs src/world_news.html --live --public
```
