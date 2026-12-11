import { afterEach, describe, expect, it, vi } from "vitest";

const jsonResponse = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const resetRuntime = (): void => {
  vi.unstubAllGlobals();
  vi.resetModules();
};

afterEach(resetRuntime);

describe("Stats Core Protocol client", () => {
  it("uses Core HTTP routes for stats queries", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ protocol: { version: 1 } }))
      .mockResolvedValueOnce(
        jsonResponse({
          todayListenedMs: 1,
          weekListenedMs: 2,
          lastWeekListenedMs: 3,
          totalListenedMs: 4,
          weekPlayCount: 5,
          totalPlayCount: 6,
          weekFavoriteAdds: 7,
          streakDays: 8,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const { statsClient } = await import("./statsClient");
    await expect(statsClient.getStatsSummary()).resolves.toMatchObject({ totalPlayCount: 6 });

    expect(fetchMock.mock.calls[1]?.[0]).toBe("http://localhost:14558/api/stats/summary");
  });

  it("projects Web artwork and canonicalizes favorite event tracks", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ protocol: { version: 1 } }))
      .mockResolvedValueOnce(
        jsonResponse([
          {
            playCount: 3,
            track: {
              id: "track-1",
              title: "Track",
              source: "local",
              artists: [],
              duration: 1000,
              cover: "cache://covers/track.jpg",
            },
          },
        ]),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const { statsClient } = await import("./statsClient");
    const top = await statsClient.getTopTracks(5);
    statsClient.recordFavorite({
      action: "add",
      track: {
        id: "track-1",
        title: "Track",
        source: "local",
        artists: [],
        duration: 1000,
        cover: "http://127.0.0.1:14558/cache/covers/favorite.jpg",
      },
    });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

    expect(top[0]?.track.cover).toMatch(/\/cache\/covers\/track\.jpg$/);
    const favoriteBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as {
      track: { cover?: string };
    };
    expect(favoriteBody.track.cover).toBe("cache://covers/favorite.jpg");
  });

  it("fetches recent tracks and projects cover URLs", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ protocol: { version: 1 } }))
      .mockResolvedValueOnce(
        jsonResponse([
          {
            playedAt: 1700000000000,
            track: {
              id: "track-2",
              title: "Recent Track",
              source: "local",
              artists: [{ name: "Artist" }],
              duration: 240000,
              cover: "cache://covers/recent.jpg",
            },
          },
        ]),
      );
    vi.stubGlobal("fetch", fetchMock);

    const { statsClient } = await import("./statsClient");
    const recent = await statsClient.getRecentTracks(9);

    expect(fetchMock.mock.calls[1]?.[0]).toBe("http://localhost:14558/api/stats/recent-tracks?limit=9");
    expect(recent).toHaveLength(1);
    expect(recent[0]?.playedAt).toBe(1700000000000);
    expect(recent[0]?.track.cover).toMatch(/\/cache\/covers\/recent\.jpg$/);
  });

  it("fetches recent albums and projects cover URLs", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ protocol: { version: 1 } }))
      .mockResolvedValueOnce(
        jsonResponse([
          {
            playedAt: 1700000005000,
            track: {
              id: "track-3",
              title: "Movement I",
              source: "local",
              artists: [{ name: "Bach" }],
              album: { id: "alb-1", name: "Cello Suites" },
              duration: 240000,
              cover: "cache://covers/album.jpg",
            },
          },
        ]),
      );
    vi.stubGlobal("fetch", fetchMock);

    const { statsClient } = await import("./statsClient");
    const recentAlbums = await statsClient.getRecentAlbums(6);

    expect(fetchMock.mock.calls[1]?.[0]).toBe("http://localhost:14558/api/stats/recent-albums?limit=6");
    expect(recentAlbums).toHaveLength(1);
    expect(recentAlbums[0]?.track.album?.name).toBe("Cello Suites");
    expect(recentAlbums[0]?.track.cover).toMatch(/\/cache\/covers\/album\.jpg$/);
  });
});
