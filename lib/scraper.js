const { parse } = require("node-html-parser");

const DEFAULT_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
};

const CACHE_TTL_MS = 5 * 60 * 1000;
const htmlCache = new Map();

function decodeHtmlEntities(str) {
  if (!str) return "";
  return String(str)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveUrl(href, baseUrl) {
  if (!href) return null;
  const cleaned = decodeHtmlEntities(href).trim();
  if (
    !cleaned ||
    cleaned.startsWith("javascript:") ||
    cleaned.startsWith("mailto:") ||
    cleaned.startsWith("tel:") ||
    cleaned.startsWith("data:") ||
    cleaned === "#"
  ) {
    return null;
  }
  try {
    return new URL(cleaned, baseUrl).toString();
  } catch {
    return null;
  }
}

function slugifyUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const segments = u.pathname.split("/").filter(Boolean);
    const last = segments.length > 0 ? segments[segments.length - 1] : u.hostname;
    const decoded = decodeURIComponent(last);
    const cleaned = decoded
      .replace(/\.[a-z0-9]{2,5}$/i, "")
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 80);
    return cleaned || "item";
  } catch {
    return "item";
  }
}

function hashShort(str) {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash).toString(36).slice(0, 6);
}

async function fetchText(url, options = {}) {
  const cached = htmlCache.get(url);
  if (!options.noCache && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.text;
  }

  const headers = { ...DEFAULT_HEADERS, ...(options.headers || {}) };
  const res = await fetch(url, {
    method: "GET",
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(options.timeoutMs || 15000),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }

  const text = await res.text();
  if (!options.noCache) {
    htmlCache.set(url, { ts: Date.now(), text });
    if (htmlCache.size > 200) {
      const oldestKey = htmlCache.keys().next().value;
      if (oldestKey) htmlCache.delete(oldestKey);
    }
  }
  return text;
}

function getImageFromNode(node, baseUrl) {
  if (!node) return null;
  const img = node.tagName === "IMG" ? node : node.querySelector("img");
  if (!img) return null;
  const raw =
    img.getAttribute("data-src") ||
    img.getAttribute("data-lazy-src") ||
    img.getAttribute("data-original") ||
    img.getAttribute("src") ||
    "";
  return resolveUrl(raw, baseUrl);
}

function getBackgroundImageFromNode(node, baseUrl) {
  if (!node) return null;
  const styleNode = node.getAttribute?.("style")?.includes("url(")
    ? node
    : node.querySelector?.("[style*='url(']");
  if (!styleNode) return null;
  const style = styleNode.getAttribute("style") || "";
  const match = style.match(/url\(['"]?([^'")]+)['"]?\)/i);
  return match ? resolveUrl(match[1], baseUrl) : null;
}

function extractTitleFromAnchor(anchor, parentCards) {
  const img = anchor.querySelector("img");
  const imgAlt = decodeHtmlEntities(img?.getAttribute("alt") || "");
  if (imgAlt.length >= 2) return imgAlt;

  const innerHeading = anchor.querySelector("h1, h2, h3, h4, .title, .name, .post-title");
  const innerHeadingText = decodeHtmlEntities(innerHeading?.text || "");
  if (innerHeadingText.length >= 2) return innerHeadingText;

  const attrTitle = decodeHtmlEntities(anchor.getAttribute("title") || "");
  if (attrTitle.length >= 2) return attrTitle;

  const anchorText = decodeHtmlEntities(anchor.text || "");
  if (anchorText.length >= 2 && anchorText.length <= 140) return anchorText;

  for (const card of parentCards) {
    const h = card.querySelector("h1, h2, h3, h4, .title, .name, .post-title");
    const hText = decodeHtmlEntities(h?.text || "");
    if (hText.length >= 2) return hText;
    const cardImg = card.querySelector("img");
    const cardAlt = decodeHtmlEntities(cardImg?.getAttribute("alt") || "");
    if (cardAlt.length >= 2) return cardAlt;
  }

  return "";
}

function isNavOrSkipLink(href, baseUrl) {
  try {
    const u = new URL(href);
    const b = new URL(baseUrl);
    if (u.pathname === "/" && !u.search) return true;
    const p = u.pathname.toLowerCase();
    const skipPatterns = [
      "/tag/",
      "/tags/",
      "/category/",
      "/genre/",
      "/login",
      "/register",
      "/signup",
      "/account",
      "/contact",
      "/about",
      "/privacy",
      "/terms",
      "/dmca",
      "/wp-login",
      "/wp-admin",
      "/feed",
    ];
    if (skipPatterns.some((s) => p.includes(s))) return true;
    if (/\/page\/\d+\/?$/.test(p)) return true;
    if (u.origin !== b.origin && (p.includes("facebook") || p.includes("twitter") || p.includes("t.me") || p.includes("instagram") || p.includes("youtube"))) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

function getParentChain(node, maxDepth = 3) {
  const chain = [];
  let cur = node.parentNode;
  for (let i = 0; i < maxDepth && cur; i++) {
    if (cur.nodeType === 1) {
      chain.push(cur);
    }
    cur = cur.parentNode;
  }
  return chain;
}

function buildCardsFromNodes(nodes, baseUrl, type, srcIdx, seen) {
  const cards = [];
  for (const node of nodes) {
    if (cards.length >= 60) break;

    const anchor = node.tagName === "A" ? node : node.querySelector("a[href]");
    if (!anchor) continue;

    const absUrl = resolveUrl(anchor.getAttribute("href"), baseUrl);
    if (!absUrl || seen.has(absUrl)) continue;

    const parentCards = node.tagName === "A" ? getParentChain(anchor, 3) : [node, ...getParentChain(node, 2)];
    const hasImage =
      Boolean(getImageFromNode(anchor, baseUrl)) ||
      Boolean(getBackgroundImageFromNode(anchor, baseUrl)) ||
      parentCards.some((c) => Boolean(getImageFromNode(c, baseUrl)) || Boolean(getBackgroundImageFromNode(c, baseUrl)));
    const hasHeading =
      Boolean(anchor.querySelector("h1, h2, h3, h4, .title")) ||
      parentCards.some((c) => Boolean(c.querySelector("h1, h2, h3, h4, .title")));

    if (isNavOrSkipLink(absUrl, baseUrl) && !hasImage && !hasHeading) continue;
    if (!hasImage && !hasHeading) continue;

    const title = extractTitleFromAnchor(anchor, parentCards).slice(0, 120).trim();
    if (title.length < 2) continue;

    let poster =
      getImageFromNode(anchor, baseUrl) ||
      getBackgroundImageFromNode(anchor, baseUrl);
    if (!poster) {
      for (const c of parentCards) {
        poster = getImageFromNode(c, baseUrl) || getBackgroundImageFromNode(c, baseUrl);
        if (poster) break;
      }
    }

    seen.add(absUrl);
    const slug = slugifyUrl(absUrl);
    const id = `src${srcIdx}_${type}_${slug}`;
    cards.push({
      id,
      type,
      name: title,
      poster: poster || undefined,
      url: absUrl,
    });
  }
  return cards;
}

function extractCards(html, baseUrl, type, srcIdx, selector) {
  const root = parse(html || "");
  const seen = new Set();

  if (selector) {
    try {
      const selectedNodes = root.querySelectorAll(selector);
      if (selectedNodes.length > 0) {
        const specificCards = buildCardsFromNodes(selectedNodes, baseUrl, type, srcIdx, seen);
        if (specificCards.length > 0) return specificCards;
      }
    } catch {
      // Invalid selector; fall back to generic extraction
    }
  }

  const anchors = root.querySelectorAll("a[href]");
  return buildCardsFromNodes(anchors, baseUrl, type, srcIdx, seen);
}

function extractMetaDetails(html, pageUrl, type, metaId, fallback = {}) {
  const root = parse(html || "");

  const ogTitle = decodeHtmlEntities(
    root.querySelector('meta[property="og:title"]')?.getAttribute("content") || ""
  );
  const h1Title = decodeHtmlEntities(root.querySelector("h1")?.text || "");
  const name = h1Title || ogTitle || fallback.name || "Untitled";

  const ogImage = resolveUrl(
    root.querySelector('meta[property="og:image"]')?.getAttribute("content") || "",
    pageUrl
  );
  const articleImg = getImageFromNode(root.querySelector("article, .poster, .single, main"), pageUrl);
  const poster = ogImage || articleImg || fallback.poster || undefined;

  const ogDesc = decodeHtmlEntities(
    root.querySelector('meta[property="og:description"]')?.getAttribute("content") ||
      root.querySelector('meta[name="description"]')?.getAttribute("content") ||
      ""
  );
  const firstP = decodeHtmlEntities(
    root.querySelector("article p, .description p, .story p, .synopsis p, main p")?.text || ""
  );
  const description = (ogDesc || firstP || "").slice(0, 600) || undefined;

  const yearMatch = (name + " " + (description || "")).match(/\b(19\d{2}|20\d{2})\b/);
  const releaseInfo = yearMatch ? yearMatch[1] : undefined;

  const meta = {
    id: metaId,
    type,
    name,
    poster,
    description,
    releaseInfo,
  };

  if (type === "series") {
    const episodes = extractEpisodes(root, pageUrl, metaId);
    meta.videos = episodes;
  }

  return meta;
}

function extractEpisodes(root, pageUrl, metaId) {
  const epMap = new Map();
  const anchors = root.querySelectorAll("a[href]");

  for (const a of anchors) {
    const href = resolveUrl(a.getAttribute("href"), pageUrl);
    if (!href) continue;
    const text = decodeHtmlEntities(a.text || a.getAttribute("title") || "");
    const combined = `${text} ${href}`;

    const match =
      combined.match(/الحلقة\s*[-:]?\s*(\d+)/) ||
      combined.match(/episode[-_\s/]*(\d+)/i) ||
      combined.match(/[\b/_-]ep[-_\s/]*(\d+)(?:\b|\/|$)/i) ||
      text.match(/^(\d{1,3})$/);

    if (!match) continue;
    const epNum = parseInt(match[1], 10);
    if (!Number.isFinite(epNum) || epNum <= 0 || epNum > 999) continue;

    if (!epMap.has(epNum)) {
      epMap.set(epNum, {
        id: `${metaId}:1:${epNum}`,
        title: text && text.length <= 60 ? text : `Episode ${epNum}`,
        season: 1,
        episode: epNum,
        url: href,
      });
    }
  }

  if (epMap.size === 0) {
    return [
      {
        id: `${metaId}:1:1`,
        title: "Episode 1",
        season: 1,
        episode: 1,
        url: pageUrl,
      },
    ];
  }

  return Array.from(epMap.values()).sort((a, b) => a.episode - b.episode);
}

function normalizeMediaUrl(rawUrl, baseUrl) {
  if (!rawUrl) return null;
  let cleaned = decodeHtmlEntities(rawUrl)
    .replace(/\\\//g, "/")
    .replace(/\\u0026/g, "&")
    .trim();
  const abs = resolveUrl(cleaned, baseUrl);
  if (!abs) return null;
  if (!/\.(mp4|m3u8|mkv|webm)(\?|#|$)/i.test(abs)) return null;
  return abs;
}

function extractStreamsFromHtml(html, baseUrl) {
  if (!html) return [];
  const seen = new Set();
  const streams = [];

  const addUrl = (raw) => {
    const abs = normalizeMediaUrl(raw, baseUrl);
    if (!abs || seen.has(abs)) return;
    seen.add(abs);
    const isHls = /\.m3u8(\?|#|$)/i.test(abs);
    streams.push({
      url: abs,
      label: isHls ? "HLS Stream" : "Watch",
    });
  };

  // 1) Raw regex scan for direct media URLs in HTML
  const normalizedHtml = html.replace(/\\\//g, "/").replace(/&amp;/g, "&");
  const urlRegex = /https?:\/\/[^\s"'<>\\)]+?\.(?:mp4|m3u8|mkv|webm)(?:\?[^\s"'<>\\)]*)?/gi;
  let m;
  while ((m = urlRegex.exec(normalizedHtml)) !== null) {
    addUrl(m[0]);
  }

  // 2) DOM elements: <source src>, <video src>, <a href>
  try {
    const root = parse(html);
    for (const el of root.querySelectorAll("source[src], video[src], a[href]")) {
      addUrl(el.getAttribute("src") || el.getAttribute("href"));
    }
  } catch {
    // ignore DOM parse issues
  }

  // 3) Common JS player assignments
  const jsRegex =
    /(?:file|source|src|url|hls)\s*[:=]\s*["']([^"']+\.(?:mp4|m3u8|mkv|webm)(?:\?[^"']*)?)["']/gi;
  while ((m = jsRegex.exec(normalizedHtml)) !== null) {
    addUrl(m[1]);
  }

  return streams;
}

function extractIframeUrls(html, baseUrl) {
  if (!html) return [];
  const root = parse(html);
  const seen = new Set();
  const urls = [];

  for (const iframe of root.querySelectorAll("iframe")) {
    const raw =
      iframe.getAttribute("src") ||
      iframe.getAttribute("data-src") ||
      iframe.getAttribute("data-lazy-src") ||
      "";
    const abs = resolveUrl(raw, baseUrl);
    if (!abs || seen.has(abs)) continue;
    const lower = abs.toLowerCase();
    if (
      lower.includes("google") ||
      lower.includes("facebook") ||
      lower.includes("doubleclick") ||
      lower.includes("ads") ||
      lower.includes("recaptcha")
    ) {
      continue;
    }
    seen.add(abs);
    urls.push(abs);
  }

  return urls;
}

module.exports = {
  fetchText,
  resolveUrl,
  slugifyUrl,
  hashShort,
  extractCards,
  extractMetaDetails,
  extractStreamsFromHtml,
  extractIframeUrls,
  decodeHtmlEntities,
};
