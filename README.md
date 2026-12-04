# World News

Pick a country (all 196) and a category (top stories, politics, business, sports, technology, entertainment, health,
science) and get the 10 stories trending there over the last 24 hours. One self-contained page, no build, no keys.

**How it works.** The page asks the free, keyless [GDELT DOC 2.0 API](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/)
for up to 75 articles from outlets based in the country (`sourcecountry:<FIPS code>`), narrowed by the category's
keywords. If that gives fewer than 10 stories (small countries), it adds articles from anywhere that name the country.
It groups headlines about the same story (word overlap) and ranks stories by how many different outlets ran them,
then by recency. Settings live in `CONFIG` at the top of the page's core script.

GDELT allows one request every 5 seconds per visitor, so the page queues requests, retries once, and caches results
for 15 minutes in the browser session.

## Run
```
# open the page in a browser; it calls the API directly
xdg-open src/world_news.html    # or: open src/world_news.html (macOS)
```

## Test
```
node --test
```
`tests/core.test.mjs` runs the page's own core script against a fake news service (end to end: query, top-up,
grouping, ranking), plus the 196-country list.

## Deployed
- Live: the Agentic Builds sprint site (public day)
- Day snapshot: `2026-12-04 - World News` (frozen; never edited)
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
