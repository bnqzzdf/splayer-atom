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
