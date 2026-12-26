const KANALD_METAS = {
  "ask-i-memnu": {
    name: "Aşk-ı Memnu",
    poster: "https://i.ytimg.com/vi/w1N0rG440-Q/hqdefault.jpg",
    description: "مسلسل تركي كلاسيكي شهير، دراما وعاطفة.",
  },
  "yaprak-dokumu": {
    name: "Yaprak Dökümü",
    poster: "https://i.ytimg.com/vi/1u4D6X8fT3A/hqdefault.jpg",
    description: "مسلسل تركي درامي اجتماعي.",
  },
  "fatmagul": {
    name: "Fatmagül'ün Suçu Ne?",
    poster: "https://i.ytimg.com/vi/t_m7s1HqUoQ/hqdefault.jpg",
    description: "مسلسل تركي درامي شهير.",
  },
  "kuzey-guney": {
    name: "Kuzey Güney",
    poster: "https://i.ytimg.com/vi/wZ5T29k_M8A/hqdefault.jpg",
    description: "مسلسل تركي درامي عن الأخوين.",
  },
  "poyraz-karayel": {
    name: "Poyraz Karayel",
    poster: "https://i.ytimg.com/vi/5S9k7e7QZk7/hqdefault.jpg",
    description: "مسلسل تركي بوليسي درامي.",
  },
};

const KANALD_EPISODES = {
  "ask-i-memnu": [
    { id: "kanald_ask-i-memnu:1:1", title: "1. Bölüm", season: 1, episode: 1, ytId: "w1N0rG440-Q" },
  ],
  "yaprak-dokumu": [
    { id: "kanald_yaprak-dokumu:1:1", title: "1. Bölüm", season: 1, episode: 1, ytId: "1u4D6X8fT3A" },
  ],
  "fatmagul": [
    { id: "kanald_fatmagul:1:1", title: "1. Bölüm", season: 1, episode: 1, ytId: "t_m7s1HqUoQ" },
  ],
  "kuzey-guney": [
    { id: "kanald_kuzey-guney:1:1", title: "1. Bölüm", season: 1, episode: 1, ytId: "wZ5T29k_M8A" },
  ],
  "poyraz-karayel": [
    { id: "kanald_poyraz-karayel:1:1", title: "1. Bölüm", season: 1, episode: 1, ytId: "5S9k7e7QZk7" },
  ],
};

function getCatalog() {
  return Object.keys(KANALD_METAS).map((slug) => ({
    id: `kanald_series_${slug}`,
    type: "series",
    name: KANALD_METAS[slug].name,
    poster: KANALD_METAS[slug].poster,
  }));
}

function getMeta(itemId) {
  const slug = itemId.replace("kanald_series_", "");
  if (!KANALD_METAS[slug]) return null;
  return {
    id: itemId,
    type: "series",
    name: KANALD_METAS[slug].name,
    poster: KANALD_METAS[slug].poster,
    description: KANALD_METAS[slug].description,
    videos: (KANALD_EPISODES[slug] || []).map((e) => ({
      id: e.id,
      title: e.title,
      season: e.season,
      episode: e.episode,
    })),
  };
}

function getStreams(itemId) {
  const parts = itemId.split(":");
  const seriesSlug = parts[0].replace("kanald_series_", "");
  const episode = KANALD_EPISODES[seriesSlug]?.find((e) => e.id === itemId);
  if (!episode) return [];
  return [
    {
      name: "Kanal D Official",
      title: "Turkish (Original)",
      ytId: episode.ytId,
    },
  ];
}

module.exports = { getCatalog, getMeta, getStreams };
