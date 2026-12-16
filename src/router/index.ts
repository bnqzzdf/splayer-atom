import { createRouter, createWebHashHistory } from "vue-router";

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: "/onboarding",
      name: "onboarding",
      component: () => import("@/pages/Onboarding.vue"),
    },
    {
      path: "/",
      component: () => import("@/layouts/MainLayout.vue"),
      children: [
        {
          path: "",
          name: "home",
          component: () => import("@/pages/Home.vue"),
        },
        {
          path: "platforms",
          name: "platforms",
          component: () => import("@/pages/PlatformHome.vue"),
        },
        {
          path: "platforms/:platform/section/:section",
          name: "platform-section",
          component: () => import("@/pages/PlatformSection.vue"),
        },
        {
          path: "songs",
          redirect: "/albums/local",
        },
        {
          path: "library",
          redirect: "/albums/local",
        },
        {
          path: "library/audit",
          name: "metadata-audit",
          component: () => import("@/pages/MetadataAudit.vue"),
        },
        {
          path: "liked",
          redirect: { path: "/favorites", query: { scope: "local", sub: "tracks" } },
        },
        {
          path: "history",
          name: "history",
          component: () => import("@/pages/History.vue"),
        },
        {
          path: "download",
          name: "download",
          component: () => import("@/pages/Download.vue"),
        },
        {
          path: "daily",
          name: "daily",
          component: () => import("@/pages/Daily.vue"),
        },
        {
          path: "favorites",
          name: "favorites",
          component: () => import("@/pages/Favorites.vue"),
        },
        {
          path: "cloud",
          name: "cloud",
          component: () => import("@/pages/Cloud.vue"),
        },
        {
          path: "collection/:source/:type/:id",
          name: "collection",
          component: () => import("@/pages/Collection.vue"),
        },
        {
          path: "artist/:source/:id",
          name: "artist",
          component: () => import("@/pages/Artist.vue"),
        },
        {
          path: "artists/local",
          redirect: "/performers",
        },
        {
          path: "albums/local",
          name: "album-list",
          component: () => import("@/pages/LocalList.vue"),
        },
        {
          path: "box-sets",
          name: "box-sets",
          component: () => import("@/pages/BoxSets.vue"),
        },
        {
          path: "box-set/:id",
          name: "box-set-detail",
          component: () => import("@/pages/BoxSetDetail.vue"),
        },
        {
          path: "composers",
          name: "composers",
          component: () => import("@/pages/Composers.vue"),
        },
        {
          path: "composer/:id",
          name: "composer-detail",
          component: () => import("@/pages/ComposerDetail.vue"),
        },
        {
          path: "works",
          name: "works",
          component: () => import("@/pages/Works.vue"),
        },
        {
          path: "work/:id",
          name: "work-detail",
          component: () => import("@/pages/WorkDetail.vue"),
        },
        {
          path: "performers",
          name: "performers",
          component: () => import("@/pages/Performers.vue"),
        },
        {
          path: "performer/:id",
          name: "performer-detail",
          component: () => import("@/pages/PerformerDetail.vue"),
        },
        {
          path: "folders",
          name: "folders",
          component: () => import("@/pages/Folders.vue"),
        },
        {
          path: "stats",
          name: "stats",
          component: () => import("@/pages/Stats.vue"),
        },
        {
          path: "search",
          name: "search",
          component: () => import("@/pages/Search.vue"),
        },
        {
          path: "streaming",
          component: () => import("@/pages/Streaming/Index.vue"),
          redirect: "/streaming/songs",
          children: [
            {
              path: "songs",
              name: "streaming-songs",
              component: () => import("@/pages/Streaming/Songs.vue"),
            },
            {
              path: "albums",
              name: "streaming-albums",
              component: () => import("@/pages/Streaming/LibraryGrid.vue"),
              props: { category: "albums" },
            },
            {
              path: "artists",
              name: "streaming-artists",
              component: () => import("@/pages/Streaming/LibraryGrid.vue"),
              props: { category: "artists" },
            },
            {
              path: "playlists",
              name: "streaming-playlists",
              component: () => import("@/pages/Streaming/LibraryGrid.vue"),
              props: { category: "playlists" },
            },
          ],
        },
      ],
    },
  ],
});

const CHUNK_RELOAD_STORAGE_KEY = "splayer:router-chunk-reloaded-at";

const reloadOnceForStaleChunk = (): void => {
  if (typeof window === "undefined") return;
  const now = Date.now();
  const last = Number(sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY) || "0");
  if (Number.isFinite(last) && now - last < 10_000) return;
  sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
  window.location.reload();
};

if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    reloadOnceForStaleChunk();
  });
}

router.onError((error) => {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (
    /Failed to fetch dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(
      message,
    )
  ) {
    reloadOnceForStaleChunk();
  }
});

export default router;
