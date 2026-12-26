const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

const krmzi = require("../lib/krmzi");
const tunflix = require("../lib/tunflix");
const addon = require("../lib/addon");

describe("krmzi season/episode extraction", () => {
  it("multi-season slug pattern", () => {
    assert.deepEqual(
      krmzi.extractSeasonEpisode("مسلسل-الحفرة-4-الحلقة-39", ""),
      { season: 4, episode: 39 }
    );
  });

  it("single-season slug pattern defaults season 1", () => {
    assert.deepEqual(
      krmzi.extractSeasonEpisode("مسلسل-ايام-مشمسة-الحلقة-2", ""),
      { season: 1, episode: 2 }
    );
  });

  it("title fallback parsing", () => {
    assert.deepEqual(
      krmzi.extractSeasonEpisode("some-slug", "مسلسل الحفرة 3 – الحلقة 26 - قرمزي"),
      { season: 3, episode: 26 }
    );
    assert.deepEqual(
      krmzi.extractSeasonEpisode("some-slug", "الحلقة 7"),
      { season: 1, episode: 7 }
    );
  });

  it("returns null when no episode number is present", () => {
    assert.equal(krmzi.extractSeasonEpisode("series-page", "مسلسل بدون رقم"), null);
  });

  it("cleanKrmziTitle strips the site suffix only", () => {
    assert.equal(krmzi.cleanKrmziTitle("مسلسل الحفرة - قرمزي"), "مسلسل الحفرة");
    assert.equal(krmzi.cleanKrmziTitle("مسلسل الحفرة"), "مسلسل الحفرة");
  });
});

describe("krmzi listing parsing and index", () => {
  const LISTING_HTML = `
    <article class="postEp"><div class="block-post">
      <a href="https://krmzi.org/series/%D9%85%D8%B3%D9%84%D8%B3%D9%84-%D8%A7%D9%84%D8%AD%D9%81%D8%B1%D8%A9/" title="مسلسل الحفرة - قرمزي">
        <div class="poster"><div class="imgSer" style="background-image:url(https://krmzi.org/wp-content/uploads/poster1.jpg);"></div></div>
        <div class="title">مسلسل الحفرة</div>
      </a></div></article>
    <article class="postEp"><div class="block-post">
      <a href="https://krmzi.org/series/%D9%85%D8%B3%D9%84%D8%B3%D9%84-%D8%A7%D9%84%D9%82%D8%B6%D8%A7%D8%A1/" title="مسلسل القضاء - قرمزي">
        <div class="poster"><div class="imgSer" style="background-image:url(https://krmzi.org/wp-content/uploads/poster2.jpg);"></div></div>
        <div class="title">مسلسل القضاء</div>
      </a></div></article>`;

  it("parseKrmziListingCards extracts slug/title/poster and dedupes", () => {
    const cards = krmzi.parseKrmziListingCards(LISTING_HTML + LISTING_HTML);
    assert.equal(cards.length, 2);
    assert.equal(cards[0].slug, "مسلسل-الحفرة");
    assert.equal(cards[0].title, "مسلسل الحفرة");
    assert.equal(cards[0].poster, "https://krmzi.org/wp-content/uploads/poster1.jpg");
  });

  it("buildKrmziIndex + paginateKrmziMetas: ids, search, skip, outward keys", () => {
    const cards = krmzi.parseKrmziListingCards(LISTING_HTML);
    const index = krmzi.buildKrmziIndex(cards);
    assert.equal(index.length, 2);
    assert.equal(index[0].id, "krmzi_series_مسلسل-الحفرة");
    const found = krmzi.paginateKrmziMetas(index, { search: "قضاء" });
    assert.equal(found.length, 1);
    assert.deepEqual(Object.keys(found[0]).sort(), ["id", "name", "poster", "type"]);
    assert.equal(krmzi.paginateKrmziMetas(index, { skip: "1" }).length, 1);
  });
});

describe("krmzi series page parsing", () => {
  const PAGE_HTML = `
    <html><head><meta property="og:image" content="https://krmzi.org/wp-content/uploads/cover.jpg"></head>
    <body>
    <div class="info"><h1><a href="https://krmzi.org/series/x/">مسلسل الحفرة</a></h1>
    <div class="story">وصف المسلسل التجريبي</div>
    <div class="tax"><span>الممثلين : </span>
      <a href="https://krmzi.org/actor/aras">Aras Bulut</a>
      <a href="https://krmzi.org/actor/dilan">Dilan Cicek</a>
    </div></div>
    <a href="https://krmzi.org/episode/%D9%85%D8%B3%D9%84%D8%B3%D9%84-%D8%A7%D9%84%D8%AD%D9%81%D8%B1%D8%A9-4-%D8%A7%D9%84%D8%AD%D9%84%D9%82%D8%A9-39/" title="مسلسل الحفرة 4 – الحلقة 39 - قرمزي">الحلقة 39</a>
    <a href="https://krmzi.org/episode/%D9%85%D8%B3%D9%84%D8%B3%D9%84-%D8%A7%D9%84%D8%AD%D9%81%D8%B1%D8%A9-%D8%A7%D9%84%D8%AD%D9%84%D9%82%D8%A9-33/" title="مسلسل الحفرة – الحلقة 33 - قرمزي">الحلقة 33</a>
    </body></html>`;

  it("extracts base metadata and multi-season episodes without url leakage shape", () => {
    const parsed = krmzi.parseKrmziSeriesPage(PAGE_HTML);
    assert.ok(parsed);
    assert.equal(parsed.base.name, "مسلسل الحفرة");
    assert.equal(parsed.base.poster, "https://krmzi.org/wp-content/uploads/cover.jpg");
    assert.equal(parsed.base.description, "وصف المسلسل التجريبي");
    assert.deepEqual(parsed.base.cast, ["Aras Bulut", "Dilan Cicek"]);
    assert.deepEqual(
      parsed.episodes.map((e) => [e.season, e.episode]),
      [[1, 33], [4, 39]]
    );
  });

  it("returns null for a page without an h1 title", () => {
    assert.equal(krmzi.parseKrmziSeriesPage("<html><body></body></html>"), null);
  });
});

describe("tunflix arabic-original filtering", () => {
  const entry = (cats, country, postId) => ({
    id: { $t: postId ? `tag:blogger.com,1999:blog-1.post-${postId}` : "" },
    category: cats.map((term) => ({ term })),
    content: { $t: country ? `<div data-country="${country}"></div>` : "" },
  });
  const exceptions = new Set(["5550001112223334445"]);

  it("other-Arab (Egyptian) content passes as Arabic-original", () => {
    assert.equal(tunflix.isArabicOriginalEntry(entry(["مصري", "دراما"], "", "111"), exceptions), true);
    assert.equal(tunflix.isArabicOriginalEntry(entry(["دراما"], "eg", "111"), exceptions), true);
  });

  it("Tunisian evidence never enters Arabic-original", () => {
    assert.equal(tunflix.isArabicOriginalEntry(entry(["تونسي", "دراما"], "", "111"), exceptions), false);
    assert.equal(tunflix.isArabicOriginalEntry(entry(["دراما"], "tn", "111"), exceptions), false);
  });

  it("verified Tunisian exceptions are excluded from Arabic-original", () => {
    assert.equal(
      tunflix.isArabicOriginalEntry(entry(["رمضان 2026"], "", "5550001112223334445"), exceptions),
      false
    );
    // Same Ramadan shape without exception membership passes the pan-Arab base rule.
    assert.equal(
      tunflix.isArabicOriginalEntry(entry(["رمضان 2026"], "", "9998887776665554443"), exceptions),
      true
    );
  });

  it("foreign content fails Arabic-original", () => {
    assert.equal(tunflix.isArabicOriginalEntry(entry(["Turki", "دراما"], "", "111"), exceptions), false);
    assert.equal(tunflix.isArabicOriginalEntry(entry(["دراما"], "es", "111"), exceptions), false);
  });
});

describe("addon manifest with all providers", () => {
  const savedEnv = process.env.SOURCES_JSON;

  it("manifest name, catalogs, and prefixes are the approved set", () => {
    delete process.env.SOURCES_JSON;
    try {
      const manifest = addon.getManifest();
      assert.equal(manifest.name, "Stremio Arabic Addon | Bechir");
      const byId = Object.fromEntries(manifest.catalogs.map((c) => [c.id, c]));
      assert.equal(byId["src0_movies"].name, "أفلام تونسية");
      assert.equal(byId["src0_series"].name, "مسلسلات تونسية");
      assert.equal(byId["arabic_movies"].name, "أفلام عربية");
      assert.equal(byId["arabic_series"].name, "مسلسلات عربية");
      assert.equal(byId["eishq_series_dubbed"].name, "مسلسلات تركية مدبلجة بالعربية");
      assert.equal(byId["krmzi_series_subtitled"].name, "مسلسلات تركية مترجمة بالعربية");
      assert.equal(byId["krmzi_series_subtitled"].type, "series");
      assert.deepEqual(manifest.idPrefixes, ["src", "demo_", "eishq_", "krmzi_"]);
      assert.ok(!manifest.catalogs.some((c) => /^src[12]_/.test(c.id)));
    } finally {
      if (savedEnv === undefined) delete process.env.SOURCES_JSON;
      else process.env.SOURCES_JSON = savedEnv;
    }
  });

  it("krmzi and eishq streams are always empty", async () => {
    delete process.env.SOURCES_JSON;
    try {
      assert.deepEqual(await addon.handleStream("series", "krmzi_series_مسلسل-الحفرة:4:39"), { streams: [] });
      assert.deepEqual(await addon.handleStream("series", "eishq_series_susuz-yaz:1:1"), { streams: [] });
    } finally {
      if (savedEnv === undefined) delete process.env.SOURCES_JSON;
      else process.env.SOURCES_JSON = savedEnv;
    }
  });
});
