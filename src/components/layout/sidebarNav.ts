import type { Component } from "vue";
import IconLucideHome from "~icons/lucide/home";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideFeather from "~icons/lucide/feather";
import IconLucideLayers from "~icons/lucide/layers";
import IconLucidePackage from "~icons/lucide/package";
import IconLucideUsers from "~icons/lucide/users";
import IconLucideFolder from "~icons/lucide/folder";
import IconLucideChartPie from "~icons/lucide/chart-pie";
import IconLucideLibrary from "~icons/lucide/library";
import IconMaterialSymbolsFavoriteOutline from "~icons/material-symbols/favorite-outline-rounded";
import IconLucideStar from "~icons/lucide/star";
import IconLucideHistory from "~icons/lucide/history";
import IconLucideDownload from "~icons/lucide/download";
import IconLucideCloud from "~icons/lucide/cloud";
import IconLucideGlobe from "~icons/lucide/globe";

export interface SidebarNavEntry {
  key: string;
  labelKey: string;
  icon: Component;
  hideable: boolean;
}

const SIDEBAR_NAV_ENTRIES: SidebarNavEntry[] = [
  { key: "/", labelKey: "nav.home", icon: IconLucideHome, hideable: false },
  { key: "/platforms", labelKey: "nav.platforms", icon: IconLucideGlobe, hideable: true },
  { key: "/albums/local", labelKey: "album.label", icon: IconLucideDisc3, hideable: true },
  { key: "/box-sets", labelKey: "classical.nav.boxSets", icon: IconLucidePackage, hideable: true },
  { key: "/composers", labelKey: "classical.nav.composers", icon: IconLucideFeather, hideable: true },
  { key: "/works", labelKey: "classical.nav.works", icon: IconLucideLayers, hideable: true },
  { key: "/performers", labelKey: "classical.nav.performers", icon: IconLucideUsers, hideable: true },
  { key: "/folders", labelKey: "folder.label", icon: IconLucideFolder, hideable: true },
  { key: "/stats", labelKey: "stats.label", icon: IconLucideChartPie, hideable: true },
  {
    key: "/liked",
    labelKey: "nav.liked",
    icon: IconMaterialSymbolsFavoriteOutline,
    hideable: true,
  },
  { key: "/favorites", labelKey: "nav.favorites", icon: IconLucideStar, hideable: true },
  { key: "/cloud", labelKey: "nav.cloud", icon: IconLucideCloud, hideable: true },
  { key: "/download", labelKey: "nav.download", icon: IconLucideDownload, hideable: true },
  { key: "/streaming", labelKey: "nav.streaming", icon: IconLucideLibrary, hideable: true },
  { key: "/history", labelKey: "nav.history", icon: IconLucideHistory, hideable: true },
];

export const SIDEBAR_NAV_META: Record<string, SidebarNavEntry> = Object.fromEntries(
  SIDEBAR_NAV_ENTRIES.map((entry) => [entry.key, entry]),
);

const DETAIL_ROUTE_PREFIX_TO_NAV_KEY: ReadonlyArray<readonly [prefix: string, navKey: string]> = [
  ["/streaming", "/streaming"],
  ["/collection/streaming/", "/streaming"],
  ["/artist/streaming/", "/streaming"],
  ["/collection/local/album/", "/albums/local"],
  ["/artist/local/", "/performers"],
  ["/box-set/", "/box-sets"],
  ["/composer/", "/composers"],
  ["/work/", "/works"],
  ["/performer/", "/performers"],
];

export const resolveSidebarActiveKey = (path: string, menuKeys: readonly string[]): string => {
  for (const [prefix, navKey] of DETAIL_ROUTE_PREFIX_TO_NAV_KEY) {
    if (path.startsWith(prefix)) return navKey;
  }
  if (path.startsWith("/collection/") && !path.includes("/playlist/")) return "/albums/local";
  return (
    menuKeys.find((key) => path === key || (key !== "/" && path.startsWith(`${key}/`))) ?? ""
  );
};

export const applySavedOrder = <T extends { key: string }>(items: T[], order: string[]): T[] => {
  if (order.length === 0) return items;
  const map = new Map(items.map((item) => [item.key, item]));
  const ordered: T[] = [];
  for (const key of order) {
    const item = map.get(key);
    if (!item) continue;
    ordered.push(item);
    map.delete(key);
  }
  return [...map.values(), ...ordered];
};
