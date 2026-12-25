const fs = require("fs");
const path = require("path");
const express = require("express");
const {
  loadSources,
  getManifest,
  handleCatalog,
  handleMeta,
  handleStream,
} = require("../lib/addon");

const app = express();
const LANDING_FILE = path.join(__dirname, "..", "public", "index.html");

// CORS headers required by Stremio clients
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  next();
});

function parseExtraString(extraStr) {
  const result = {};
  if (!extraStr) return result;
  const cleaned = extraStr.replace(/\.json$/i, "");
  const params = new URLSearchParams(cleaned);
  for (const [k, v] of params.entries()) {
    result[k] = v;
  }
  return result;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

app.get("/", (req, res) => {
  const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost:7000";
  const proto = req.headers["x-forwarded-proto"] || (String(host).includes("localhost") ? "http" : "https");
  const manifestUrl = `${proto}://${host}/manifest.json`;
  const stremioUrl = `stremio://${host}/manifest.json`;
  const sources = loadSources();
  const isDemo = sources.length === 0;

  const sourcesHtml = isDemo
    ? '<li class="demo">وضع تجريبي (Demo Mode) — مازال ما تضاف حتى موقع</li>'
    : sources
        .map((s, i) => `<li>🎬📺 ${escapeHtml(s.name || `Site ${i + 1}`)}</li>`)
        .join("\n");

  try {
    const template = fs.readFileSync(LANDING_FILE, "utf8");
    const html = template
      .replace(/\{\{MANIFEST_URL\}\}/g, escapeHtml(manifestUrl))
      .replace(/\{\{STREMIO_URL\}\}/g, escapeHtml(stremioUrl))
      .replace(/\{\{SOURCES_LIST\}\}/g, sourcesHtml)
      .replace(/\{\{STATUS_TEXT\}\}/g, isDemo ? "وضع تجريبي (Demo)" : `${sources.length} مواقع شغالة`);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.send(html);
  } catch {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.send(
      `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>Arabic Stremio Addon</title></head><body><h1>Arabic Movies & Series Addon</h1><p><a href="${escapeHtml(stremioUrl)}">Install in Stremio</a></p><p>${escapeHtml(manifestUrl)}</p></body></html>`
    );
  }
});

app.get("/health", (req, res) => {
  const sources = loadSources();
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.json({
    ok: true,
    sources: sources.length,
    demo: sources.length === 0,
  });
});

app.get("/manifest.json", (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300");
  return res.json(getManifest());
});

app.get("/catalog/:type/:id/:extra.json", async (req, res) => {
  const extra = {
    ...parseExtraString(req.params.extra),
    ...req.query,
  };
  const data = await handleCatalog(req.params.type, req.params.id, extra);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300");
  return res.json(data);
});

app.get("/catalog/:type/:id.json", async (req, res) => {
  const data = await handleCatalog(req.params.type, req.params.id, req.query || {});
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300");
  return res.json(data);
});

app.get("/meta/:type/:id.json", async (req, res) => {
  const data = await handleMeta(req.params.type, req.params.id);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300");
  return res.json(data);
});

app.get("/stream/:type/:id.json", async (req, res) => {
  const data = await handleStream(req.params.type, req.params.id);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=60");
  return res.json(data);
});

app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

if (require.main === module) {
  const port = process.env.PORT || 7000;
  app.listen(port, "0.0.0.0", () => {
    console.log(`Stremio addon running at http://127.0.0.1:${port}/manifest.json`);
  });
}

module.exports = app;
