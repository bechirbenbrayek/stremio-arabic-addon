const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const fs = require("fs");
const os = require("os");
const path = require("path");

const eishq = require("../lib/eishq");
const addon = require("../lib/addon");

const ALLOWLIST_PATH = path.join(__dirname, "..", "config", "eishq-dubbed-allowlist.json");

function tempAllowlistFile(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eishq-allowlist-"));
  const file = path.join(dir, "allowlist.json");
  fs.writeFileSync(file, content, "utf8");
  return file;
}

function validEntry(slug, overrides = {}) {
  return {
    slug,
    title: `Title ${slug}`,
    canonicalUrl: `https://z.eishq.net/video/series/${slug}/`,
    franchise: slug,
    season: 1,
    seasonSource: "slug",
    country: "تركيا",
    ...overrides,
  };
}

describe("allowlist loading and validation", () => {
  it("loads the approved 103 entries / 85 franchises", () => {
    const allowlist = eishq.loadEishqAllowlist(ALLOWLIST_PATH);
    assert.equal(allowlist.entries.length, 103);
    assert.equal(allowlist.bySlug.size, 103);
    assert.equal(allowlist.byFranchise.size, 85);
  });

  it("franchise size distribution reconciles exactly (72/9/3/1)", () => {
    const allowlist = eishq.loadEishqAllowlist(ALLOWLIST_PATH);
    const dist = {};
    for (const members of allowlist.byFranchise.values()) {
      dist[members.length] = (dist[members.length] || 0) + 1;
    }
    assert.deepEqual(dist, { 1: 72, 2: 9, 3: 3, 4: 1 });
  });

  it("dhat-akhraa remains season 2 with label provenance", () => {
    const allowlist = eishq.loadEishqAllowlist(ALLOWLIST_PATH);
    const dhat = allowlist.bySlug.get("dhat-akhraa-er-s01-ep-01");
    assert.equal(dhat.season, 2);
    assert.equal(dhat.seasonSource, "label");
    assert.equal(dhat.franchise, "dhat-akhraa");
  });

  it("special season provenance values are exact", () => {
    const allowlist = eishq.loadEishqAllowlist(ALLOWLIST_PATH);
    assert.equal(allowlist.bySlug.get("modablaj-susuz-yaz").seasonSource, "inferred-tab-pairing");
    assert.equal(allowlist.bySlug.get("modablaj-omur-usta").seasonSource, "inferred-tab-pairing");
    assert.equal(allowlist.bySlug.get("aljilani-er-de-01-ep-01").seasonSource, "assumed-single-season");
  });

  it("missing allowlist file fails closed (empty index)", () => {
    const missing = path.join(os.tmpdir(), "eishq-no-such-file-xyz.json");
    const allowlist = eishq.loadEishqAllowlist(missing);
    assert.equal(allowlist.entries.length, 0);
    assert.equal(allowlist.bySlug.size, 0);
    assert.equal(allowlist.byFranchise.size, 0);
  });

  it("malformed JSON fails closed (empty index)", () => {
    const file = tempAllowlistFile("{not valid json");
    const allowlist = eishq.loadEishqAllowlist(file);
    assert.equal(allowlist.entries.length, 0);
  });

  it("invalid entries are filtered and duplicate slugs keep first", () => {
    const file = tempAllowlistFile(JSON.stringify({
      series: [
        validEntry("good-one"),
        validEntry("good-one", { franchise: "duplicate-should-not-win" }),
        validEntry("bad-season", { season: 0 }),
        validEntry("bad-season-type", { season: "1" }),
        validEntry("bad-franchise", { franchise: "فرع" }),
        validEntry("bad-url", { canonicalUrl: "https://evil.example/x" }),
        validEntry("good-two", { season: 2 }),
      ],
    }));
    const allowlist = eishq.loadEishqAllowlist(file);
    assert.deepEqual(allowlist.entries.map((e) => e.slug), ["good-one", "good-two"]);
    assert.equal(allowlist.bySlug.get("good-one").franchise, "good-one");
  });

  it("franchise grouping: kardeslerim x4, yargi x3, son-yaz merged x2", () => {
    const allowlist = eishq.loadEishqAllowlist(ALLOWLIST_PATH);
    assert.deepEqual(
      allowlist.byFranchise.get("kardeslerim").map((e) => e.season).sort(),
      [1, 2, 3, 4]
    );
    assert.equal(allowlist.byFranchise.get("yargi").length, 3);
    assert.deepEqual(
      allowlist.byFranchise.get("son-yaz").map((e) => e.slug).sort(),
      ["alsayf-alakhir-ar-s02-ep-01", "erie-son-yaz-mudblj-s01"]
    );
  });
});

describe("season ordinal and tab classification", () => {
  it("ordinalFromLabel maps Arabic ordinal words", () => {
    assert.equal(eishq.ordinalFromLabel("الموسم الأول مدبلج"), 1);
    assert.equal(eishq.ordinalFromLabel("الموسم الاول مترجم"), 1);
    assert.equal(eishq.ordinalFromLabel("الموسم الثاني مدبلج"), 2);
    assert.equal(eishq.ordinalFromLabel("الموسم الثانى مدبلج"), 2);
    assert.equal(eishq.ordinalFromLabel("الموسم الثالث مدبلج"), 3);
    assert.equal(eishq.ordinalFromLabel("الموسم الرابع مترجم"), 4);
    assert.equal(eishq.ordinalFromLabel("الموسم الخامس مدبلج"), 5);
  });

  it("ordinalFromLabel returns null without an ordinal word", () => {
    assert.equal(eishq.ordinalFromLabel("الموسم مدبلج"), null);
    assert.equal(eishq.ordinalFromLabel("الموسم مسلسلات عربية"), null);
    assert.equal(eishq.ordinalFromLabel(""), null);
    assert.equal(eishq.ordinalFromLabel(null), null);
  });

  it("isDubbedTabLabel distinguishes dubbed from subtitled tabs", () => {
    assert.equal(eishq.isDubbedTabLabel("الموسم الثاني مدبلج"), true);
    assert.equal(eishq.isDubbedTabLabel("الموسم مدبلج"), true);
    assert.equal(eishq.isDubbedTabLabel("الموسم الأول مترجم"), false);
    assert.equal(eishq.isDubbedTabLabel("الموسم الثاني مترجم"), false);
  });

  it("extractEpisodeNumber handles site slug generations", () => {
    assert.equal(eishq.extractEpisodeNumber("x-ep-01"), 1);
    assert.equal(eishq.extractEpisodeNumber("kardeslerim-ar-s02-ep-130"), 130);
    assert.equal(eishq.extractEpisodeNumber("modablaj-susuz-yaz-e15"), 15);
    assert.equal(eishq.extractEpisodeNumber("fi-alsiri-ar-s01-eb-01"), 1);
    assert.equal(eishq.extractEpisodeNumber("https://z.eishq.net/video/x-ep-07/"), 7);
    assert.equal(eishq.extractEpisodeNumber("modablaj-susuz-yaz"), null);
    assert.equal(eishq.extractEpisodeNumber("name-malak-ar-s01"), null);
  });

  it("cleanDubbedTitle strips dubbed suffixes only", () => {
    assert.equal(eishq.cleanDubbedTitle("مسلسل الاخوة مدبلج"), "مسلسل الاخوة");
    assert.equal(eishq.cleanDubbedTitle("مسلسل اسمي فرح مدبلج للعربية HD"), "مسلسل اسمي فرح");
    assert.equal(eishq.cleanDubbedTitle("مسلسل الحفرة مدبلج HD"), "مسلسل الحفرة");
    assert.equal(eishq.cleanDubbedTitle("مسلسل عادي"), "مسلسل عادي");
  });

  it("formatEishqVideoId is stable and namespaced", () => {
    assert.equal(
      eishq.formatEishqVideoId("eishq_series_kardeslerim", 3, 12),
      "eishq_series_kardeslerim:3:12"
    );
  });
});

const SERIES_PAGE_FIXTURE = (categorySlug) => `
<html><head><meta property="og:image" content="https://z.eishq.net/wp-content/uploads/poster.jpg"></head>
<body>
<h1><a href="https://z.eishq.net/video/series/test-series/">مسلسل اختبار مدبلج</a></h1>
<div class="getMeta"><label>بطولة :</label>
<span><a href="https://z.eishq.net/actor/a1">ممثل واحد</a></span>
<span><a href="https://z.eishq.net/actor/a2">ممثلة اثنان</a></span></div>
<ul class="postlist">
<li><div class="getMeta"><label>النوع :</label><span><a href="https://z.eishq.net/genre/x">دراما</a></span><span><a href="https://z.eishq.net/genre/y">رومانسي</a></span></div></li>
<li><div class="getMeta"><label>سنة الانتاج :</label><span><a href="https://z.eishq.net/years/2026">2026</a></span></div></li>
<li><div class="getMeta"><label>بلد الانتاج :</label><span><a href="https://z.eishq.net/country/%D8%AA%D8%B1%D9%83%D9%8A%D8%A7">تركيا</a></span></div></li>
<li><div class="getMeta"><label>قسم المسلسل :</label><span><a href="https://z.eishq.net/category/${categorySlug}">قسم</a></span></div></li>
</ul>
<h3 class="story">وصف المسلسل التجريبي</h3>
<ul class="listSeasons">
<li class="active" data-season="111">الموسم الثاني مدبلج</li>
<li data-season="222">الموسم الثاني مترجم</li>
</ul>
<ul class="eplist">
<a class="epNum" href="https://z.eishq.net/video/test-ep-01/" title="الحلقة 1"><em>الحلقة</em><span>1</span></a>
<a class="epNum" href="https://z.eishq.net/video/test-ep-02/" title="الحلقة 2"><em>الحلقة</em><span>2</span></a>
</ul>
</body></html>`;

describe("series page parsing", () => {
  it("parses metadata and tabs from a dubbed-category page", () => {
    const parsed = eishq.parseSeriesPage(
      SERIES_PAGE_FIXTURE(encodeURIComponent("مسلسلات-تركية-مدبلجة")),
      { title: "مسلسل اختبار مدبلج" }
    );
    assert.ok(parsed);
    assert.equal(parsed.base.name, "مسلسل اختبار");
    assert.equal(parsed.base.poster, "https://z.eishq.net/wp-content/uploads/poster.jpg");
    assert.equal(parsed.base.description, "وصف المسلسل التجريبي");
    assert.equal(parsed.base.releaseInfo, "2026");
    assert.deepEqual(parsed.base.genres, ["دراما", "رومانسي"]);
    assert.deepEqual(parsed.base.cast, ["ممثل واحد", "ممثلة اثنان"]);
    assert.equal(parsed.tabs.length, 2);
    assert.equal(parsed.tabs[0].seasonId, "111");
    assert.equal(parsed.tabs[0].label, "الموسم الثاني مدبلج");
    assert.deepEqual(parsed.staticEpisodes.map((e) => e.episode), [1, 2]);
  });

  it("fails closed on a subtitled-category page", () => {
    const parsed = eishq.parseSeriesPage(
      SERIES_PAGE_FIXTURE(encodeURIComponent("مسلسلات-تركية-مترجمة")),
      { title: "مسلسل اختبار مترجم" }
    );
    assert.equal(parsed, null);
  });

  it("fails closed when the category section is missing", () => {
    const parsed = eishq.parseSeriesPage("<html><body><h1>مسلسل</h1></body></html>", { title: "x" });
    assert.equal(parsed, null);
  });

  it("parseEpisodeLinks dedupes by URL and reads titles", () => {
    const html = `
      <a class="epNum" href="https://z.eishq.net/video/x-e01/" title="الحلقة 1"><span>1</span></a>
      <a class="epNum" href="https://z.eishq.net/video/x-e01/" title="الحلقة 1"><span>1</span></a>
      <a class="epNum" href="https://z.eishq.net/video/x-e03/" title="الحلقة 3"><span>3</span></a>`;
    const eps = eishq.parseEpisodeLinks(html);
    assert.deepEqual(eps.map((e) => e.episode), [1, 3]);
    assert.equal(eps[0].title, "الحلقة 1");
  });
});

describe("episode merging: dubbed-only, dedupe, sorting, gaps", () => {
  const ep = (episode, url, title = "") => ({ episode, url, title });

  it("excludes subtitled tabs entirely", () => {
    const videos = eishq.buildFranchiseVideos([
      {
        entry: { season: 2 },
        tabs: [
          { label: "الموسم الثاني مدبلج", episodes: [ep(1, "https://x/dub-1")] },
          { label: "الموسم الثاني مترجم", episodes: [ep(1, "https://x/sub-1"), ep(2, "https://x/sub-2")] },
        ],
      },
    ]);
    assert.deepEqual(videos.map((v) => v.url), ["https://x/dub-1"]);
    assert.equal(videos[0].season, 2);
  });

  it("deduplicates (season, episode) first-wins deterministically", () => {
    const videos = eishq.buildFranchiseVideos([
      { entry: { season: 1 }, tabs: [{ label: "الموسم الأول مدبلج", episodes: [ep(1, "https://x/first")] }] },
      { entry: { season: 1 }, tabs: [{ label: "الموسم الأول مدبلج", episodes: [ep(1, "https://x/second"), ep(2, "https://x/ep2")] }] },
    ]);
    assert.deepEqual(videos.map((v) => v.url), ["https://x/first", "https://x/ep2"]);
  });

  it("sorts ascending and preserves legitimate gaps", () => {
    const videos = eishq.buildFranchiseVideos([
      {
        entry: { season: 1 },
        tabs: [
          {
            label: "الموسم الأول مدبلج",
            episodes: [ep(4, "https://x/e4"), ep(1, "https://x/e1"), ep(2, "https://x/e2")],
          },
        ],
      },
    ]);
    assert.deepEqual(videos.map((v) => v.episode), [1, 2, 4]);
  });

  it("skips null posts (failed page fetches degrade safely)", () => {
    const videos = eishq.buildFranchiseVideos([
      null,
      { entry: { season: 1 }, tabs: [{ label: "الموسم مدبلج", season: 1, episodes: [ep(1, "https://x/e1")] }] },
      null,
    ]);
    assert.equal(videos.length, 1);
  });

  it("never lets a conflicting tab ordinal override the allowlist season (buyuk-style)", () => {
    const videos = eishq.buildFranchiseVideos([
      {
        entry: { season: 2 },
        tabs: [
          { label: "الموسم الثالث مدبلج", episodes: [ep(1, "https://x/phantom-s3")] },
          { label: "الموسم الأول مدبلج", episodes: [ep(1, "https://x/s1-content")] },
        ],
      },
    ]);
    assert.deepEqual(videos, []); // no phantom S3, nothing misattributed to S2
  });

  it("ignores any legacy tab.season value; allowlist season wins", () => {
    const videos = eishq.buildFranchiseVideos([
      {
        entry: { season: 2 },
        tabs: [{ label: "الموسم الثاني مدبلج", season: 99, episodes: [ep(1, "https://x/e1")] }],
      },
    ]);
    assert.equal(videos[0].season, 2);
  });

  it("falls back to post season when the dubbed tab label has no ordinal", () => {
    const videos = eishq.buildFranchiseVideos([
      { entry: { season: 3 }, tabs: [{ label: "الموسم مدبلج", episodes: [ep(1, "https://x/e1")] }] },
    ]);
    assert.equal(videos[0].season, 3);
  });
});

describe("canonical dubbed-tab selection (allowlist season is authority)", () => {
  const entry = { slug: "buyuk_selcuklu-mdblg-s02", season: 2 };

  it("matching ordinal tab is canonical", () => {
    const { canonical, mismatched } = eishq.selectDubbedTabsForEntry(
      [
        { seasonId: "1", label: "الموسم الأول مدبلج" },
        { seasonId: "2", label: "الموسم الثاني مدبلج" },
      ],
      entry
    );
    assert.deepEqual(canonical.map((t) => t.seasonId), ["2"]);
    assert.equal(mismatched.length, 1);
    assert.equal(mismatched[0].tabOrdinal, 1);
  });

  it("conflicting dubbed tabs become structured diagnostics, never canonical", () => {
    const { canonical, mismatched } = eishq.selectDubbedTabsForEntry(
      [
        { seasonId: "9790", label: "الموسم الثالث مدبلج" },
        { seasonId: "9787", label: "الموسم الأول مدبلج" },
        { seasonId: "9794", label: "الموسم الاول مترجم" },
      ],
      entry
    );
    assert.equal(canonical.length, 0);
    assert.equal(mismatched.length, 2);
    assert.deepEqual(mismatched[0], {
      slug: "buyuk_selcuklu-mdblg-s02",
      allowlistedSeason: 2,
      tabLabel: "الموسم الثالث مدبلج",
      tabOrdinal: 3,
      seasonId: "9790",
    });
  });

  it("unnumbered dubbed tab is canonical for the allowlisted season", () => {
    const { canonical, mismatched } = eishq.selectDubbedTabsForEntry(
      [{ seasonId: "48231", label: "الموسم مدبلج" }],
      { slug: "modablaj-susuz-yaz", season: 1 }
    );
    assert.equal(canonical.length, 1);
    assert.equal(mismatched.length, 0);
  });

  it("subtitled tabs are neither canonical nor mismatched", () => {
    const { canonical, mismatched } = eishq.selectDubbedTabsForEntry(
      [{ seasonId: "9", label: "الموسم الثاني مترجم" }],
      entry
    );
    assert.equal(canonical.length, 0);
    assert.equal(mismatched.length, 0);
  });
});

describe("reviewed season-tab exceptions (E1.2)", () => {
  it("seasonTabExceptionFor matches only exact franchise + seasonId pairs", () => {
    assert.equal(
      eishq.seasonTabExceptionFor({ franchise: "buyuk_selcuklu" }, { seasonId: "9790" }),
      2
    );
    assert.equal(
      eishq.seasonTabExceptionFor({ franchise: "the-tailor" }, { seasonId: "9714" }),
      2
    );
    // Same season ID under another franchise must never trigger.
    assert.equal(
      eishq.seasonTabExceptionFor({ franchise: "kardeslerim" }, { seasonId: "9790" }),
      null
    );
    assert.equal(
      eishq.seasonTabExceptionFor({ franchise: "buyuk_selcuklu" }, { seasonId: "9714" }),
      null
    );
    assert.equal(
      eishq.seasonTabExceptionFor({ franchise: "buyuk_selcuklu" }, { seasonId: "9787" }),
      null
    );
    assert.equal(eishq.seasonTabExceptionFor({}, { seasonId: "9790" }), null);
    assert.equal(eishq.seasonTabExceptionFor({ franchise: "buyuk_selcuklu" }, {}), null);
  });

  it("buyuk tab 9790 is canonical for S2 despite its S3 label", () => {
    const { canonical, mismatched } = eishq.selectDubbedTabsForEntry(
      [{ seasonId: "9790", label: "الموسم الثالث مدبلج" }],
      { slug: "buyuk_selcuklu-mdblg-s02", franchise: "buyuk_selcuklu", season: 2 }
    );
    assert.equal(canonical.length, 1);
    assert.equal(mismatched.length, 0);
  });

  it("buyuk episodes from tab 9790 land in S2, never S3", () => {
    const videos = eishq.buildFranchiseVideos([
      {
        entry: { slug: "buyuk_selcuklu-mdblg-s02", franchise: "buyuk_selcuklu", season: 2 },
        tabs: [
          {
            seasonId: "9790",
            label: "الموسم الثالث مدبلج",
            episodes: [
              { episode: 1, url: "https://x/buyuk-s02-e1", title: "" },
              { episode: 2, url: "https://x/buyuk-s02-e2", title: "" },
            ],
          },
        ],
      },
    ]);
    assert.deepEqual(videos.map((v) => v.season), [2, 2]);
  });

  it("tailor tab 9714 is S2 only and never contributes to S1", () => {
    const tab9714 = {
      seasonId: "9714",
      label: "الموسم الأول مدبلج",
      episodes: [
        { episode: 1, url: "https://x/s02-e1", title: "" },
        { episode: 2, url: "https://x/s02-e2", title: "" },
      ],
    };
    const videos = eishq.buildFranchiseVideos([
      {
        entry: { slug: "the-tailor-mdblg-s01", franchise: "the-tailor", season: 1 },
        tabs: [
          tab9714,
          {
            seasonId: "9710",
            label: "الموسم الأول مدبلج",
            episodes: [{ episode: 1, url: "https://x/s01-e1", title: "" }],
          },
        ],
      },
      {
        entry: { slug: "the-tailor-mdblg-s02", franchise: "the-tailor", season: 2 },
        tabs: [tab9714],
      },
    ]);
    assert.deepEqual(
      videos.filter((v) => v.season === 1).map((v) => v.url),
      ["https://x/s01-e1"]
    );
    assert.deepEqual(
      videos.filter((v) => v.season === 2).map((v) => v.url),
      ["https://x/s02-e1", "https://x/s02-e2"]
    );
    assert.equal(videos.some((v) => v.season === 3), false);
  });

  it("the same seasonId under another franchise gets no exception (falls back to mismatch rules)", () => {
    const videos = eishq.buildFranchiseVideos([
      {
        entry: { slug: "kardeslerim-ar-s02", franchise: "kardeslerim", season: 2 },
        tabs: [
          {
            seasonId: "9790",
            label: "الموسم الثالث مدبلج",
            episodes: [{ episode: 1, url: "https://x/not-buyuk", title: "" }],
          },
        ],
      },
    ]);
    assert.deepEqual(videos, []);
    const { canonical, mismatched } = eishq.selectDubbedTabsForEntry(
      [{ seasonId: "9714", label: "الموسم الأول مدبلج" }],
      { slug: "kardeslerim-ar-s01", franchise: "kardeslerim", season: 1 }
    );
    // Ordinal matches entry season here, so it is canonical by label — but no exception attribution.
    assert.equal(canonical.length, 1);
    assert.equal(mismatched.length, 0);
    assert.equal(
      eishq.seasonTabExceptionFor({ franchise: "kardeslerim" }, { seasonId: "9714" }),
      null
    );
  });
});

describe("fetch pipeline preserves seasonId for exceptions (E1.2 regression)", () => {
  it("tailor meta via handleEishqMeta attributes tab 9714 to S2 only (stubbed fetch)", async () => {
    const scraper = require("../lib/scraper");
    const origFetchText = scraper.fetchText;
    const pageHtml = `
      <html><head><meta property="og:image" content="https://z.eishq.net/p.jpg"></head><body>
      <h1><a href="https://z.eishq.net/video/series/the-tailor-mdblg-s01/">مسلسل الخياط مدبلج</a></h1>
      <ul class="postlist"><li><div class="getMeta"><label>قسم المسلسل :</label>
      <span><a href="https://z.eishq.net/category/${encodeURIComponent("مسلسلات-تركية-مدبلجة")}">قسم</a></span></div></li></ul>
      <ul class="listSeasons">
      <li data-season="12043">الموسم الثالث مدبلج</li>
      <li data-season="9714">الموسم الأول مدبلج</li>
      <li data-season="9710">الموسم الأول مدبلج</li>
      </ul>
      <ul class="eplist"></ul>
      </body></html>`;
    const epLink = (slug) =>
      `<a class="epNum" href="https://z.eishq.net/video/${slug}/" title="الحلقة"><span>1</span></a>`;
    scraper.fetchText = async (url) => {
      if (url.includes("seasons.php")) {
        if (url.includes("seriesID=9714")) return epLink("the-tailor-mdblg-s02-ep-01") + epLink("the-tailor-mdblg-s02-ep-02");
        if (url.includes("seriesID=9710")) return epLink("the-tailor-mdblg-s01-ep-01");
        if (url.includes("seriesID=12043")) return epLink("the-tailo-m-s03-ep-01");
        return "";
      }
      return pageHtml;
    };
    const eishqPath = require.resolve("../lib/eishq");
    delete require.cache[eishqPath];
    try {
      const fresh = require("../lib/eishq");
      const warnings = [];
      const origWarn = console.warn;
      console.warn = (...args) => warnings.push(args.join(" "));
      let result;
      try {
        result = await fresh.handleEishqMeta({ baseUrl: "https://z.eishq.net" }, "eishq_series_the-tailor");
      } finally {
        console.warn = origWarn;
      }
      assert.ok(result.meta, "meta should be built");
      const bySeason = {};
      for (const v of result.meta.videos) (bySeason[v.season] = bySeason[v.season] || []).push(v.id);
      assert.deepEqual(bySeason[1], ["eishq_series_the-tailor:1:1"]);
      assert.deepEqual(bySeason[2], ["eishq_series_the-tailor:2:1", "eishq_series_the-tailor:2:2"]);
      assert.deepEqual(bySeason[3], ["eishq_series_the-tailor:3:1"]);
      assert.ok(warnings.some((w) => w.includes("season-tab exception applied") && w.includes('"seasonId":"9714"')));
    } finally {
      scraper.fetchText = origFetchText;
      delete require.cache[eishqPath];
    }
  });
});

describe("franchise index, pagination, and search", () => {
  it("buildFranchiseIndex dedupes by franchise, first card wins, allowlist only", () => {
    const allowlist = eishq.loadEishqAllowlist(ALLOWLIST_PATH);
    const metas = eishq.buildFranchiseIndex(
      [
        { slug: "kardeslerim-ar-s02", title: "مسلسل اخوتي موسم 2 مدبلج HD", poster: "p2" },
        { slug: "kardeslerim-ar-s01", title: "مسلسل اخوتي مدبلج HD", poster: "p1" },
        { slug: "modablaj-susuz-yaz", title: "مسلسل الاخوة مدبلج", poster: "ps" },
        { slug: "not-allowlisted-series", title: "مسلسل مجهول", poster: "px" },
      ],
      allowlist
    );
    assert.equal(metas.length, 2);
    assert.equal(metas[0].id, "eishq_series_kardeslerim");
    assert.equal(metas[0].poster, "p2"); // first-seen poster preserved
    // Display name comes from the lowest-season (canonical) post, matching meta.
    assert.equal(metas[0].name, "مسلسل اخوتي");
    assert.equal(metas[1].id, "eishq_series_susuz-yaz");
  });

  it("paginateMetas searches, skips, and strips internal fields", () => {
    const metas = Array.from({ length: 70 }, (_, i) => ({
      franchise: `f${i}`,
      id: `eishq_series_f${i}`,
      type: "series",
      name: i === 65 ? "مسلسل خاص للبحث" : `مسلسل ${i}`,
      poster: undefined,
    }));
    assert.equal(eishq.paginateMetas(metas, {}).length, 60);
    assert.equal(eishq.paginateMetas(metas, { skip: "60" }).length, 10);
    const found = eishq.paginateMetas(metas, { search: "خاص للبحث" });
    assert.equal(found.length, 1);
    assert.equal(found[0].id, "eishq_series_f65");
    assert.deepEqual(Object.keys(found[0]).sort(), ["id", "name", "poster", "type"]);
  });
});

describe("addon integration and backward compatibility", () => {
  const savedEnv = process.env.SOURCES_JSON;

  it("manifest exposes legacy TunFlix catalogs plus exactly one Eishq catalog", () => {
    delete process.env.SOURCES_JSON;
    try {
      const manifest = addon.getManifest();
      const ids = manifest.catalogs.map((c) => c.id);
      assert.ok(ids.includes("src0_movies"));
      assert.ok(ids.includes("src0_series"));
      assert.ok(ids.includes("eishq_series_dubbed"));
      assert.ok(ids.includes("arabic_movies"));
      assert.ok(ids.includes("arabic_series"));
      assert.ok(ids.includes("krmzi_series_subtitled"));
      assert.ok(!ids.some((id) => /^src[12]_/.test(id)), "no positional src1/src2 catalogs");
      const eishqCatalog = manifest.catalogs.find((c) => c.id === "eishq_series_dubbed");
      assert.equal(eishqCatalog.type, "series");
      assert.equal(eishqCatalog.name, "مسلسلات تركية مدبلجة بالعربية");
      assert.equal(manifest.name, "Stremio Arabic Addon | Bechir");
      assert.deepEqual(manifest.idPrefixes, ["src", "demo_", "eishq_", "krmzi_"]);
    } finally {
      if (savedEnv === undefined) delete process.env.SOURCES_JSON;
      else process.env.SOURCES_JSON = savedEnv;
    }
  });

  it("Eishq stream requests always return an empty streams array", async () => {
    delete process.env.SOURCES_JSON;
    try {
      assert.deepEqual(await addon.handleStream("series", "eishq_series_susuz-yaz:1:1"), { streams: [] });
      assert.deepEqual(await addon.handleStream("series", "eishq_series_unknown:2:3"), { streams: [] });
    } finally {
      if (savedEnv === undefined) delete process.env.SOURCES_JSON;
      else process.env.SOURCES_JSON = savedEnv;
    }
  });

  it("unknown catalog IDs still return empty metas (existing contract)", async () => {
    delete process.env.SOURCES_JSON;
    try {
      assert.deepEqual(await addon.handleCatalog("series", "nope_series", {}), { metas: [] });
    } finally {
      if (savedEnv === undefined) delete process.env.SOURCES_JSON;
      else process.env.SOURCES_JSON = savedEnv;
    }
  });

  it("Demo behavior is unchanged when no sources are configured", async () => {
    process.env.SOURCES_JSON = "[]";
    try {
      const manifest = addon.getManifest();
      assert.deepEqual(manifest.catalogs.map((c) => c.id), ["demo_movies", "demo_series"]);
      const catalog = await addon.handleCatalog("movie", "demo_movies", {});
      assert.equal(catalog.metas.length, 1);
      assert.equal(catalog.metas[0].id, "demo_movie_big_buck_bunny");
    } finally {
      if (savedEnv === undefined) delete process.env.SOURCES_JSON;
      else process.env.SOURCES_JSON = savedEnv;
    }
  });
});
