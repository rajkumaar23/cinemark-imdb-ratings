# Cinemark IMDb Ratings

![Delivery](https://img.shields.io/badge/Install-bookmarklet%20%C2%B7%20overrides%20%C2%B7%20userscript-2ea44f)
![Data source](https://img.shields.io/badge/Data-IMDb%20official%20datasets-E50914)
[![Self-hosted backend](https://img.shields.io/badge/Backend-imdb--ratings--api-007ec6)](https://github.com/rajkumaar23/imdb-ratings-api)
[![License MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

Shows the **IMDb rating beside every movie** on Cinemark theatre pages
(`cinemark.com/theatres/...`) — no userscript manager required.

<a href="assets/social-preview.png">
  <img src="assets/social-preview.png" alt="Cinemark IMDb Ratings hero showing rated and unrated IMDb badge states on a Cinemark movie row" width="1000" />
</a>

![badge style](https://img.shields.io/badge/IMDb-%E2%98%85%207.8-f5c518) &nbsp;Injects a small black/gold pill like this next to each title.

## How it works

- Discovers movie cards via their `/movies/<slug>` links (poster-only cards included, nav links skipped).
- Reads each movie's **real release year from Cinemark's own `/papi/theaters/{id}/showtimes` API** so same-name remakes don't mismatch (e.g. *Paper Tiger* 2026 vs the 1975 Bronson film).
- Looks up ratings from the self-hosted
  [imdb-ratings-api](https://github.com/rajkumaar23/imdb-ratings-api)
  (IMDb's **official daily datasets** — freshest ratings, no key, no quota).
  Falls back to the [OMDb API](https://www.omdbapi.com/) if the self-hosted
  API is unreachable or `API_BASE` is set to `""`. Exact-title first, then a
  year-windowed search fallback.
- Results cached in `localStorage` for 7 days (misses retry after 6 h).
- Badge sits inline after the title text; never overlays the poster. Click → opens the IMDb page.

## Setup (one time)

**Recommended — your own ratings backend (no key, no quota, ≤24 h rating lag):**

Self-host [imdb-ratings-api](https://github.com/rajkumaar23/imdb-ratings-api)
(IMDb's **official daily datasets** → JSON), then paste its URL into
`API_BASE` at the top of the script. If the API is unreachable (or
`API_BASE` is `""`), the script transparently falls back to OMDb below.

**Fallback — OMDb:**

1. Get a free OMDb key (~30 s, needs email confirmation): <https://www.omdbapi.com/apikey.aspx>
2. Either paste it into `OMDB_KEY` at the top of the script, or leave `""` — it prompts once and remembers it in `localStorage`.

## Install — pick one

### A. Bookmarklet (nothing to install)
Copy the contents of [`dist/bookmarklet.txt`](dist/bookmarklet.txt) into an existing bookmark's URL field
(create any bookmark → Edit Bookmarks → select all in the URL field → paste).
Click it once per page load; date-switches re-scan automatically.

> Don't type `javascript:` into the Smart Search field — Safari strips it. Paste via the bookmark editor,
> or run it directly in Web Inspector's console (`⌥⌘I`).

### B. Safari Local Response Override (automatic, survives Cinemark deploys)
1. Cinemark page → Web Inspector → **Sources → Overrides** → Select Folder → enable Local Overrides.
2. **Network** tab → right-click `https://www.cinemark.com/cdn-cgi/scripts/<token>/cloudflare-static/rocket-loader.min.js` → **Override Content**.
3. Open the saved override file and **paste `dist/cinemark-imdb-ratings-override.js` at the END** — keep the original content on top.

Rocket Loader's URL is Cloudflare-side, so it survives every Cinemark deploy. Avoid `/_next/static/chunks/*.js` targets — their hash names rotate on each deploy and the override silently dies.

### C. Userscript manager (Tampermonkey / Userscripts / Stay)
Install [`cinemark-imdb-ratings.user.js`](cinemark-imdb-ratings.user.js) directly.

## Reset / debugging

| Task | Console command |
|---|---|
| Clear rating cache (after wrong matches or key change) | `localStorage.removeItem('cm_imdb_cache_v1')` |
| Forget the saved API key (re-prompts) | `localStorage.removeItem('cm_imdb_key_v1')` |

A gray **not yet rated** badge means the title is on IMDb but has too few votes yet (common for new releases); **IMDb —** means no OMDb match (regional titles often lag in OMDb's database).

## Build

```bash
node build.mjs   # regenerates dist/ from cinemark-imdb-ratings.user.js
```

## License

MIT
