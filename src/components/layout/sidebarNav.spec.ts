import { describe, expect, it } from "vitest";
import { resolveSidebarActiveKey, SIDEBAR_NAV_META } from "./sidebarNav";

const MENU_KEYS = [
  "/",
  "/albums/local",
  "/folders",
  "/stats",
  "/favorites",
  "/history",
  "/composers",
  "/works",
  "/performers",
  "/box-sets",
  "/streaming",
  "/collection/local/playlist/pl-1",
];

describe("resolveSidebarActiveKey", () => {
  it("keeps root and exact top-level classical routes highlighted", () => {
    expect(resolveSidebarActiveKey("/", MENU_KEYS)).toBe("/");
    expect(resolveSidebarActiveKey("/composers", MENU_KEYS)).toBe("/composers");
    expect(resolveSidebarActiveKey("/works", MENU_KEYS)).toBe("/works");
    expect(resolveSidebarActiveKey("/performers", MENU_KEYS)).toBe("/performers");
    expect(resolveSidebarActiveKey("/box-sets", MENU_KEYS)).toBe("/box-sets");
    expect(resolveSidebarActiveKey("/collection/local/playlist/pl-1", MENU_KEYS)).toBe(
      "/collection/local/playlist/pl-1",
    );
  });

  it("maps singular classical detail routes back to their parent sidebar entry", () => {
    expect(resolveSidebarActiveKey("/box-set/box-1", MENU_KEYS)).toBe("/box-sets");
    expect(resolveSidebarActiveKey("/composer/comp-1", MENU_KEYS)).toBe("/composers");
    expect(resolveSidebarActiveKey("/work/work-1", MENU_KEYS)).toBe("/works");
    expect(resolveSidebarActiveKey("/performer/perf-1", MENU_KEYS)).toBe("/performers");
    expect(resolveSidebarActiveKey("/collection/local/album/alb-1", MENU_KEYS)).toBe("/albums/local");
    expect(resolveSidebarActiveKey("/artist/local/art-1", MENU_KEYS)).toBe("/performers");
    expect(resolveSidebarActiveKey("/streaming/songs", MENU_KEYS)).toBe("/streaming");
  });

  it("does not fall back to Home for utility routes without a sidebar item", () => {
    expect(resolveSidebarActiveKey("/library/audit", MENU_KEYS)).toBe("");
    expect(resolveSidebarActiveKey("/search", MENU_KEYS)).toBe("");
    expect(resolveSidebarActiveKey("/daily", MENU_KEYS)).toBe("");
  });

  it("unifies liked and favorites into the /favorites sidebar entry", () => {
    expect(SIDEBAR_NAV_META["/liked"]).toBeUndefined();
    expect(SIDEBAR_NAV_META["/favorites"]?.labelKey).toBe("nav.favorites");
  });
});
