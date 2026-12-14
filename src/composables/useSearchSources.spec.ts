import { describe, expect, it } from "vitest";
import {
  isOnlineSearchPlatform,
  isValidSearchSource,
  resolveContextualSearchSource,
} from "./useSearchSources";

describe("useSearchSources helpers", () => {
  it("recognizes valid search sources and distinguishes online platforms", () => {
    expect(isValidSearchSource("local")).toBe(true);
    expect(isValidSearchSource("streaming")).toBe(true);
    expect(isValidSearchSource("netease")).toBe(true);
    expect(isValidSearchSource("tidal")).toBe(true);
    expect(isValidSearchSource("invalid")).toBe(false);

    expect(isOnlineSearchPlatform("local")).toBe(false);
    expect(isOnlineSearchPlatform("streaming")).toBe(false);
    expect(isOnlineSearchPlatform("netease")).toBe(true);
  });

  it("prioritizes route.query.source on the search page so NavSearch stays synced with Search.vue", () => {
    expect(
      resolveContextualSearchSource({
        routeName: "search",
        routePath: "/search",
        routeQuerySource: "netease",
        persistedSource: "local",
        availableSources: ["local", "netease"],
      }),
    ).toBe("netease");

    expect(
      resolveContextualSearchSource({
        routeName: "search",
        routePath: "/search",
        routeQuerySource: "tidal",
        persistedSource: "netease",
        availableSources: ["local", "netease"],
      }),
    ).toBe("netease");
  });

  it("infers contextual source on streaming and platform routes and falls back to local when unavailable", () => {
    expect(
      resolveContextualSearchSource({
        routeName: "streaming",
        routePath: "/streaming",
        routeQuerySource: undefined,
        persistedSource: "local",
        availableSources: ["local", "streaming", "netease"],
      }),
    ).toBe("streaming");

    expect(
      resolveContextualSearchSource({
        routeName: "platform-home",
        routePath: "/platform/tidal/explore",
        routeQuerySource: undefined,
        persistedSource: "local",
        availableSources: ["local", "tidal"],
      }),
    ).toBe("tidal");

    expect(
      resolveContextualSearchSource({
        routeName: "works",
        routePath: "/works",
        routeQuerySource: undefined,
        persistedSource: "netease",
        availableSources: ["local"],
      }),
    ).toBe("local");
  });
});
