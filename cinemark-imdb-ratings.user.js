// ==UserScript==
// @name         Cinemark IMDb Ratings
// @namespace    hermes.local
// @version      1.0
// @description  Shows the IMDb rating as a badge beside every movie on Cinemark theatre pages.
// @match        https://www.cinemark.com/theatres/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @connect      www.omdbapi.com
// (if you set API_BASE below, also add: // @connect  <your-ratings-host>)
// ==/UserScript==

/*
 * SETUP
 * -----
 * RECOMMENDED (freshest ratings, no key): self-host
 *   github.com/rajkumaar23/imdb-ratings-api and paste its URL into
 *   API_BASE below. Ratings then come from IMDb's official daily datasets.
 *
 * FALLBACK (OMDb): grab a free API key (1,000 lookups/day) at
 *   https://www.omdbapi.com/apikey.aspx and paste it into OMDB_KEY, or
 *   leave empty and the script prompts once and remembers it.
 *
 * Install this file in Tampermonkey / Userscripts / Stay on Safari, use
 * dist/bookmarklet.txt as a bookmarklet, or dist/*-override.js as a Safari
 * Local Response Override. Ratings cached in localStorage (7d/6h).
 */

(function () {
  "use strict";

  const API_BASE = "";            // e.g. "https://ratings.example.com" (self-hosted imdb-ratings-api); "" = OMDb only
  const OMDB_KEY = "";            // <-- paste your key here, or leave "" to be prompted
  const LS_KEY = "cm_imdb_key_v1";
  const LS_CACHE = "cm_imdb_cache_v2";
  const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;   // hits: trust for 7 days
  const NULL_TTL_MS = 6 * 3600 * 1000;          // misses: retry after 6 hours

  // Nav links that look like movie links but are not movies
  const NON_MOVIE_SLUGS = new Set([
    "now-playing", "coming-soon", "featured", "cinemark-xd", "cinearts",
    "cine-de-leche", "movies", "watch-list",
  ]);

  // UI labels that appear as anchors inside a card but are not the movie title.
  // Stored normalized: only [a-z0-9], lowercase — so nbsp/fancy quotes/spacing can't dodge.
  const GENERIC_LINK_TEXT = new Set([
    "movie details", "all showtimes", "showtimes", "buy tickets", "get tickets",
    "tickets", "trailer", "watch trailer", "more info", "more", "details",
    "info", "add to watchlist", "watchlist",
    "view tomorrows showtimes", "view tomorrow", "view todays showtimes",
    "see all showtimes", "full schedule", "see more", "view all", "learn more",
    "no more showtimes available for today explore tomorrows showtimes",
  ]);
  [...GENERIC_LINK_TEXT].forEach(s => {
    GENERIC_LINK_TEXT.delete(s);
    GENERIC_LINK_TEXT.add(s.toLowerCase().replace(/[^a-z0-9]/g, ""));
  });
  function isGenericLink(t) {
    const n = (t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    return n.length > 0 && GENERIC_LINK_TEXT.has(n);
  }

  // Strip distribution noise Cinemark adds to titles
  function cleanTitle(raw) {
    let t = (raw || "").replace(/\u00a0/g, " ").trim();
    t = t.replace(/^\[[^\]]*\]\s*/, "");                       // [En Espanol] ...
    t = t.replace(/\s*\((?:[^)]*(?:Subtitles|Dubbed|IMAX|DOLBY|D-BOX|4DX|RP|SCREENX|PREMIUM|Early Access|Encore|Sneak|Marathon|Sing-Along|Director's Cut|LIMITED|2D|3D)[^)]*)\)\s*/gi, " ");
    t = t.replace(/\s*\((?:Telugu|Tamil|Hindi|Korean|Japanese|Spanish|French|German|Greek|Nepalese|Punjabi|Bengali|Malayalam|Kannada|Marathi|Gujarati)[^)]*\)\s*/gi, " ");
    t = t.replace(/\b(IMAX|DOLBY CINEMA|4DX|SCREENX|D-BOX|XD)\b/gi, " ");
    t = t.replace(/[“”"]/g, "");
    t = t.replace(/\(\s*\)/g, " ").replace(/\s{2,}/g, " ").replace(/[\s\-–—:,.]+$/g, "").trim();
    return t;
  }

  // ---- storage helpers -------------------------------------------------
  function getKey() {
    return OMDB_KEY || localStorage.getItem(LS_KEY) || "";
  }
  function setKey(k) {
    localStorage.setItem(LS_KEY, k.trim());
  }
  function readCache() {
    try { return JSON.parse(localStorage.getItem(LS_CACHE) || "{}"); }
    catch { return {}; }
  }
  function writeCache(c) {
    try { localStorage.setItem(LS_CACHE, JSON.stringify(c)); } catch {}
  }

  // ---- network ---------------------------------------------------------
  function httpGetJson(url) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest === "function") {
        GM_xmlhttpRequest({
          method: "GET", url, timeout: 15000,
          onload: r => { try { resolve(JSON.parse(r.responseText)); } catch (e) { reject(e); } },
          onerror: reject, ontimeout: () => reject(new Error("timeout")),
        });
      } else {
        // same-origin: Cloudflare clearance cookie must ride along on /papi calls
        fetch(url, { credentials: "same-origin" })
          .then(r => r.json())
          .then(resolve)
          .catch(reject);
      }
    });
  }

  // --- year-aware title matching (kills wrong same-name matches like
  //     "Paper Tiger" 2026 -> 1975 Bronson film) ----------------------------
  function normTitle(t) {
    return cleanTitle(t).toLowerCase()
      .replace(/^disney'?s?\s+/, "").replace(/^the\s+/, "")
      .replace(/[^a-z0-9]+/g, " ").trim();
  }
  function yearOk(resYear, expected) {
    const y = parseInt(resYear, 10);
    if (!expected || !y) return true;          // no info to veto with
    return Math.abs(y - expected) <= 2;
  }
  function tokenScore(a, b) {
    const A = new Set(a.split(" ").filter(Boolean));
    const B = new Set(b.split(" ").filter(Boolean));
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const x of A) if (B.has(x)) inter++;
    return inter / Math.min(A.size, B.size);
  }
  function pickFromSearch(results, title, expected) {
    const want = normTitle(title);
    let best = null, bestScore = 0;
    for (const r of results) {
      if (!yearOk(r.Year, expected)) continue;
      const have = normTitle(r.Title || "");
      const t = tokenScore(want, have);
      const s = t >= 0.9 ? 3 : t >= 0.6 ? 2 : 0;
      if (s > bestScore) { bestScore = s; best = r; }
    }
    return bestScore >= 2 ? best : null;
  }

  // Release years straight from Cinemark's own showtimes API (same-origin, public)
  let yearMap = null, yearMapP = null;
  function currentShowDate() {
    const m = location.search.match(/showDate=(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : new Date().toISOString().slice(0, 10);
  }
  function getYearMap() {
    if (yearMap) return Promise.resolve(yearMap);
    if (yearMapP) return yearMapP;
    yearMapP = (async () => {
      const map = {};
      try {
        let id = null;
        // The page's SSR payload embeds the theater id — plain JSON AND escaped
        // RSC script strings (\"theaterId\":1118) both occur on cinemark.com
        const plain = document.documentElement.innerHTML.match(/"theaterId"\s*:\s*(\d+)/);
        if (plain) id = plain[1];
        if (!id) {
          const esc = document.documentElement.innerHTML.match(/\\"theaterId\\"\s*:\s*(\d+)/);
          if (esc) id = esc[1];
        }
        if (!id) {
          // fallback: resolve slug via the (paginated) theaters list
          const pm = location.pathname.match(/^\/theatres\/([^/]+)\/([^/?#]+)/);
          if (pm) {
            const alias = pm[1] + "/" + pm[2];
            const th = await httpGetJson(location.origin + "/papi/theaters?pageSize=1000");
            const t = (th.data || []).find(x => (x.umbracoUrlAlias || "").split(",").some(a => a === alias || a.endsWith("/" + pm[2])));
            if (t) id = String(t.theaterId);
          }
        }
        if (id) {
          const st = await httpGetJson(
            location.origin + `/papi/theaters/${id}/showtimes?showDate=${currentShowDate()}`);
          for (const row of (st || [])) {
            const y = parseInt((row.movieReleaseDate || "").slice(0, 4), 10) || null;
            if (row.movieSlug && y) map[row.movieSlug] = y;
          }
        }
      } catch (e) { console.warn("[Cinemark IMDb] year map unavailable — falling back to year-blind matching", e); }
      yearMap = map;
      return map;
    })();
    return yearMapP;
  }

  // Self-hosted imdb-ratings-api lookup (IMDb's official daily datasets).
  // Returns { data } on a good match, { data: null } for "genuinely not in
  // IMDb", or { error } on transport failure (so callers can fall back).
  async function apiLookup(title, expectedYear) {
    const enc = encodeURIComponent;
    // Cinema listings decorate titles ("Disney's Hexed", duplicated words
    // from quoted promo text). Try the raw cleaned title first, then the
    // aggressively normalized form (brand prefixes like "Disney's" gone).
    const queries = [title, normTitle(title)].filter((q, i, a) => q && a.indexOf(q) === i);
    for (const q of queries) {
      let d = null, lastErr = null;
      for (let attempt = 0; attempt < 2 && !d; attempt++) {
        if (attempt) await new Promise(r => setTimeout(r, 1200)); // brief pause after 429/timeout
        try {
          d = await httpGetJson(`${API_BASE.replace(/\/$/, "")}/v1/search?q=${enc(q)}&y=${enc(expectedYear || "")}`);
        } catch (e) {
          lastErr = e;
        }
      }
      if (!d) return { error: lastErr };
      const results = (d && d.results) || [];
      const want = normTitle(q);
      let best = null, bestScore = 0;
      for (const r of results) {
        if (!yearOk(r.year, expectedYear)) continue;
        const t = tokenScore(want, normTitle(r.title || ""));
        const s = t >= 0.9 ? 3 : t >= 0.6 ? 2 : 0;
        if (s > bestScore) { bestScore = s; best = r; }
      }
      if (best) {
        return {
          data: {
            id: best.imdbId,
            rating: best.rating > 0 ? best.rating.toFixed(1) : null,
            votes: best.votes > 0 ? Number(best.votes).toLocaleString("en-US") : null,
            year: String(best.year || ""),
          },
        };
      }
    }
    return { data: null };
  }

  async function omdbLookup(title, key, expectedYear) {
    const enc = encodeURIComponent;
    // exact title first
    let d = await httpGetJson(`https://www.omdbapi.com/?apikey=${enc(key)}&t=${enc(title)}&plot=none`);
    if (d && d.Response === "True" && yearOk(d.Year, expectedYear)) return { data: d };
    if (d && /invalid api key/i.test(d.Error || "")) return { error: "BADKEY" };
    // fall back to search, best title match within the release-year window
    d = await httpGetJson(`https://www.omdbapi.com/?apikey=${enc(key)}&s=${enc(title)}&type=movie&plot=none`);
    if (d && d.Error && /invalid api key/i.test(d.Error)) return { error: "BADKEY" };
    if (d && d.Response === "True" && d.Search && d.Search.length) {
      const pick = pickFromSearch(d.Search, title, expectedYear);
      if (pick) {
        const full = await httpGetJson(`https://www.omdbapi.com/?apikey=${enc(key)}&i=${enc(pick.imdbID)}&plot=none`);
        if (full && full.Response === "True" && yearOk(full.Year, expectedYear)) return { data: full };
      }
    }
    return { data: null };
  }

  function freshCacheEntry(title) {
    const hit = readCache()[title];
    if (!hit) return null;
    // titles found but unrated are SOFT misses: retry on the short clock so
    // ratings that appear on OMDb later show up within hours, not 7 days
    const ttl = (hit.data && hit.data.rating) ? CACHE_TTL_MS : NULL_TTL_MS;
    if (Date.now() - hit.ts < ttl) return hit;
    return null;
  }

  async function getRating(title, expectedYear) {
    const hit = freshCacheEntry(title);
    if (hit) return hit.data;

    let cacheable = true; // a 429'd lookup must NOT poison the cache via OMDb's stale N/A

    // 1) self-hosted imdb-ratings-api: freshest IMDb data, no key, no quota
    if (API_BASE) {
      const r = await apiLookup(title, expectedYear);
      if (r && !r.error) {
        const c1 = readCache();
        c1[title] = { ts: Date.now(), data: r.data };
        writeCache(c1);
        return r.data;
      }
      cacheable = false; // API failed → OMDb result is provisional; retry next scan
      console.warn("[Cinemark IMDb] self-hosted API unreachable — falling back to OMDb (not cached)", r && r.error);
    }

    // 2) OMDb fallback (stale for new releases, but better than nothing)
    let key = getKey();
    if (!key) {
      key = window.prompt(
        "Cinemark IMDb Ratings: enter your free OMDb API key.\n" +
        "(Get one in ~30 seconds at https://www.omdbapi.com/apikey.aspx)"
      ) || "";
      key = key.trim();
      if (key) setKey(key);
    }
    if (!key) return null;

    let data = null;
    try {
      const r = await omdbLookup(title, key, expectedYear);
      if (r && r.error === "BADKEY") {
        console.warn("[Cinemark IMDb] OMDb rejected the API key — clearing it; next click will re-prompt.");
        localStorage.removeItem(LS_KEY);
        return null;
      }
      const d = r && r.data;
      if (d && d.imdbID) {
        data = {
          id: d.imdbID,
          rating: d.imdbRating && d.imdbRating !== "N/A" ? d.imdbRating : null,
          votes: d.imdbVotes && d.imdbVotes !== "N/A" ? d.imdbVotes : null,
          year: d.Year || "",
        };
      }
    } catch (e) {
      console.warn("[Cinemark IMDb] lookup failed for", title, e);
      return null; // don't cache failures from network hiccups
    }
    const c2 = readCache();
    c2[title] = { ts: Date.now(), data };
    if (cacheable) writeCache(c2);
    return data;
  }

  // ---- UI ---------------------------------------------------------------
  const STYLE = `
  .cm-imdb-badge{
    display:inline-flex;align-items:center;gap:6px;
    margin:4px 0 0 0;padding:3px 8px;border-radius:6px;
    background:#000;color:#fff;border:1px solid #f5c518;
    font:700 12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
    text-decoration:none;vertical-align:middle;cursor:pointer;white-space:nowrap;
    box-shadow:0 1px 4px rgba(0,0,0,.35);position:relative;z-index:5;
  }
  .cm-imdb-badge:hover{background:#111;transform:translateY(-1px);}
  .cm-imdb-badge .cm-imdb-logo{
    background:#f5c518;color:#000;border-radius:3px;padding:1px 4px;
    font-weight:900;letter-spacing:.2px;font-size:11px;
  }
  .cm-imdb-badge .cm-imdb-star{color:#f5c518;}
  .cm-imdb-badge .cm-imdb-votes{color:#bbb;font-weight:400;}
  .cm-imdb-badge.cm-imdb-na{opacity:.55;border-color:#555;}
  `;
  function injectStyle() {
    if (document.getElementById("cm-imdb-style")) return;
    const s = document.createElement("style");
    s.id = "cm-imdb-style";
    s.textContent = STYLE;
    document.head.appendChild(s);
  }

  function makeBadge(info) {
    const a = document.createElement("a");
    a.className = "cm-imdb-badge";
    a.target = "_blank";
    a.rel = "noopener";
    if (info && info.id) {
      a.href = `https://www.imdb.com/title/${info.id}/`;
      if (info.rating) {
        a.innerHTML =
          `<span class="cm-imdb-logo">IMDb</span>` +
          `<span class="cm-imdb-star">★</span><span>${info.rating}</span>` +
          (info.votes ? `<span class="cm-imdb-votes">(${info.votes})</span>` : "");
        a.title = `IMDb: ${info.rating}/10 from ${info.votes || "?"} votes`;
      } else {
        a.innerHTML = `<span class="cm-imdb-logo">IMDb</span><span>not yet rated</span>`;
        a.title = "Not yet rated on IMDb";
      }
    } else {
      a.classList.add("cm-imdb-na");
      a.innerHTML = `<span class="cm-imdb-logo">IMDb</span><span>—</span>`;
      a.title = "No IMDb match found";
    }
    return a;
  }

  // ---- discovery ---------------------------------------------------------
  const CARD_SELECTOR = "li, article, section, tr, [class*=movie], [class*=showtime], [class*=card], [class*=row]";

  function movieAnchors() {
    const seen = new Set();
    const out = [];
    for (const a of document.querySelectorAll('a[href^="/movies/"], a[href*="cinemark.com/movies/"]')) {
      let slug = "";
      try { slug = new URL(a.href, location.origin).pathname.replace(/^.*\/movies\//, "").replace(/\/.*$/, ""); }
      catch { continue; }
      if (!slug || NON_MOVIE_SLUGS.has(slug)) continue;
      // group anchors per card container
      const card = a.closest(CARD_SELECTOR) || a.parentElement;
      if (!card) continue;
      const k = slug + "|" + (card.dataset.cmImdbKey ||= Math.random().toString(36).slice(2));
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ anchor: a, card, slug });
    }
    return out;
  }

  function titleFor(entry) {
    // prefer the anchor with visible text (title link), else poster alt
    const texts = [...entry.card.querySelectorAll('a[href*="/movies/"]')]
      .map(a => a.textContent.trim()).filter(t => t.length > 1);
    const real = texts.filter(t => !isGenericLink(t));
    if (real.length) return cleanTitle(real.sort((x, y) => y.length - x.length)[0]);
    const img = entry.card.querySelector("img[alt]");
    if (img && img.alt && !isGenericLink(img.alt)) return cleanTitle(img.alt.replace(/\s*posters?$/i, ""));
    if (texts.length && !real.length) return null;   // all-labels card: navigation, not a movie
    return entry.slug.replace(/[-_]+/g, " ");
  }

  function placeBadge(entry, badge) {
    // Sit right next to the title text — inline sibling of the title link.
    // Never position:absolute over the poster (gets hidden).
    const titleLink = [...entry.card.querySelectorAll('a[href*="/movies/"]')]
      .filter(a => { const t = a.textContent.trim(); return t.length > 1 && !isGenericLink(t); })
      .sort((a, b) => a.textContent.trim().length - b.textContent.trim().length)[0];
    if (titleLink) {
      badge.style.marginLeft = "8px";   // separation only when riding inline beside the title
      titleLink.insertAdjacentElement("afterend", badge);
      return;
    }
    // poster-only card: flow below the card content instead of overlaying
    entry.card.appendChild(badge);
  }

  const pending = new Set(); // titles currently being looked up / done

  // Self-healing: one badge per card; purge a badge that was built from a
  // UI-label (only when the card contains nothing but label links — a poster+
  // label card is a real movie whose badge legitimately flows at the bottom)
  function sweepBadges() {
    const seen = new Set();
    for (const b of document.querySelectorAll(".cm-imdb-badge")) {
      const card = b.closest(CARD_SELECTOR) || b.parentElement;
      const prev = b.previousElementSibling;
      if (prev && prev.tagName === "A" && isGenericLink(prev.textContent)) {
        const links = [...card.querySelectorAll("a")];
        if (!links.length || links.every(a => isGenericLink(a.textContent))) { b.remove(); continue; }
      }
      if (seen.has(card)) b.remove();
      else seen.add(card);
    }
  }

  async function scan() {
    injectStyle();
    sweepBadges();
    const years = await getYearMap();
    for (const entry of movieAnchors()) {
      if (entry.card.querySelector(".cm-imdb-badge")) continue;
      const title = titleFor(entry);
      if (!title) continue;
      if (pending.has(title)) {
        // twin card (e.g. Hindi + Telugu prints of one film): reuse cached result
        const hit = freshCacheEntry(title);
        if (hit) placeBadge(entry, makeBadge(hit.data));
        continue;
      }
      pending.add(title);
      getRating(title, years[entry.slug]).then(info => {
        if (!entry.card.isConnected) { pending.delete(title); return; } // SPA re-rendered; retry on next scan
        if (entry.card.querySelector(".cm-imdb-badge")) return;
        placeBadge(entry, makeBadge(info));
      });
    }
  }

  // ---- boot + SPA watching ----------------------------------------------
  let timer = null;
  function debouncedScan() {
    clearTimeout(timer);
    timer = setTimeout(scan, 400);
  }
  const mo = new MutationObserver(debouncedScan);
  function start() {
    mo.observe(document.body, { childList: true, subtree: true });
    scan();
    // periodic re-scan covers lazy hydration without relying on mutations
    setInterval(scan, 4000);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
