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

  it("queries Phase 3 classical stats, format distribution, and recent works with sort/role params", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ protocol: { version: 1 } }))
      .mockResolvedValueOnce(
        jsonResponse([
          {
            composerId: "cmp-beethoven",
            name: "Ludwig van Beethoven",
            playCount: 8,
            completedCount: 6,
            listenedMs: 7_200_000,
            workCount: 3,
            cover: "cache://covers/beethoven.jpg",
          },
        ]),
      )
      .mockResolvedValueOnce(
        jsonResponse([
          {
            workId: "wrk-sym9",
            title: "Symphony No. 9 in D minor, Op. 125",
            composer: "Ludwig van Beethoven",
            catalogNumber: "Op. 125",
            playCount: 4,
            completedCount: 4,
            listenedMs: 4_200_000,
            cover: "cache://covers/sym9.jpg",
          },
        ]),
      )
      .mockResolvedValueOnce(
        jsonResponse([
          {
            performerId: "prf-karajan",
            name: "Herbert von Karajan",
            role: "conductor",
            playCount: 10,
            completedCount: 8,
            listenedMs: 9_000_000,
            cover: "cache://covers/karajan.jpg",
          },
        ]),
      )
      .mockResolvedValueOnce(
        jsonResponse([
          { bucket: "dsd", trackCount: 24, playCount: 10, listenedMs: 3_600_000 },
          { bucket: "hires", trackCount: 80, playCount: 32, listenedMs: 12_000_000 },
        ]),
      )
      .mockResolvedValueOnce(
        jsonResponse([
          {
            id: "rw-1",
            workId: "wrk-sym9",
            workTitle: "Symphony No. 9 in D minor, Op. 125",
            composer: "Ludwig van Beethoven",
            conductor: "Herbert von Karajan",
            cover: "cache://covers/sym9.jpg",
            lastPlayedAt: 1700000100000,
            listenedMs: 4_200_000,
            trackCount: 4,
            tracks: [
              {
                id: "local:m1",
                title: "I. Allegro",
                source: "local",
                artists: [{ name: "Beethoven" }],
                duration: 900_000,
                cover: "cache://covers/m1.jpg",
              },
            ],
          },
        ]),
      )
      .mockResolvedValueOnce(jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    const { statsClient } = await import("./statsClient");
    const composers = await statsClient.getTopComposers(5, "duration");
    const works = await statsClient.getTopWorks(5, "plays");
    const performers = await statsClient.getTopPerformers(5, "duration", "conductor");
    const distribution = await statsClient.getFormatDistribution();
    const recentWorks = await statsClient.getRecentWorks(20);
    await statsClient.getTopAlbums(8, "duration");

    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "http://localhost:14558/api/stats/top-composers?limit=5&sort=duration",
    );
    expect(composers[0]?.cover).toMatch(/\/cache\/covers\/beethoven\.jpg$/);

    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      "http://localhost:14558/api/stats/top-works?limit=5&sort=plays",
    );
    expect(works[0]?.cover).toMatch(/\/cache\/covers\/sym9\.jpg$/);

    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      "http://localhost:14558/api/stats/top-performers?role=conductor&limit=5&sort=duration",
    );
    expect(performers[0]?.cover).toMatch(/\/cache\/covers\/karajan\.jpg$/);

    expect(fetchMock.mock.calls[4]?.[0]).toBe(
      "http://localhost:14558/api/stats/format-distribution",
    );
    expect(distribution).toHaveLength(2);

    expect(fetchMock.mock.calls[5]?.[0]).toBe(
      "http://localhost:14558/api/stats/recent-works?limit=20",
    );
    expect(recentWorks[0]?.cover).toMatch(/\/cache\/covers\/sym9\.jpg$/);
    expect(recentWorks[0]?.tracks[0]?.cover).toMatch(/\/cache\/covers\/m1\.jpg$/);

    expect(fetchMock.mock.calls[6]?.[0]).toBe(
      "http://localhost:14558/api/stats/top-albums?limit=8&sort=duration",
    );
  });
});
