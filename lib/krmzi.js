const { parse } = require("node-html-parser");
const { fetchText, decodeHtmlEntities } = require("./scraper");

// Krmzi provider: Turkish series with Arabic subtitles — catalog/metadata
// only. Playback is intentionally not implemented (embed-aggregator based;
// no verified direct streams), so the stream handler in lib/addon.js
// returns { streams: [] } for Krmzi items. The whole site is subtitled
// Turkish series (self-described); episode pages link out to embeds that
// are never extracted here.

const INDEX_TTL_MS = 10 * 60 * 1000;
const indexCache = new Map(); // baseUrl -> { ts, metas }

function cleanKrmziTitle(title) {
  return String(title || "")
    .replace(/\s*-\s*قرمزي\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

// Season/episode from an episode slug (primary) or its title (fallback).
// Site patterns: "…-{season}-الحلقة-{n}" (multi-season) and
// "…-الحلقة-{n}" (season 1). Never used for franchise grouping.
function extractSeasonEpisode(slugOrUrl, titleText) {
  const slug = safeDecode(
    String(slugOrUrl || "").replace(/\/$/, "").split("/").pop() || ""
  );
  let m = slug.match(/-(\d+)-الحلق[ةه]-(\d+)$/);
  if (m) return { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) };
  m = slug.match(/-الحلق[ةه]-(\d+)$/);
  if (m) return { season: 1, episode: parseInt(m[1], 10) };
  const title = safeDecode(String(titleText || ""));
  m = title.match(/(\d+)\s*[–-]\s*الحلق[ةه]\s*(\d+)/);
  if (m) return { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) };
  m = title.match(/الحلق[ةه]\s*(\d+)/);
  if (m) return { season: 1, episode: parseInt(m[1], 10) };
  return null;
}

function posterFromAnchor(anchor) {
  const img = anchor.querySelector("img");
  if (img) {
    const src = img.getAttribute("data-src") || img.getAttribute("src");
    if (src) return src;
  }
  const styled = anchor.querySelector('[style*="background-image"]');
  if (styled) {
    const m = (styled.getAttribute("style") || "").match(/url\(['"]?([^'")]+)['"]?\)/);
    if (m) return m[1];
  }
  return undefined;
}

// Pure: parse series cards from a series-list page HTML.
function parseKrmziListingCards(html) {
  const root = parse(html || "");
  const cards = [];
  const seen = new Set();
  for (const a of root.querySelectorAll('a[href*="/series/"]')) {
    const href = a.getAttribute("href") || "";
    const m = href.match(/\/series\/([^"/]+)\/?(?:[?#].*)?$/);
    if (!m) continue;
    const slug = safeDecode(m[1]);
    if (!slug || slug === "series-list" || seen.has(slug)) continue;
    seen.add(slug);
    const titleAttr = decodeHtmlEntities(a.getAttribute("title") || "");
    const titleText = decodeHtmlEntities(a.text || "").replace(/\s+/g, " ").trim();
    cards.push({
      slug,
      title: cleanKrmziTitle(titleAttr || titleText),
      poster: posterFromAnchor(a),
    });
  }
  return cards;
}

// Pure: build catalog metas from listing cards (first card per slug wins).
function buildKrmziIndex(cards) {
  const metas = [];
  const seen = new Set();
  for (const card of cards || []) {
    if (!card.slug || seen.has(card.slug)) continue;
    seen.add(card.slug);
    metas.push({
      slug: card.slug,
      id: `krmzi_series_${card.slug}`,
      type: "series",
      name: cleanKrmziTitle(card.title),
      poster: card.poster || undefined,
    });
  }
  return metas;
}

// Pure: search + pagination; strips internal fields.
function paginateKrmziMetas(metas, extra = {}) {
  const q = String(extra.search || "").trim().toLowerCase();
  const skip = parseInt(extra.skip || "0", 10) || 0;
  const filtered = q
    ? metas.filter(
        (m) =>
          (m.name || "").toLowerCase().includes(q) ||
          (m.slug || "").toLowerCase().includes(q)
      )
    : metas;
  return filtered.slice(skip, skip + 60).map((m) => ({
    id: m.id,
    type: m.type,
    name: m.name,
    poster: m.poster,
  }));
}

// Pure: parse a Krmzi series page into base metadata + deduped episodes.
function parseKrmziSeriesPage(html) {
  const root = parse(html || "");
  const h1 = root.querySelector("h1");
  const name = cleanKrmziTitle(
    h1 ? decodeHtmlEntities(h1.text || "").replace(/\s+/g, " ").trim() : ""
  );
  if (!name) return null;

  const og = (html || "").match(/property="og:image" content="([^"]+)"/);
  let poster = og ? og[1] : undefined;
  if (!poster) {
    const cover = root.querySelector(".cover img, .poster img");
    poster = cover ? cover.getAttribute("src") || undefined : undefined;
  }

  const storyEl = root.querySelector(".story");
  const description = storyEl
    ? decodeHtmlEntities(storyEl.text || "").replace(/\s+/g, " ").trim().slice(0, 600) || undefined
    : undefined;

  const cast = [];
  const seenCast = new Set();
  for (const a of root.querySelectorAll('a[href*="/actor/"]')) {
    const t = decodeHtmlEntities(a.text || "").trim();
    if (t && !seenCast.has(t)) {
      seenCast.add(t);
      cast.push(t);
    }
  }

  const episodes = [];
  const seenKeys = new Set();
  const seenUrls = new Set();
  for (const a of root.querySelectorAll('a[href*="/episode/"]')) {
    const url = a.getAttribute("href") || "";
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);
    const se = extractSeasonEpisode(url, a.getAttribute("title") || a.text || "");
    if (!se) continue;
    const key = `${se.season}:${se.episode}`;
    if (seenKeys.has(key)) continue; // first wins
    seenKeys.add(key);
    const titleAttr = cleanKrmziTitle(decodeHtmlEntities(a.getAttribute("title") || ""));
    episodes.push({
      season: se.season,
      episode: se.episode,
      url,
      title: titleAttr || `الحلقة ${se.episode}`,
    });
  }
  episodes.sort((x, y) => x.season - y.season || x.episode - y.episode);

  return { base: { name, poster, description, cast: cast.slice(0, 20) }, episodes };
}

async function loadKrmziIndex(src) {
  const cacheKey = src.baseUrl;
  const cached = indexCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < INDEX_TTL_MS) return cached.metas;

  const pageUrl = (n) =>
    n === 1 ? `${src.baseUrl}/series-list/` : `${src.baseUrl}/series-list/page/${n}/`;
  let firstHtml;
  try {
    firstHtml = await fetchText(pageUrl(1), { timeoutMs: 8000 });
  } catch {
    return [];
  }
  let maxPage = 1;
  for (const m of firstHtml.matchAll(/\/series-list\/page\/(\d+)\//g)) {
    maxPage = Math.max(maxPage, parseInt(m[1], 10));
  }
  maxPage = Math.min(maxPage, 50);

  const cardsByPage = new Map([[1, parseKrmziListingCards(firstHtml)]]);
  for (let start = 2; start <= maxPage; start += 5) {
    const batch = [];
    for (let n = start; n < Math.min(start + 5, maxPage + 1); n++) batch.push(n);
    const results = await Promise.allSettled(
      batch.map((n) => fetchText(pageUrl(n), { timeoutMs: 8000 }))
    );
    results.forEach((r, i) => {
      if (r.status === "fulfilled") cardsByPage.set(batch[i], parseKrmziListingCards(r.value));
    });
  }
  const cards = [];
  for (let n = 1; n <= maxPage; n++) {
    if (cardsByPage.has(n)) cards.push(...cardsByPage.get(n));
  }
  const metas = buildKrmziIndex(cards);
  indexCache.set(cacheKey, { ts: Date.now(), metas });
  return metas;
}

async function handleKrmziCatalog(src, extra = {}) {
  try {
    const index = await loadKrmziIndex(src);
    return { metas: paginateKrmziMetas(index, extra) };
  } catch {
    return { metas: [] };
  }
}

async function handleKrmziMeta(src, itemId) {
  try {
    const slug = String(itemId || "").replace(/^krmzi_series_/, "");
    if (!slug) return { meta: null };
    const url = `${src.baseUrl}/series/${encodeURIComponent(slug)}/`;
    let html;
    try {
      html = await fetchText(url, { timeoutMs: 8000 });
    } catch {
      return { meta: null };
    }
    const parsed = parseKrmziSeriesPage(html);
    if (!parsed) return { meta: null };

    const videos = parsed.episodes.map((ep) => ({
      id: `${itemId}:${ep.season}:${ep.episode}`,
      title: ep.title || `الحلقة ${ep.episode}`,
      season: ep.season,
      episode: ep.episode,
    }));

    const meta = {
      id: itemId,
      type: "series",
      name: parsed.base.name,
      poster: parsed.base.poster,
      description: parsed.base.description,
      cast: parsed.base.cast && parsed.base.cast.length ? parsed.base.cast : undefined,
      videos,
    };
    for (const k of Object.keys(meta)) {
      if (meta[k] === undefined) delete meta[k];
    }
    return { meta };
  } catch {
    return { meta: null };
  }
}

module.exports = {
  handleKrmziCatalog,
  handleKrmziMeta,
  cleanKrmziTitle,
  extractSeasonEpisode,
  parseKrmziListingCards,
  parseKrmziSeriesPage,
  buildKrmziIndex,
  paginateKrmziMetas,
};
