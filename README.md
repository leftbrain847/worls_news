# World News

Pick a country (all 196) and a category (top stories, politics, business, sports, technology, entertainment, health,
science). The page links straight to the last 24 hours of coverage on Google News, Bing News and DuckDuckGo News, and
lists the country's main news outlets. One self-contained page: it fetches nothing and needs no keys.
Share links: `#KE/sports` opens straight to that choice. "Surprise me" picks a random country.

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
