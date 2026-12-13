import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { Track } from "@shared/types/player";

const makeTrack = (
  id: string,
  source: Track["source"],
  title: string,
  album?: Track["album"],
): Track => ({
  id,
  source,
  title,
  artists: [{ name: "Artist" }],
  album,
  duration: 180000,
});

test("getRecentTracks and getRecentAlbums deduplicate, sort descending, and exclude streaming", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-play-stats-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const database = await import("./index");
  const playStats = await import("./playStats");
  try {
    database.initDatabase();

    playStats.insertPlayEvent({
      track: makeTrack("t1", "local", "First Old", { id: "alb1", name: "Cello Suites" }),
      startedAt: 1000,
      listenedMs: 10000,
    });
    playStats.insertPlayEvent({
      track: makeTrack("t2", "netease", "Netease Track", { id: "alb2", name: "Night Songs" }),
      startedAt: 2000,
      listenedMs: 12000,
    });
    playStats.insertPlayEvent({
      track: makeTrack("s1", "streaming", "Streaming Track", { id: "sAlb", name: "Stream Album" }),
      startedAt: 5000,
      listenedMs: 15000,
    });
    playStats.insertPlayEvent({
      track: makeTrack("t1", "local", "First Latest", { id: "alb1", name: "Cello Suites" }),
      startedAt: 3000,
      listenedMs: 20000,
    });
    playStats.insertPlayEvent({
      track: makeTrack("t3", "local", "Third Track", { id: "alb1", name: "Cello Suites" }),
      startedAt: 4000,
      listenedMs: 30000,
    });
    playStats.insertPlayEvent({
      track: makeTrack("t4", "local", "No Album Track"),
      startedAt: 4500,
      listenedMs: 30000,
    });

    const recent = playStats.getRecentTracks(10);
    assert.deepEqual(
      recent.map((item) => ({ id: item.track.id, title: item.track.title, playedAt: item.playedAt })),
      [
        { id: "t4", title: "No Album Track", playedAt: 4500 },
        { id: "t3", title: "Third Track", playedAt: 4000 },
        { id: "t1", title: "First Latest", playedAt: 3000 },
        { id: "t2", title: "Netease Track", playedAt: 2000 },
      ],
    );

    const limited = playStats.getRecentTracks(2);
    assert.equal(limited.length, 2);
    assert.equal(limited[0]?.track.id, "t4");
    assert.equal(limited[1]?.track.id, "t3");

    const recentAlbums = playStats.getRecentAlbums(10);
    assert.deepEqual(
      recentAlbums.map((item) => ({
        albumId: item.track.album?.id,
        trackId: item.track.id,
        playedAt: item.playedAt,
      })),
      [
        { albumId: "alb1", trackId: "t3", playedAt: 4000 },
        { albumId: "alb2", trackId: "t2", playedAt: 2000 },
      ],
    );
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("classical duration-weighted stats, completion threshold, format distribution, and recent works", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-classical-stats-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const database = await import("./index");
  const playStats = await import("./playStats");
  const { isCompletedPlay } = await import("../services/headlessPlayStats");
  const { buildHeadlessRoutes } = await import("../atom/headless/routes");
  try {
    database.initDatabase();

    assert.equal(isCompletedPlay(1_200_000, 6_000), false);
    assert.equal(isCompletedPlay(1_200_000, 240_000), true);
    assert.equal(isCompletedPlay(20_000, 12_000), true);
    assert.equal(isCompletedPlay(20_000, 4_000), false);

    const insertTrack = database.getDb().prepare(
      `INSERT INTO tracks
        (id, path, title, track, disc, artists, album, duration, codec, sample_rate, bits_per_sample, channels, bit_rate, composer, work_id, work_title, conductor, ensemble, file_size, scanned_at)
       VALUES (?, ?, ?, ?, 1, '[]', ?, ?, ?, ?, ?, 2, 1000, ?, ?, ?, ?, ?, 1024, 1000)`,
    );
    const mahlerAlbum = JSON.stringify({ id: "alb-mahler", name: "Mahler 2" });
    const chopinAlbum = JSON.stringify({ id: "alb-chopin", name: "Chopin Preludes" });
    insertTrack.run("m2-1", "/m/m2-1.dsf", "Symphony No. 2 - I", 1, mahlerAlbum, 1_200_000, "DSD64", 2822400, 1, "Gustav Mahler", "work-m2", "Symphony No. 2 in C minor", "Claudio Abbado", "Lucerne Festival Orchestra");
    insertTrack.run("m2-2", "/m/m2-2.dsf", "Symphony No. 2 - II", 2, mahlerAlbum, 600_000, "DSD64", 2822400, 1, "Gustav Mahler", "work-m2", "Symphony No. 2 in C minor", "Claudio Abbado", "Lucerne Festival Orchestra");
    insertTrack.run("ch-1", "/m/ch-1.flac", "Prelude Op. 28 No. 7", 1, chopinAlbum, 45_000, "FLAC", 96000, 24, "Frédéric Chopin", "work-op28", "24 Preludes, Op. 28", null, null);

    const m2Track1: Track = {
      id: "m2-1",
      source: "local",
      title: "Symphony No. 2 - I",
      artists: [{ name: "Lucerne Festival Orchestra" }],
      album: { id: "alb-mahler", name: "Mahler 2" },
      disc: 1,
      track: 1,
      duration: 1_200_000,
      composer: "Gustav Mahler",
      workId: "work-m2",
      workTitle: "Symphony No. 2 in C minor",
      conductor: "Claudio Abbado",
      ensemble: "Lucerne Festival Orchestra",
      quality: { codec: "DSD64", sampleRate: 2822400, bitsPerSample: 1, channels: 2, bitRate: 5644 },
    };
    const m2Track2: Track = {
      ...m2Track1,
      id: "m2-2",
      title: "Symphony No. 2 - II",
      track: 2,
      duration: 600_000,
    };
    const chopinTrack: Track = {
      id: "ch-1",
      source: "local",
      title: "Prelude Op. 28 No. 7",
      artists: [{ name: "Martha Argerich" }],
      album: { id: "alb-chopin", name: "Chopin Preludes" },
      disc: 1,
      track: 1,
      duration: 45_000,
      composer: "Frédéric Chopin",
      workId: "work-op28",
      workTitle: "24 Preludes, Op. 28",
      quality: { codec: "FLAC", sampleRate: 96000, bitsPerSample: 24, channels: 2, bitRate: 2800 },
    };

    const base = 1_700_000_000_000;
    playStats.insertPlayEvent({ track: chopinTrack, startedAt: base, listenedMs: 45_000, completed: true });
    playStats.insertPlayEvent({ track: chopinTrack, startedAt: base + 60_000, listenedMs: 45_000, completed: true });
    playStats.insertPlayEvent({ track: chopinTrack, startedAt: base + 120_000, listenedMs: 6_000, completed: false });
    playStats.insertPlayEvent({ track: m2Track1, startedAt: base + 300_000, listenedMs: 1_200_000, completed: true });
    playStats.insertPlayEvent({ track: m2Track2, startedAt: base + 1_550_000, listenedMs: 600_000, completed: true });

    const byDuration = playStats.getTopTracks(10, "duration");
    assert.equal(byDuration[0]?.track.id, "m2-1");
    const byPlays = playStats.getTopTracks(10, "plays");
    assert.equal(byPlays[0]?.track.id, "ch-1");
    assert.equal(byPlays[0]?.playCount, 2);

    const composersDuration = playStats.getTopComposers(10, "duration");
    assert.equal(composersDuration[0]?.name, "Gustav Mahler");
    assert.equal(composersDuration[0]?.listenedMs, 1_800_000);
    assert.equal(composersDuration[0]?.completedCount, 2);

    const topWorks = playStats.getTopWorks(10, "duration");
    assert.equal(topWorks[0]?.workId, "work-m2");
    assert.equal(topWorks[0]?.listenedMs, 1_800_000);

    const conductors = playStats.getTopPerformers(10, "duration", "conductor");
    assert.equal(conductors.length, 1);
    assert.equal(conductors[0]?.name, "Claudio Abbado");

    const soloists = playStats.getTopPerformers(10, "duration", "soloist");
    assert.equal(soloists[0]?.name, "Martha Argerich");

    const formats = playStats.getFormatDistribution();
    const dsd = formats.find((f) => f.bucket === "dsd");
    const hires = formats.find((f) => f.bucket === "hires");
    assert.equal(dsd?.trackCount, 2);
    assert.equal(dsd?.listenedMs, 1_800_000);
    assert.equal(hires?.trackCount, 1);
    assert.equal(hires?.playCount, 3);

    const recentWorks = playStats.getRecentWorks(10);
    assert.equal(recentWorks.length, 2);
    assert.equal(recentWorks[0]?.workId, "work-m2");
    assert.equal(recentWorks[0]?.listenedMs, 1_800_000);
    assert.deepEqual(
      recentWorks[0]?.tracks.map((t) => t.id),
      ["m2-1", "m2-2"],
    );

    const app = buildHeadlessRoutes();
    for (const url of [
      "/stats/top-composers?limit=5&sort=duration",
      "/stats/top-works?limit=5&sort=duration",
      "/stats/top-performers?role=conductor&limit=5&sort=duration",
      "/stats/format-distribution",
      "/stats/recent-works?limit=10",
      "/stats/recent-tracks?limit=10",
      "/stats/top-tracks?limit=5&sort=duration",
      "/stats/top-albums?limit=5&sort=duration",
    ]) {
      const res = await app.request(url);
      assert.equal(res.status, 200, `${url} should return 200`);
      const json = (await res.json()) as unknown[];
      assert.ok(Array.isArray(json) && json.length > 0, `${url} should return non-empty array`);
    }
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});
