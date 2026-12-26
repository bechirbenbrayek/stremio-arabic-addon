const fs = require("fs");
const path = require("path");
const {
  fetchText,
  resolveUrl,
  extractCards,
  extractMetaDetails,
  extractStreamsFromHtml,
  extractIframeUrls,
} = require("./scraper");
const {
  handleTunflixCatalog,
  handleTunflixMeta,
  handleTunflixStream,
} = require("./tunflix");
const { handleEishqCatalog, handleEishqMeta } = require("./eishq");
const { handleKanalDCatalog, handleKanalDMeta, handleKanalDStream } = require("./kanald");

const SOURCES_FILE = path.join(__dirname, "..", "config", "sources.json");

// In-memory lookup maps (warm cache; handlers also rebuild by re-scanning listing pages)
const idToUrl = new Map();
const idToCard = new Map();
const episodeToUrl = new Map();

const DEMO_ITEMS = {
  movie: [
    {
      id: "demo_movie_big_buck_bunny",
      type: "movie",
      name: "Big Buck Bunny (Demo)",
      poster: "https://peach.blender.org/wp-content/uploads/title_anouncement.jpg?x11217",
      description:
        "فيلم تجريبي للتأكد أن الإضافة تخدم على Stremio. ابعث رابط موقعك الأول باش نضيفو الأفلام الحقيقية.",
      releaseInfo: "2008",
      streamUrl:
        "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
    },
  ],
  series: [
    {
      id: "demo_series_sintel",
      type: "series",
      name: "Sintel Series (Demo)",
      poster: "https://durian.blender.org/wp-content/uploads/2010/06/05.8b_comp_000272.jpg",
      description:
        "مسلسل تجريبي فيه حلقتين للتأكد أن الحلقات والتشغيل يخدمو على Stremio.",
      releaseInfo: "2010",
      videos: [
        {
          id: "demo_series_sintel:1:1",
          title: "Episode 1 — Sintel (Demo)",
          season: 1,
          episode: 1,
          streamUrl:
            "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
        },
        {
          id: "demo_series_sintel:1:2",
          title: "Episode 2 — Elephants Dream (Demo)",
          season: 1,
          episode: 2,
          streamUrl:
            "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4",
        },
      ],
    },
  ],
};

function loadSources() {
  if (process.env.SOURCES_JSON) {
    try {
      const parsed = JSON.parse(process.env.SOURCES_JSON);
      if (Array.isArray(parsed)) return parsed.filter((s) => s && s.baseUrl);
      if (Array.isArray(parsed.sources)) return parsed.sources.filter((s) => s && s.baseUrl);
    } catch {
      // Fall back to file if env var is invalid JSON
    }
  }

  try {
    const raw = fs.readFileSync(SOURCES_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.sources)) return parsed.sources.filter((s) => s && s.baseUrl);
  } catch {
    // Missing or unreadable file -> Demo Mode
  }
  return [];
}

function getManifest() {
  const sources = loadSources();
  const isDemo = sources.length === 0;
  const catalogs = [];

  if (isDemo) {
    catalogs.push(
      {
        type: "movie",
        id: "demo_movies",
        name: "Demo — أفلام",
        extra: [
          { name: "search", isRequired: false },
          { name: "skip", isRequired: false },
        ],
      },
      {
        type: "series",
        id: "demo_series",
        name: "Demo — مسلسلات",
        extra: [
          { name: "search", isRequired: false },
          { name: "skip", isRequired: false },
        ],
      }
    );
  } else {
    sources.forEach((src, i) => {
      if (src.type === "eishq") {
        catalogs.push({
          type: "series",
          id: "eishq_series_dubbed",
          name: "مسلسلات تركية مدبلجة بالعربية",
          extra: [
            { name: "search", isRequired: false },
            { name: "skip", isRequired: false },
          ],
        });
        return;
      }
      if (src.type === "krmzi") {
        catalogs.push({
          type: "series",
          id: "krmzi_series_subtitled",
          name: "مسلسلات تركية مترجمة بالعربية",
          extra: [
            { name: "search", isRequired: false },
            { name: "skip", isRequired: false },
          ],
        });
        return;
      }
      const label = src.name || `Site ${i + 1}`;
      catalogs.push(
        {
          type: "movie",
          id: `src${i}_movies`,
          name: src.type === "tunflix" ? "أفلام تونسية" : `${label} — أفلام`,
          extra: [
            { name: "search", isRequired: false },
            { name: "skip", isRequired: false },
          ],
        },
        {
          type: "series",
          id: `src${i}_series`,
          name: src.type === "tunflix" ? "مسلسلات تونسية" : `${label} — مسلسلات`,
          extra: [
            { name: "search", isRequired: false },
            { name: "skip", isRequired: false },
          ],
        }
      );
      if (src.type === "tunflix") {
        catalogs.push(
          {
            type: "movie",
            id: "arabic_movies",
            name: "أفلام عربية",
            extra: [
              { name: "search", isRequired: false },
              { name: "skip", isRequired: false },
            ],
          },
          {
            type: "series",
            id: "arabic_series",
            name: "مسلسلات عربية",
            extra: [
              { name: "search", isRequired: false },
              { name: "skip", isRequired: false },
            ],
          }
        );
      }
    });
  }

  return {
    id: "community.arabic.sources.addon",
    version: "1.0.0",
    name: "Stremio Arabic Addon | Bechir",
    description: isDemo
      ? "إضافة Stremio للأفلام والمسلسلات العربية (وضع تجريبي حالياً — في انتظار إضافة المواقع)."
      : "أفلام ومسلسلات تونسية وعربية، ومسلسلات تركية مدبلجة ومترجمة بالعربية.",
    resources: ["catalog", "meta", "stream"],
    types: ["movie", "series"],
    catalogs: isDemo
      ? catalogs
      : [
          ...catalogs,
          {
            type: "series",
            id: "kanald_series_originals",
            name: "Turkish Originals — Kanal D",
            extra: [
              { name: "search", isRequired: false },
              { name: "skip", isRequired: false },
            ],
          },
        ],
    behaviorHints: { configurable: false },
    idPrefixes: ["src", "demo_", "eishq_", "krmzi_"],
  };
}

function toArray(val, fallback) {
  if (Array.isArray(val) && val.length > 0) return val;
  if (typeof val === "string" && val.trim()) return [val.trim()];
  return [fallback];
}

function appendPageToUrl(urlStr, pageNum) {
  if (pageNum <= 1) return urlStr;
  try {
    const u = new URL(urlStr);
    if (u.pathname.endsWith("/")) {
      u.pathname = `${u.pathname}page/${pageNum}/`;
    } else {
      u.pathname = `${u.pathname}/page/${pageNum}/`;
    }
    return u.toString();
  } catch {
    return urlStr;
  }
}

async function fetchListingCards(src, srcIdx, type, options = {}) {
  const { search = "", skip = 0 } = options;
  const selector = type === "movie" ? src.movieSelector : src.seriesSelector;
  const basePaths = toArray(type === "movie" ? src.moviesPath : src.seriesPath, "/");

  let candidateUrls = [];
  if (search && search.trim()) {
    const encoded = encodeURIComponent(search.trim());
    const patterns = toArray(
      src.searchPatterns,
      "/?s={q}"
    );
    candidateUrls = patterns.map((p) => {
      const filled = p.replace(/\{q\}/g, encoded);
      return resolveUrl(filled, src.baseUrl);
    }).filter(Boolean);
  } else {
    const pageNum = skip > 0 ? Math.floor(skip / 20) + 1 : 1;
    candidateUrls = basePaths
      .map((p) => resolveUrl(p, src.baseUrl))
      .filter(Boolean)
      .map((u) => appendPageToUrl(u, pageNum));
  }

  for (const url of candidateUrls) {
    try {
      const html = await fetchText(url);
      const cards = extractCards(html, url, type, srcIdx, selector);
      if (cards.length > 0) {
        for (const c of cards) {
          idToUrl.set(c.id, c.url);
          idToCard.set(c.id, c);
        }
        return cards;
      }
    } catch {
      // Try next candidate URL
    }
  }

  return [];
}

function parseCatalogId(catalogId) {
  if (catalogId === "demo_movies") return { demo: true, type: "movie" };
  if (catalogId === "demo_series") return { demo: true, type: "series" };
  if (catalogId === "eishq_series_dubbed") return { provider: "eishq", type: "series" };
  if (catalogId === "krmzi_series_subtitled") return { provider: "krmzi", type: "series" };
  if (catalogId === "kanald_series_originals") return { provider: "kanald", type: "series" };
  if (catalogId === "arabic_movies") return { provider: "tunflix-arabic", type: "movie" };
  if (catalogId === "arabic_series") return { provider: "tunflix-arabic", type: "series" };
  const match = String(catalogId).match(/^src(\d+)_(movies|series)$/);
  if (!match) return null;
  return {
    demo: false,
    srcIdx: parseInt(match[1], 10),
    type: match[2] === "movies" ? "movie" : "series",
  };
}

function parseItemId(itemId) {
  const cleanId = String(itemId).split(":")[0];
  if (cleanId.startsWith("demo_")) {
    return { demo: true, baseId: cleanId, fullId: String(itemId) };
  }
  if (cleanId.startsWith("eishq_series_")) {
    return { provider: "eishq", baseId: cleanId, fullId: String(itemId) };
  }
  if (cleanId.startsWith("krmzi_series_")) {
    return { provider: "krmzi", baseId: cleanId, fullId: String(itemId) };
  }
  if (cleanId.startsWith("kanald_")) {
    return { provider: "kanald", baseId: cleanId, fullId: String(itemId) };
  }
  const match = cleanId.match(/^src(\d+)_(movie|series)_(.+)$/);
  if (!match) return null;
  return {
    demo: false,
    srcIdx: parseInt(match[1], 10),
    type: match[2],
    slug: match[3],
    baseId: cleanId,
    fullId: String(itemId),
  };
}

async function resolveDetailUrl(parsedId) {
  if (idToUrl.has(parsedId.baseId)) {
    return idToUrl.get(parsedId.baseId);
  }
  const sources = loadSources();
  const src = sources[parsedId.srcIdx];
  if (!src) return null;

  // Cold-start recovery: re-scan listing page and match id
  const cards = await fetchListingCards(src, parsedId.srcIdx, parsedId.type);
  const found = cards.find((c) => c.id === parsedId.baseId);
  if (found) return found.url;

  // Secondary fallback: try searching by slug words
  const query = parsedId.slug.replace(/-/g, " ").trim();
  if (query.length >= 2) {
    const searchCards = await fetchListingCards(src, parsedId.srcIdx, parsedId.type, {
      search: query,
    });
    const searchFound = searchCards.find((c) => c.id === parsedId.baseId);
    if (searchFound) return searchFound.url;
  }

  return null;
}

async function handleCatalog(type, id, extra = {}) {
  try {
    const parsed = parseCatalogId(id);
    if (!parsed) return { metas: [] };

    if (parsed.demo) {
      const q = (extra.search || "").toLowerCase().trim();
      const items = (DEMO_ITEMS[parsed.type] || [])
        .filter((item) => !q || item.name.toLowerCase().includes(q))
        .map(({ id: mid, type: mtype, name, poster }) => ({
          id: mid,
          type: mtype,
          name,
          poster,
        }));
      return { metas: items };
    }

    if (parsed.provider === "kanald") {
      const meta = kanald.getMeta(parsed.baseId);
      return { meta };
    }
    if (parsed.provider === "eishq") {
      const eishqSrc = loadSources().find((s) => s && s.type === "eishq");
      if (!eishqSrc) return { metas: [] };
      return await handleEishqCatalog(eishqSrc, extra);
    }
    if (parsed.provider === "krmzi") {
      const krmziSrc = loadSources().find((s) => s && s.type === "krmzi");
      if (!krmziSrc) return { metas: [] };
      return await handleKrmziCatalog(krmziSrc, extra);
    }
    if (parsed.provider === "tunflix-arabic") {
      const allSources = loadSources();
      const tunflixIdx = allSources.findIndex((s) => s && s.type === "tunflix");
      if (tunflixIdx < 0) return { metas: [] };
      return await handleTunflixCatalog(allSources[tunflixIdx], tunflixIdx, parsed.type, extra, "arabic");
    }

    const sources = loadSources();
    const src = sources[parsed.srcIdx];
    if (!src) return { metas: [] };

    if (src.type === "tunflix") {
      return await handleTunflixCatalog(src, parsed.srcIdx, parsed.type, extra);
    }

    const cards = await fetchListingCards(src, parsed.srcIdx, parsed.type, {
      search: extra.search || "",
      skip: parseInt(extra.skip || "0", 10) || 0,
    });

    return {
      metas: cards.slice(0, 60).map(({ id: cid, type: ctype, name, poster }) => ({
        id: cid,
        type: ctype,
        name,
        poster,
      })),
    };
  } catch {
    return { metas: [] };
  }
}

async function handleMeta(type, id) {
  try {
    const parsed = parseItemId(id);
    if (!parsed) return { meta: null };

    if (parsed.demo) {
      const pool = [...DEMO_ITEMS.movie, ...DEMO_ITEMS.series];
      const item = pool.find((i) => i.id === parsed.baseId);
      if (!item) return { meta: null };
      const meta = {
        id: item.id,
        type: item.type,
        name: item.name,
        poster: item.poster,
        description: item.description,
        releaseInfo: item.releaseInfo,
      };
      if (item.videos) {
        meta.videos = item.videos.map(({ id: vid, title, season, episode }) => ({
          id: vid,
          title,
          season,
          episode,
        }));
      }
      return { meta };
    }

    if (parsed.provider === "kanald") {
      const meta = kanald.getMeta(parsed.baseId);
      return { meta };
    }
    if (parsed.provider === "eishq") {
      const eishqSrc = loadSources().find((s) => s && s.type === "eishq");
      if (!eishqSrc) return { meta: null };
      return await handleEishqMeta(eishqSrc, parsed.baseId);
    }
    if (parsed.provider === "krmzi") {
      const krmziSrc = loadSources().find((s) => s && s.type === "krmzi");
      if (!krmziSrc) return { meta: null };
      return await handleKrmziMeta(krmziSrc, parsed.baseId);
    }

    const sources = loadSources();
    const src = sources[parsed.srcIdx];
    if (src && src.type === "tunflix") {
      return await handleTunflixMeta(src, parsed.srcIdx, parsed.fullId);
    }

    const detailUrl = await resolveDetailUrl(parsed);
    if (!detailUrl) return { meta: null };

    const html = await fetchText(detailUrl);
    const fallback = idToCard.get(parsed.baseId) || {};
    const meta = extractMetaDetails(html, detailUrl, parsed.type, parsed.baseId, fallback);

    if (meta.videos) {
      for (const v of meta.videos) {
        if (v.url) episodeToUrl.set(v.id, v.url);
      }
      meta.videos = meta.videos.map(({ id: vid, title, season, episode }) => ({
        id: vid,
        title,
        season,
        episode,
      }));
    }

    return { meta };
  } catch {
    return { meta: null };
  }
}

async function handleStream(type, id) {
  try {
    const parsed = parseItemId(id);
    if (!parsed) return { streams: [] };

    if (parsed.demo) {
      const movie = DEMO_ITEMS.movie.find((m) => m.id === parsed.baseId);
      if (movie) {
        return {
          streams: [
            {
              name: "Demo",
              title: `Demo — ${movie.name} (MP4)`,
              url: movie.streamUrl,
            },
          ],
        };
      }
      for (const s of DEMO_ITEMS.series) {
        if (s.id === parsed.baseId) {
          const ep = s.videos.find((v) => v.id === parsed.fullId) || s.videos[0];
          return {
            streams: [
              {
                name: "Demo",
                title: `Demo — ${ep.title} (MP4)`,
                url: ep.streamUrl,
              },
            ],
          };
        }
      }
      return { streams: [] };
    }

    // Eishq/Krmzi playback is postponed by approved decision: never return streams.
    if (parsed.provider === "eishq" || parsed.provider === "krmzi") {
      return { streams: [] };
    }

    if (parsed.provider === "kanald") {
      const streams = kanald.getStreams(parsed.fullId);
      return { streams };
    }

    const sources = loadSources();
    const src = sources[parsed.srcIdx];
    if (src && src.type === "tunflix") {
      return await handleTunflixStream(src, parsed.srcIdx, parsed.fullId);
    }
    const srcName = src?.name || `Site ${parsed.srcIdx + 1}`;

    let watchUrl = episodeToUrl.get(parsed.fullId);
    if (!watchUrl) {
      const detailUrl = await resolveDetailUrl(parsed);
      if (!detailUrl) return { streams: [] };
      watchUrl = detailUrl;

      // If series episode requested on cold start, re-parse detail page to locate episode URL
      if (parsed.type === "series" && parsed.fullId.includes(":")) {
        try {
          const detailHtml = await fetchText(detailUrl);
          const meta = extractMetaDetails(detailHtml, detailUrl, "series", parsed.baseId);
          if (meta.videos) {
            for (const v of meta.videos) {
              if (v.url) episodeToUrl.set(v.id, v.url);
            }
            watchUrl = episodeToUrl.get(parsed.fullId) || detailUrl;
          }
        } catch {
          // keep detailUrl
        }
      }
    }

    const pageHtml = await fetchText(watchUrl);
    const directStreams = extractStreamsFromHtml(pageHtml, watchUrl);
    if (directStreams.length > 0) {
      return {
        streams: directStreams.map((s) => ({
          name: srcName,
          title: `${srcName} — ${s.label}`,
          url: s.url,
        })),
      };
    }

    // Check embedded player iframes for direct media URLs
    const iframeUrls = extractIframeUrls(pageHtml, watchUrl).slice(0, 4);
    const iframeStreams = [];
    for (const iframeUrl of iframeUrls) {
      try {
        const iframeHtml = await fetchText(iframeUrl, {
          headers: { Referer: watchUrl },
          timeoutMs: 10000,
        });
        const found = extractStreamsFromHtml(iframeHtml, iframeUrl);
        for (const s of found) {
          iframeStreams.push({
            name: srcName,
            title: `${srcName} — ${s.label}`,
            url: s.url,
          });
        }
      } catch {
        // Ignore single iframe failure
      }
    }

    if (iframeStreams.length > 0) {
      const seen = new Set();
      return {
        streams: iframeStreams.filter((s) => {
          if (seen.has(s.url)) return false;
          seen.add(s.url);
          return true;
        }),
      };
    }

    if (iframeUrls.length > 0) {
      return {
        streams: iframeUrls.map((u, idx) => ({
          name: srcName,
          title: `${srcName} — External Player ${idx + 1}`,
          externalUrl: u,
        })),
      };
    }

    return { streams: [] };
  } catch {
    return { streams: [] };
  }
}

module.exports = {
  loadSources,
  getManifest,
  handleCatalog,
  handleMeta,
  handleStream,
};
