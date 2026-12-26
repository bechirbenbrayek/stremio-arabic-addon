const fs = require("fs");
const path = require("path");
const { fetchText, decodeHtmlEntities } = require("./scraper");

// Eishq (Qissah Eishq) provider: Turkish series dubbed into Arabic only.
// Catalog/metadata only — playback is intentionally not implemented; the
// stream handler in lib/addon.js returns { streams: [] } for Eishq items.
// Eligibility is governed solely by config/eishq-dubbed-allowlist.json
// (category-verified slugs); each fetched series page is re-validated
// against the exact section "مسلسلات تركية مدبلجة" before use.

const ALLOWLIST_FILE = path.join(__dirname, "..", "config", "eishq-dubbed-allowlist.json");
// Category taxonomy slug as it appears (URL-decoded) in series-page links.
const TARGET_CATEGORY = "مسلسلات-تركية-مدبلجة";
const INDEX_TTL_MS = 10 * 60 * 1000;

const allowlistCache = new Map(); // filePath -> { entries, bySlug, byFranchise }
const indexCache = new Map(); // baseUrl -> { ts, metas }

function isValidEntry(e) {
  return (
    e &&
    typeof e.slug === "string" && /^[a-z0-9_-]+$/.test(e.slug) &&
    typeof e.franchise === "string" && /^[a-z0-9_-]+$/.test(e.franchise) &&
    Number.isInteger(e.season) && e.season >= 1 && e.season <= 20 &&
    e.canonicalUrl === `https://z.eishq.net/video/series/${e.slug}/`
  );
}

function loadEishqAllowlist(allowlistPath = ALLOWLIST_FILE) {
  if (allowlistCache.has(allowlistPath)) return allowlistCache.get(allowlistPath);
  const result = { entries: [], bySlug: new Map(), byFranchise: new Map() };
  try {
    const parsed = JSON.parse(fs.readFileSync(allowlistPath, "utf8"));
    const list = Array.isArray(parsed) ? parsed : parsed.series;
    if (Array.isArray(list)) {
      for (const raw of list) {
        if (!isValidEntry(raw)) continue;
        if (result.bySlug.has(raw.slug)) continue; // first wins
        const entry = {
          slug: raw.slug,
          title: typeof raw.title === "string" ? raw.title : "",
          canonicalUrl: raw.canonicalUrl,
          franchise: raw.franchise,
          season: raw.season,
          seasonSource: typeof raw.seasonSource === "string" ? raw.seasonSource : "",
          country: typeof raw.country === "string" ? raw.country : "",
        };
        result.entries.push(entry);
        result.bySlug.set(entry.slug, entry);
        if (!result.byFranchise.has(entry.franchise)) result.byFranchise.set(entry.franchise, []);
        result.byFranchise.get(entry.franchise).push(entry);
      }
    }
  } catch {
    // Missing/malformed allowlist -> empty index (fail closed: no catalog)
  }
  allowlistCache.set(allowlistPath, result);
  return result;
}

function ordinalFromLabel(label) {
  if (!label) return null;
  if (/الخامس/.test(label)) return 5;
  if (/الرابع/.test(label)) return 4;
  if (/الثالث/.test(label)) return 3;
  if (/الثان/.test(label)) return 2;
  if (/الاول|الأول/.test(label)) return 1;
  return null;
}

function isDubbedTabLabel(label) {
  return typeof label === "string" && label.includes("مدبلج");
}

function cleanDubbedTitle(title) {
  return String(title || "")
    .replace(/\s*مدبلج(?:\s+للعربية)?(?:\s+HD)?\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractEpisodeNumber(slugOrUrl) {
  const slug = String(slugOrUrl || "").replace(/\/$/, "").split("/").pop();
  let m = slug.match(/-ep-0*(\d+)$/);
  if (m) return parseInt(m[1], 10);
  m = slug.match(/-eb-0*(\d+)$/);
  if (m) return parseInt(m[1], 10);
  m = slug.match(/-e0*(\d+)$/);
  if (m) return parseInt(m[1], 10);
  return null;
}

function formatEishqVideoId(itemId, season, episode) {
  return `${itemId}:${season}:${episode}`;
}

// Pure: build franchise catalog metas from listing cards (document order).
// One meta per franchise in first-appearance order. The display name comes
// from the franchise's lowest-season allowlisted post (canonical post, same
// source as the meta handler's base title); poster keeps first-seen behavior.
function buildFranchiseIndex(cards, allowlist) {
  const order = [];
  const byFranchise = new Map();
  for (const card of cards || []) {
    const entry = allowlist.bySlug.get(card.slug);
    if (!entry) continue;
    if (!byFranchise.has(entry.franchise)) {
      byFranchise.set(entry.franchise, {
        firstCard: card,
        canonicalCard: card,
        canonicalEntry: entry,
      });
      order.push(entry.franchise);
    }
    const group = byFranchise.get(entry.franchise);
    if (entry.season < group.canonicalEntry.season) {
      group.canonicalCard = card;
      group.canonicalEntry = entry;
    }
  }
  return order.map((franchise) => {
    const group = byFranchise.get(franchise);
    const name =
      cleanDubbedTitle(group.canonicalCard.title || group.canonicalEntry.title) ||
      cleanDubbedTitle(group.firstCard.title || group.canonicalEntry.title);
    return {
      franchise,
      id: `eishq_series_${franchise}`,
      type: "series",
      name,
      poster: group.firstCard.poster || undefined,
    };
  });
}

// Pure: search + pagination over franchise metas; strips internal fields.
function paginateMetas(metas, extra = {}) {
  const q = String(extra.search || "").trim().toLowerCase();
  const skip = parseInt(extra.skip || "0", 10) || 0;
  const filtered = q
    ? metas.filter(
        (m) =>
          (m.name || "").toLowerCase().includes(q) ||
          (m.franchise || "").toLowerCase().includes(q)
      )
    : metas;
  return filtered.slice(skip, skip + 60).map((m) => ({
    id: m.id,
    type: m.type,
    name: m.name,
    poster: m.poster,
  }));
}

// Pure: parse episode links from an eplist / seasons.php HTML fragment.
function parseEpisodeLinks(html) {
  const out = [];
  const seen = new Set();
  const re = /<a[^>]+href="(https?:\/\/[^"]*\/video\/[^"/]+\/)"[^>]*>/g;
  let m;
  while ((m = re.exec(html || "")) !== null) {
    const url = m[1];
    if (seen.has(url)) continue;
    const ep = extractEpisodeNumber(url);
    if (ep === null) continue;
    seen.add(url);
    const tag = m[0];
    const tm = tag.match(/title="([^"]*)"/);
    out.push({ episode: ep, url, title: tm ? decodeHtmlEntities(tm[1]) : "" });
  }
  return out;
}

function segmentAfter(html, label) {
  const m = html.match(new RegExp(label + "[\\s\\S]*?</li>"));
  return m ? m[0] : "";
}
function anchorTexts(segment) {
  const texts = [];
  const re = /<a[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(segment || "")) !== null) {
    const t = decodeHtmlEntities(m[1].replace(/<[^>]+>/g, "")).trim();
    if (t) texts.push(t);
  }
  return texts;
}

// Pure: parse a series page. Returns null when the taxonomy section is not
// exactly the dubbed-Turkish category (fail closed).
function parseSeriesPage(html, entry) {
  const catSeg = segmentAfter(html, "قسم المسلسل");
  const catM = catSeg.match(/\/category\/([^"/]+)"/);
  const category = catM ? safeDecode(catM[1]) : "";
  if (category !== TARGET_CATEGORY) return null;

  const h1m = html.match(/<h1>([\s\S]*?)<\/h1>/);
  const name = cleanDubbedTitle(h1m ? decodeHtmlEntities(h1m[1].replace(/<[^>]+>/g, "")) : entry.title);

  const og = html.match(/property="og:image" content="([^"]+)"/);
  const poster = og ? og[1] : undefined;

  let description;
  const storyM = html.match(/<h3 class="story">([\s\S]*?)<\/h3>/);
  if (storyM) description = decodeHtmlEntities(storyM[1].replace(/<[^>]+>/g, "")).slice(0, 600) || undefined;
  if (!description) {
    const ogd = html.match(/property="og:description" content="([^"]+)"/);
    if (ogd) description = decodeHtmlEntities(ogd[1]).slice(0, 600);
  }

  const yearSeg = segmentAfter(html, "سنة الانتاج");
  const yearM = yearSeg.match(/(\d{4})/);
  const releaseInfo = yearM ? yearM[1] : undefined;

  const genres = anchorTexts(segmentAfter(html, "النوع"));

  let cast = [];
  const castSegM = html.match(/بطولة[\s\S]{0,3000}?<\/div>/);
  if (castSegM) {
    const castSeg = castSegM[0];
    const seenCast = new Set();
    for (const t of anchorTexts(castSeg)) {
      if (!seenCast.has(t)) { seenCast.add(t); cast.push(t); }
    }
    cast = cast.slice(0, 20);
  }

  const tabs = [];
  const tabRe = /<li[^>]*data-season="(\d+)"[^>]*>([\s\S]*?)<\/li>/g;
  let tm2;
  while ((tm2 = tabRe.exec(html)) !== null) {
    tabs.push({ seasonId: tm2[1], label: decodeHtmlEntities(tm2[2].replace(/<[^>]+>/g, "")).trim() });
  }

  const eplistM = html.match(/<ul class="eplist">([\s\S]*?)<\/ul>/);
  const staticEpisodes = eplistM ? parseEpisodeLinks(eplistM[1]) : [];

  const themeM = html.match(/themeDir\s*=\s*"([^"]+)"/);

  return {
    base: { name, poster, description, releaseInfo, genres, cast },
    tabs,
    staticEpisodes,
    themeDir: themeM ? themeM[1] : null,
  };
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

// Reviewed season-tab exceptions (Phase E1.2 audit): tabs whose website
// label is wrong but whose episode slugs and source-post static lists
// consistently prove the actual season. Keyed by BOTH franchise and tab
// season ID — a season ID alone never triggers an exception.
const SEASON_TAB_EXCEPTIONS = {
  buyuk_selcuklu: { "9790": 2 }, // labeled الثالث مدبلج; episodes are س02 (52/52)
  "the-tailor": { "9714": 2 }, // labeled الأول مدبلج; episodes are س02 (8/8)
};

function seasonTabExceptionFor(entry, tab) {
  if (!entry || !entry.franchise || !tab || tab.seasonId === undefined || tab.seasonId === null) {
    return null;
  }
  const bySeasonId = SEASON_TAB_EXCEPTIONS[entry.franchise];
  if (!bySeasonId) return null;
  const season = bySeasonId[String(tab.seasonId)];
  return Number.isInteger(season) ? season : null;
}

// Pure: split a post's tabs into canonical dubbed tabs for the allowlisted
// season vs mismatched dubbed tabs. Subtitled tabs are neither. A dubbed tab
// is canonical when its label carries no ordinal, its ordinal equals the
// allowlist season, or a reviewed franchise+seasonId exception applies.
// Mismatches are diagnostics only — never attributed.
function selectDubbedTabsForEntry(parsedTabs, entry) {
  const canonical = [];
  const mismatched = [];
  for (const tab of parsedTabs || []) {
    if (!isDubbedTabLabel(tab.label)) continue;
    const ordinal = ordinalFromLabel(tab.label);
    if (seasonTabExceptionFor(entry, tab) !== null || ordinal === null || ordinal === entry.season) {
      canonical.push(tab);
    } else {
      mismatched.push({
        slug: entry.slug,
        allowlistedSeason: entry.season,
        tabLabel: tab.label,
        tabOrdinal: ordinal,
        seasonId: tab.seasonId || null,
      });
    }
  }
  return { canonical, mismatched };
}

// Pure: merge dubbed-tab episodes from fetched posts. Deterministic
// first-wins by (season, episode); null posts (failed fetches) are skipped.
// The allowlist season (post.entry.season) is the final authority: tabs with
// a conflicting ordinal are excluded, never silently reassigned.
function buildFranchiseVideos(postResults) {
  const byKey = new Map();
  for (const post of postResults || []) {
    if (!post || !post.entry) continue;
    for (const tab of post.tabs || []) {
      if (!isDubbedTabLabel(tab.label)) continue;
      const exceptionSeason = seasonTabExceptionFor(post.entry, tab);
      const ordinal = ordinalFromLabel(tab.label);
      if (exceptionSeason === null && ordinal !== null && ordinal !== post.entry.season) continue;
      const season = exceptionSeason !== null ? exceptionSeason : post.entry.season;
      for (const ep of tab.episodes || []) {
        const key = `${season}:${ep.episode}`;
        if (!byKey.has(key)) {
          byKey.set(key, { season, episode: ep.episode, url: ep.url, title: ep.title || "" });
        }
      }
    }
  }
  return [...byKey.values()].sort((a, b) => a.season - b.season || a.episode - b.episode);
}

async function fetchDubbedTabEpisodes(src, postUrl, themeDir, tab) {
  const base = themeDir || `${src.baseUrl}/wp-content/themes/vo2023`;
  const url = `${base}/temp/ajax/seasons.php?seriesID=${tab.seasonId}`;
  const html = await fetchText(url, {
    headers: { Referer: postUrl, "X-Requested-With": "XMLHttpRequest" },
    timeoutMs: 8000,
  });
  return parseEpisodeLinks(html);
}

async function fetchSeriesPost(src, entry) {
  let html;
  try {
    html = await fetchText(entry.canonicalUrl, { timeoutMs: 8000 });
  } catch {
    return null;
  }
  const parsed = parseSeriesPage(html, entry);
  if (!parsed) return null;

  const { canonical, mismatched } = selectDubbedTabsForEntry(parsed.tabs, entry);
  for (const d of mismatched) {
    console.warn("[eishq] mismatched dubbed tab skipped " + JSON.stringify(d));
  }

  const firstDubbedTab = (parsed.tabs || []).find((t) => isDubbedTabLabel(t.label)) || null;
  const tabs = [];
  let firstCanonicalDone = false;
  for (const tab of canonical) {
    const exceptionSeason = seasonTabExceptionFor(entry, tab);
    if (exceptionSeason !== null) {
      console.warn(
        "[eishq] season-tab exception applied " +
          JSON.stringify({
            franchise: entry.franchise,
            seasonId: tab.seasonId,
            tabLabel: tab.label,
            tabOrdinal: ordinalFromLabel(tab.label),
            resultingSeason: exceptionSeason,
            slug: entry.slug,
          })
      );
    }
    let episodes = [];
    try {
      episodes = await fetchDubbedTabEpisodes(src, entry.canonicalUrl, parsed.themeDir, tab);
    } catch {
      episodes = [];
    }
    if (episodes.length === 0 && !firstCanonicalDone && tab === firstDubbedTab) {
      episodes = parsed.staticEpisodes;
    }
    firstCanonicalDone = true;
    tabs.push({
      label: tab.label,
      seasonId: tab.seasonId !== undefined ? tab.seasonId : null,
      season: exceptionSeason !== null ? exceptionSeason : entry.season,
      episodes,
    });
  }
  const hasAnyDubbedTab = (parsed.tabs || []).some((t) => isDubbedTabLabel(t.label));
  if (!hasAnyDubbedTab && parsed.staticEpisodes.length > 0) {
    tabs.push({ label: "مدبلج", seasonId: null, season: entry.season, episodes: parsed.staticEpisodes });
  }
  return {
    entry,
    base: parsed.base,
    tabs,
    diagnostics: {
      mismatchedTabs: mismatched,
      complete: canonical.length > 0 && mismatched.length === 0,
    },
  };
}

function parseListingCards(html) {
  const cards = [];
  const chunks = html.split('<article class="postEp">').slice(1);
  for (const ch of chunks) {
    const m = ch.match(/<a href="https:\/\/[^"/]+\/video\/series\/([^"/]+)\/"/);
    if (!m) continue;
    const tm = ch.match(/<div class="title">\s*([\s\S]*?)\s*<\/div>/);
    const title = tm ? decodeHtmlEntities(tm[1].replace(/<[^>]+>/g, "")).trim() : "";
    const pm = ch.match(/background-image:url\(['"]?([^'")]+)['"]?\)/);
    cards.push({ slug: m[1], title, poster: pm ? pm[1] : undefined });
  }
  return cards;
}

async function loadEishqIndex(src, allowlist) {
  const cacheKey = src.baseUrl;
  const cached = indexCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < INDEX_TTL_MS) return cached.metas;

  const pageUrl = (n) => (n === 1 ? `${src.baseUrl}/video/series/` : `${src.baseUrl}/video/series/page/${n}/`);
  let firstHtml;
  try {
    firstHtml = await fetchText(pageUrl(1), { timeoutMs: 8000 });
  } catch {
    return [];
  }
  let maxPage = 1;
  for (const m of firstHtml.matchAll(/\/video\/series\/page\/(\d+)\//g)) {
    maxPage = Math.max(maxPage, parseInt(m[1], 10));
  }
  maxPage = Math.min(maxPage, 50);

  const cardsByPage = new Map([[1, parseListingCards(firstHtml)]]);
  for (let start = 2; start <= maxPage; start += 5) {
    const batch = [];
    for (let n = start; n < Math.min(start + 5, maxPage + 1); n++) batch.push(n);
    const results = await Promise.allSettled(
      batch.map((n) => fetchText(pageUrl(n), { timeoutMs: 8000 }))
    );
    results.forEach((r, i) => {
      if (r.status === "fulfilled") cardsByPage.set(batch[i], parseListingCards(r.value));
    });
  }
  const cards = [];
  for (let n = 1; n <= maxPage; n++) {
    if (cardsByPage.has(n)) cards.push(...cardsByPage.get(n));
  }
  const metas = buildFranchiseIndex(cards, allowlist);
  indexCache.set(cacheKey, { ts: Date.now(), metas });
  return metas;
}

async function handleEishqCatalog(src, extra = {}) {
  try {
    const allowlist = loadEishqAllowlist();
    if (allowlist.entries.length === 0) return { metas: [] };
    const index = await loadEishqIndex(src, allowlist);
    return { metas: paginateMetas(index, extra) };
  } catch {
    return { metas: [] };
  }
}

async function handleEishqMeta(src, itemId) {
  try {
    const franchise = String(itemId || "").replace(/^eishq_series_/, "");
    const allowlist = loadEishqAllowlist();
    const entries = (allowlist.byFranchise.get(franchise) || [])
      .slice()
      .sort((a, b) => a.season - b.season || a.slug.localeCompare(b.slug));
    if (entries.length === 0) return { meta: null };

    const postResults = [];
    for (const entry of entries) {
      const post = await fetchSeriesPost(src, entry);
      if (post) postResults.push(post);
    }
    if (postResults.length === 0) return { meta: null };

    const base = postResults[0].base;
    const videos = buildFranchiseVideos(postResults).map((v) => ({
      id: formatEishqVideoId(itemId, v.season, v.episode),
      title: v.title || `الحلقة ${v.episode}`,
      season: v.season,
      episode: v.episode,
    }));

    const meta = {
      id: itemId,
      type: "series",
      name: base.name,
      poster: base.poster,
      description: base.description,
      releaseInfo: base.releaseInfo,
      genres: base.genres && base.genres.length ? base.genres : undefined,
      cast: base.cast && base.cast.length ? base.cast : undefined,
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
  handleEishqCatalog,
  handleEishqMeta,
  loadEishqAllowlist,
  ordinalFromLabel,
  isDubbedTabLabel,
  cleanDubbedTitle,
  extractEpisodeNumber,
  formatEishqVideoId,
  buildFranchiseIndex,
  paginateMetas,
  parseEpisodeLinks,
  parseSeriesPage,
  buildFranchiseVideos,
  selectDubbedTabsForEntry,
  seasonTabExceptionFor,
  TARGET_CATEGORY,
};
