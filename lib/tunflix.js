const fs = require("fs");
const path = require("path");
const { parse } = require("node-html-parser");
const { fetchText, slugifyUrl, decodeHtmlEntities } = require("./scraper");

const CACHE_TTL_MS = 10 * 60 * 1000;
const feedCache = new Map();
const watchIndexCache = new Map();

const ARABIC_TUNISIAN_LABELS = new Set([
  "تونسي",
  "q تونسي",
  "q تونسي قصير",
  "مصري",
  "لبنان",
  "لبناني",
  "عربي",
  "سوري",
  "مغربي",
  "جزائري",
  "خليجي",
  "عراقي",
  "فلسطيني",
  "أردني",
  "رمضان 2026",
  "رمضان 2025",
  "رمضان 2024",
  "رمضان 2023",
  "رمضان",
]);

const STRONG_ARABIC_LABELS = new Set([
  "تونسي",
  "q تونسي",
  "q تونسي قصير",
  "مصري",
  "لبنان",
  "لبناني",
  "عربي",
  "سوري",
  "مغربي",
  "جزائري",
  "خليجي",
  "عراقي",
  "فلسطيني",
  "أردني",
]);

const FOREIGN_LABELS = new Set([
  "Turki",
  "Korean",
  "hindi",
  "Indonesia",
  "Anime",
  "Cartoon",
  "أسيوي",
  "أجنبي",
]);

const ARAB_COUNTRY_CODES = new Set([
  "tn",
  "eg",
  "ma",
  "dz",
  "lb",
  "sy",
  "iq",
  "jo",
  "ps",
  "sa",
  "ae",
  "kw",
  "qa",
  "bh",
  "om",
  "ly",
  "sd",
  "ye",
]);

function isTunisianOrArabic(entry) {
  const cats = (entry.category || []).map((c) => (c.term || "").trim());
  const content = entry.content?.$t || "";
  const countryMatch = content.match(/data-country=["']([^"']+)["']/i);
  const country = countryMatch ? countryMatch[1].toLowerCase().trim() : "";

  const hasStrongArabic = cats.some((c) => STRONG_ARABIC_LABELS.has(c)) || ARAB_COUNTRY_CODES.has(country);
  if (hasStrongArabic) return true;

  const hasForeign = cats.some((c) => FOREIGN_LABELS.has(c));
  if (hasForeign) return false;

  const hasArabicOrRamadan = cats.some((c) => ARABIC_TUNISIAN_LABELS.has(c));
  if (hasArabicOrRamadan) return true;

  return false;
}

const TUNISIAN_LABELS = new Set(["تونسي", "q تونسي", "q تونسي قصير"]);

const TUNISIAN_EXCEPTIONS_FILE = path.join(
  __dirname,
  "..",
  "config",
  "tunisian-exceptions.json"
);
let tunisianExceptionsCache = null;

// Explicitly approved Tunisian exceptions (see config/tunisian-exceptions.json):
// verified Tunisian posts that carry no Tunisian label / data-country="tn".
// Matched ONLY by immutable Blogger postId, never by title. Fails closed:
// a post whose postId is absent or not in the set never passes via this path.
function loadTunisianExceptions() {
  if (tunisianExceptionsCache) return tunisianExceptionsCache;
  const ids = new Set();
  try {
    const parsed = JSON.parse(fs.readFileSync(TUNISIAN_EXCEPTIONS_FILE, "utf8"));
    const list = Array.isArray(parsed) ? parsed : parsed.exceptions;
    if (Array.isArray(list)) {
      for (const e of list) {
        const id = String((e && e.postId) || "").trim();
        if (/^\d+$/.test(id)) ids.add(id);
      }
    }
  } catch {
    // Missing/unreadable exceptions file -> empty set (no exceptions granted)
  }
  tunisianExceptionsCache = ids;
  return ids;
}

function getBloggerPostId(entry) {
  const m = String((entry && entry.id && entry.id.$t) || "").match(/post-(\d+)$/);
  return m ? m[1] : "";
}

// Strict Tunisian test: Tunisian category label OR data-country="tn" OR an
// explicitly approved exception matched by Blogger postId. No Ramadan fallback.
function isTunisianStrict(entry, exceptionIds) {
  const cats = (entry.category || []).map((c) => (c.term || "").trim());
  if (cats.some((c) => TUNISIAN_LABELS.has(c))) return true;
  const content = (entry.content && entry.content.$t) || "";
  const countryMatch = content.match(/data-country=["']([^"']+)["']/i);
  if (countryMatch && countryMatch[1].toLowerCase().trim() === "tn") return true;
  const postId = getBloggerPostId(entry);
  return !!postId && !!exceptionIds && exceptionIds.has(postId);
}

// Arabic-original entries: pass the pan-Arab filter but carry no Tunisian
// evidence (label or data-country="tn") and are not approved Tunisian
// exceptions. Used only for the Arabic movies/series catalogs.
function isArabicOriginalEntry(entry, exceptionIds) {
  const postId = getBloggerPostId(entry);
  if (postId && exceptionIds && exceptionIds.has(postId)) return false;
  const cats = (entry.category || []).map((c) => (c.term || "").trim());
  if (cats.some((c) => TUNISIAN_LABELS.has(c))) return false;
  const content = (entry.content && entry.content.$t) || "";
  const countryMatch = content.match(/data-country=["']([^"']+)["']/i);
  if (countryMatch && countryMatch[1].toLowerCase().trim() === "tn") return false;
  return isTunisianOrArabic(entry);
}

function classifyType(title, cats) {
  const t = String(title || "");
  if (/مسلسل|سلسلة|سيتكوم|سيت كوم/.test(t)) return "series";
  if (/^فيلم|\bفيلم\b|\bfilm\b/i.test(t)) return "movie";
  if (cats.some((c) => /رمضان/.test(c))) return "series";
  if (/\bS\d+\b|season\s*\d+|موسم\s*\d+|الحلقة|حلقات/i.test(t)) return "series";
  return "movie";
}

function extractPosterFromHtml(html, fallbackUrl) {
  if (!html) return undefined;
  const root = parse(html);
  const img = root.querySelector("img");
  const raw =
    img?.getAttribute("data-src") ||
    img?.getAttribute("src") ||
    "";
  if (raw && /^https?:\/\//i.test(raw)) return raw;
  return fallbackUrl || undefined;
}

function extractDescriptionFromHtml(html) {
  if (!html) return undefined;
  const root = parse(html);
  const story =
    root.querySelector(".story-content") ||
    root.querySelector(".story-container") ||
    root.querySelector(".description");
  const text = decodeHtmlEntities(story ? story.text : "");
  if (text && text.length >= 5) return text.slice(0, 600);
  return undefined;
}

function extractMediaUrls(html) {
  if (!html) return [];
  const normalized = html
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\\\//g, "/");
  const regex = /https?:\/\/[^\s"'<>\\)]+?\.(?:mp4|m3u8)(?:\?[^\s"'<>\\)]*)?/gi;
  const seen = new Set();
  const urls = [];
  let m;
  while ((m = regex.exec(normalized)) !== null) {
    const u = m[0];
    if (seen.has(u)) continue;
    // Skip obvious ad or preview gifs
    if (/doubleclick|googlesyndication/i.test(u)) continue;
    seen.add(u);
    urls.push(u);
  }
  return urls;
}

function extractWatchSlugs(html) {
  if (!html) return [];
  const slugs = [];
  const seen = new Set();
  const regex = /https?:\/\/(?:playertunflix|tunflixmovie|ttunflix)\.blogspot\.com\/p\/([^"'?#\s]+?\.html)/gi;
  let m;
  while ((m = regex.exec(html)) !== null) {
    const slug = m[1].toLowerCase();
    if (!seen.has(slug)) {
      seen.add(slug);
      slugs.push(slug);
    }
  }
  return slugs;
}

function unescapeXml(str) {
  return String(str || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#039;/g, "'")
    .replace(/&amp;/g, "&");
}

function normalizeEntry(entry, srcIdx) {
  const title = decodeHtmlEntities(entry.title?.$t || "Untitled");
  const cats = (entry.category || []).map((c) => (c.term || "").trim());
  const content = entry.content?.$t || "";
  const altUrl =
    (entry.link || []).find((l) => l.rel === "alternate")?.href || "";
  const slug = slugifyUrl(altUrl || title);
  const type = classifyType(title, cats);
  const id = `src${srcIdx}_${type}_${slug}`;

  const yearAttr = content.match(/data-year=["'](\d{4})["']/i);
  const yearText = title.match(/\b(19\d{2}|20\d{2})\b/);
  const releaseInfo = yearAttr?.[1] || yearText?.[1] || undefined;

  const imdbAttr = content.match(/data-imdb=["']([^"']+)["']/i);
  const poster = extractPosterFromHtml(content);
  const description = extractDescriptionFromHtml(content);

  return {
    id,
    type,
    name: title,
    poster,
    description,
    releaseInfo,
    imdbRating: imdbAttr?.[1] || undefined,
    url: altUrl,
    blogPostId: getBloggerPostId(entry),
    cats,
    directStreams: extractMediaUrls(content),
    watchSlugs: extractWatchSlugs(content),
    rawContent: content,
  };
}

async function fetchBloggerPostsPage(blogUrl, startIndex, maxResults = 150) {
  const url = `${blogUrl.replace(/\/$/, "")}/feeds/posts/default?alt=json&max-results=${maxResults}&start-index=${startIndex}`;
  const text = await fetchText(url, { timeoutMs: 15000 });
  return JSON.parse(text);
}

async function loadTunflixCatalog(src, srcIdx, mode = "orig") {
  const blogUrl = src.blogUrl || "https://ttunflix.blogspot.com";
  const cacheKey = `${srcIdx}:${blogUrl}:${mode}`;
  const cached = feedCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.items;
  }

  const first = await fetchBloggerPostsPage(blogUrl, 1, 150);
  const total = parseInt(first?.feed?.openSearch$totalResults?.$t || "0", 10);
  const entries = [...(first?.feed?.entry || [])];

  const starts = [];
  for (let i = 151; i <= Math.min(total, 1500); i += 150) {
    starts.push(i);
  }

  const pages = await Promise.all(
    starts.map((start) =>
      fetchBloggerPostsPage(blogUrl, start, 150).catch(() => null)
    )
  );
  for (const p of pages) {
    if (p?.feed?.entry) entries.push(...p.feed.entry);
  }

  let filtered;
  if (mode === "arabic") {
    const exceptionIds = loadTunisianExceptions();
    filtered = entries.filter((e) => isArabicOriginalEntry(e, exceptionIds));
  } else if (src.countryFilter === "tn") {
    // Strict Tunisian-only mode (Phase 1): Tunisian label / data-country="tn",
    // plus explicitly approved exceptions matched by Blogger postId only.
    const exceptionIds = loadTunisianExceptions();
    filtered = entries.filter((e) => isTunisianStrict(e, exceptionIds));
  } else {
    const onlyAr = src.onlyArabicTunisian !== false;
    filtered = onlyAr ? entries.filter(isTunisianOrArabic) : entries;
  }
  const items = filtered.map((e) => normalizeEntry(e, srcIdx));

  // Dedupe by id
  const seen = new Set();
  const deduped = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    deduped.push(item);
  }

  feedCache.set(cacheKey, { ts: Date.now(), items: deduped });
  return deduped;
}

async function loadWatchBlogIndex(watchBlogUrl) {
  const key = `blog:${watchBlogUrl}`;
  const cached = watchIndexCache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.map;
  }

  const map = new Map();
  try {
    const base = watchBlogUrl.replace(/\/$/, "");
    const firstText = await fetchText(
      `${base}/feeds/pages/default?alt=json&max-results=150&start-index=1`,
      { timeoutMs: 15000 }
    );
    const first = JSON.parse(firstText);
    const total = parseInt(first?.feed?.openSearch$totalResults?.$t || "0", 10);
    const entries = [...(first?.feed?.entry || [])];

    const starts = [];
    for (let i = 151; i <= Math.min(total, 600); i += 150) starts.push(i);
    const rest = await Promise.all(
      starts.map((s) =>
        fetchText(
          `${base}/feeds/pages/default?alt=json&max-results=150&start-index=${s}`,
          { timeoutMs: 15000 }
        )
          .then((t) => JSON.parse(t))
          .catch(() => null)
      )
    );
    for (const r of rest) {
      if (r?.feed?.entry) entries.push(...r.feed.entry);
    }

    for (const e of entries) {
      const href = (e.link || []).find((l) => l.rel === "alternate")?.href || "";
      const m = href.match(/\/p\/([^/?#]+\.html)/i);
      if (!m) continue;
      map.set(m[1].toLowerCase(), e.content?.$t || "");
    }
  } catch {
    // ignore
  }

  watchIndexCache.set(key, { ts: Date.now(), map });
  return map;
}

async function loadWatchXmlIndex(baseUrl) {
  const key = `xml:${baseUrl}`;
  const cached = watchIndexCache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.map;
  }

  const map = new Map();
  try {
    const xmlUrl = `${baseUrl.replace(/\/$/, "")}/data/watch-pages-feed.xml`;
    const xml = await fetchText(xmlUrl, { timeoutMs: 20000 });
    const entries = xml.split("<entry>").slice(1);
    for (const e of entries) {
      const fnMatch = e.match(/<blogger:filename>\/p\/([^<]+\.html)<\/blogger:filename>/i);
      if (!fnMatch) continue;
      const contentMatch = e.match(/<content[^>]*>([\s\S]*?)<\/content>/i);
      if (!contentMatch) continue;
      map.set(fnMatch[1].toLowerCase(), unescapeXml(contentMatch[1]));
    }
  } catch {
    // ignore
  }

  watchIndexCache.set(key, { ts: Date.now(), map });
  return map;
}

async function resolveWatchPageHtml(item, src) {
  if (!item.watchSlugs || item.watchSlugs.length === 0) return null;

  const watchBlogUrl = src.watchBlogUrl || "https://tunflixmovie.blogspot.com";
  const blogMap = await loadWatchBlogIndex(watchBlogUrl);
  for (const slug of item.watchSlugs) {
    if (blogMap.has(slug)) return blogMap.get(slug);
  }

  const xmlMap = await loadWatchXmlIndex(src.baseUrl || "https://tunflix-tv.vercel.app");
  for (const slug of item.watchSlugs) {
    if (xmlMap.has(slug)) return xmlMap.get(slug);
  }

  return null;
}

function extractEpisodesFromWatchHtml(html, itemId) {
  const urls = extractMediaUrls(html);
  if (urls.length === 0) return [];

  // Prefer keeping unique video IDs (avoiding duplicate qualities if same Wix video ID)
  const byVideoKey = new Map();
  for (const u of urls) {
    const wixMatch = u.match(/video\.wixstatic\.com\/video\/([^/]+)/i);
    const key = wixMatch ? wixMatch[1] : u;
    const is1080 = /\/1080p\//i.test(u);
    const existing = byVideoKey.get(key);
    if (!existing || (is1080 && !/\/1080p\//i.test(existing))) {
      byVideoKey.set(key, u);
    }
  }

  const uniqueUrls = Array.from(byVideoKey.values());
  return uniqueUrls.map((url, idx) => ({
    id: `${itemId}:1:${idx + 1}`,
    title: `الحلقة ${idx + 1}`,
    season: 1,
    episode: idx + 1,
    url,
  }));
}

async function handleTunflixCatalog(src, srcIdx, type, extra = {}, mode = "orig") {
  const items = await loadTunflixCatalog(src, srcIdx, mode);
  const q = (extra.search || "").toLowerCase().trim();
  const skip = parseInt(extra.skip || "0", 10) || 0;

  const filtered = items.filter((item) => {
    if (item.type !== type) return false;
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      (item.description || "").toLowerCase().includes(q) ||
      item.cats.some((c) => c.toLowerCase().includes(q))
    );
  });

  const slice = filtered.slice(skip, skip + 60);
  return {
    metas: slice.map(({ id, type: t, name, poster }) => ({
      id,
      type: t,
      name,
      poster,
    })),
  };
}

async function handleTunflixMeta(src, srcIdx, itemId) {
  const baseId = String(itemId).split(":")[0];
  let items = await loadTunflixCatalog(src, srcIdx);
  let item = items.find((i) => i.id === baseId);
  if (!item) {
    const arabicItems = await loadTunflixCatalog(src, srcIdx, "arabic");
    item = arabicItems.find((i) => i.id === baseId);
  }
  if (!item) return { meta: null };

  const meta = {
    id: item.id,
    type: item.type,
    name: item.name,
    poster: item.poster,
    description: item.description,
    releaseInfo: item.releaseInfo,
    imdbRating: item.imdbRating,
  };

  if (item.type === "series") {
    let episodes = [];
    const watchHtml = await resolveWatchPageHtml(item, src);
    if (watchHtml) {
      episodes = extractEpisodesFromWatchHtml(watchHtml, item.id);
    }
    if (episodes.length === 0 && item.directStreams.length > 0) {
      episodes = extractEpisodesFromWatchHtml(item.rawContent, item.id);
    }
    if (episodes.length === 0) {
      episodes = [
        {
          id: `${item.id}:1:1`,
          title: "الحلقة 1",
          season: 1,
          episode: 1,
        },
      ];
    }
    meta.videos = episodes.map(({ id, title, season, episode }) => ({
      id,
      title,
      season,
      episode,
    }));
  }

  return { meta };
}

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Origin: "https://tunflixmovie.blogspot.com",
  Referer: "https://tunflixmovie.blogspot.com/",
};

function labelStreamQuality(url) {
  if (/\/1080p\//i.test(url)) return "1080p";
  if (/\/720p\//i.test(url)) return "720p";
  if (/\/480p\//i.test(url)) return "480p";
  if (/\/360p\//i.test(url)) return "360p";
  if (/\.m3u8/i.test(url)) return "HLS";
  return "MP4";
}

function buildWixCandidates(url) {
  const clean = String(url).replace(/\?fileUsed=false$/i, "");
  const m = clean.match(/^(https:\/\/video\.wixstatic\.com\/video\/[^/]+)\/(?:1080p|720p|480p|360p)\/mp4\/file\.mp4/i);
  if (!m) return [clean];
  const base = m[1];
  return [
    `${base}/1080p/mp4/file.mp4`,
    `${base}/720p/mp4/file.mp4`,
    `${base}/480p/mp4/file.mp4`,
  ];
}

async function checkPlayableUrl(url) {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      headers: { "User-Agent": BROWSER_HEADERS["User-Agent"] },
      redirect: "follow",
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) return true;
    return false;
  } catch {
    return false;
  }
}

async function expandAndVerifyWixUrl(rawUrl) {
  const candidates = buildWixCandidates(rawUrl);
  if (candidates.length === 1) return [rawUrl];

  const checks = await Promise.all(
    candidates.map(async (u) => ({ url: u, ok: await checkPlayableUrl(u) }))
  );
  const working = checks.filter((c) => c.ok).map((c) => c.url);
  return working.length > 0 ? working : [candidates[1] || candidates[0]];
}

async function resolveWorkerUrls(watchHtml) {
  if (!watchHtml) return [];
  const workerMatches = [
    ...new Set(
      (watchHtml.match(/https?:\/\/[a-z0-9-]+\.solitary-shadow-[a-z0-9-]+\.workers\.dev/gi) || [])
        .concat(watchHtml.match(/const\s+WORKER\s*=\s*['"](https?:\/\/[^'"]+\.workers\.dev)['"]/gi)?.map((s) => s.match(/https?:\/\/[^'"]+/)?.[0]) || [])
        .filter(Boolean)
    ),
  ];
  const results = [];

  for (const worker of workerMatches) {
    try {
      const base = worker.replace(/\/$/, "");
      const tokRes = await fetch(`${base}/token`, {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(8000),
      });
      if (!tokRes.ok) continue;
      const tokData = await tokRes.json();
      if (!tokData?.token || !tokData?.ts) continue;

      const playUrl = `${base}/play?t=${encodeURIComponent(tokData.token)}&ts=${encodeURIComponent(tokData.ts)}&direct=1`;
      const playRes = await fetch(playUrl, {
        headers: BROWSER_HEADERS,
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      });
      const loc = playRes.headers.get("location");
      if (loc && /^https?:\/\//i.test(loc)) {
        const verified = await expandAndVerifyWixUrl(loc);
        results.push(...verified);
      }
    } catch {
      // ignore failed worker
    }
  }

  return [...new Set(results)];
}

async function handleTunflixStream(src, srcIdx, itemId) {
  const parts = String(itemId).split(":");
  const baseId = parts[0];
  const epNum = parts.length >= 3 ? parseInt(parts[2], 10) : 1;
  const srcName = src.name || "TunFlix";

  let items = await loadTunflixCatalog(src, srcIdx);
  let item = items.find((i) => i.id === baseId);
  if (!item) {
    const arabicItems = await loadTunflixCatalog(src, srcIdx, "arabic");
    item = arabicItems.find((i) => i.id === baseId);
  }
  if (!item) return { streams: [] };

  let streams = [];
  const watchHtml = await resolveWatchPageHtml(item, src);

  if (item.type === "series" && watchHtml) {
    const episodes = extractEpisodesFromWatchHtml(watchHtml, item.id);
    const chosen = episodes.find((e) => e.episode === epNum) || episodes[0];
    if (chosen?.url) {
      const verified = await expandAndVerifyWixUrl(chosen.url);
      streams = verified.map((url) => ({
        name: srcName,
        title: `${srcName} — الحلقة ${chosen.episode} (${labelStreamQuality(url)})`,
        url,
      }));
    } else {
      const workerUrls = await resolveWorkerUrls(watchHtml);
      streams = workerUrls.map((url) => ({
        name: srcName,
        title: `${srcName} — الحلقة ${epNum} (${labelStreamQuality(url)})`,
        url,
      }));
    }
  }

  // For MOVIES: ALWAYS prioritize the WATCH PAGE (full movie), NOT the post iframe (trailer)!
  if (item.type === "movie" && watchHtml) {
    const directWatchUrls = extractMediaUrls(watchHtml);
    if (directWatchUrls.length > 0) {
      const verifiedAll = [];
      for (const u of directWatchUrls.slice(0, 3)) {
        const verified = await expandAndVerifyWixUrl(u);
        verifiedAll.push(...verified);
      }
      const unique = [...new Set(verifiedAll)];
      streams = unique.map((url) => ({
        name: srcName,
        title: `${srcName} — فيلم كامل (${labelStreamQuality(url)})`,
        url,
      }));
    } else {
      const workerUrls = await resolveWorkerUrls(watchHtml);
      if (workerUrls.length > 0) {
        streams = workerUrls.map((url) => ({
          name: srcName,
          title: `${srcName} — فيلم كامل (${labelStreamQuality(url)})`,
          url,
        }));
      }
    }
  }

  // Only if NO full watch page exists, clearly mark post video as Trailer so we never mislead the user
  if (streams.length === 0 && item.directStreams.length > 0) {
    streams = item.directStreams.map((url) => ({
      name: srcName,
      title: `⚠️ إعلان فقط (Trailer) — ${labelStreamQuality(url)}`,
      url,
    }));
  }

  return { streams };
}

module.exports = {
  handleTunflixCatalog,
  handleTunflixMeta,
  handleTunflixStream,
  loadTunflixCatalog,
  loadTunisianExceptions,
  getBloggerPostId,
  isTunisianStrict,
  isArabicOriginalEntry,
};
