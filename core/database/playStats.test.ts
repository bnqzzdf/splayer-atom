import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { Track } from "@shared/types/player";

const makeTrack = (id: string, source: Track["source"], title: string): Track => ({
  id,
  source,
  title,
  artists: [{ name: "Artist" }],
  duration: 180000,
});

test("getRecentTracks deduplicates by (source, track_id), sorts descending, and excludes streaming", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-play-stats-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const database = await import("./index");
  const playStats = await import("./playStats");
  try {
    database.initDatabase();

    playStats.insertPlayEvent({
      track: makeTrack("t1", "local", "First Old"),
      startedAt: 1000,
      listenedMs: 10000,
    });
    playStats.insertPlayEvent({
      track: makeTrack("t2", "netease", "Netease Track"),
      startedAt: 2000,
      listenedMs: 12000,
    });
    playStats.insertPlayEvent({
      track: makeTrack("s1", "streaming", "Streaming Track"),
      startedAt: 5000,
      listenedMs: 15000,
    });
    playStats.insertPlayEvent({
      track: makeTrack("t1", "local", "First Latest"),
      startedAt: 3000,
      listenedMs: 20000,
    });
    playStats.insertPlayEvent({
      track: makeTrack("t3", "local", "Third Track"),
      startedAt: 4000,
      listenedMs: 30000,
    });

    const recent = playStats.getRecentTracks(10);
    assert.deepEqual(
      recent.map((item) => ({ id: item.track.id, title: item.track.title, playedAt: item.playedAt })),
      [
        { id: "t3", title: "Third Track", playedAt: 4000 },
        { id: "t1", title: "First Latest", playedAt: 3000 },
        { id: "t2", title: "Netease Track", playedAt: 2000 },
      ],
    );

    const limited = playStats.getRecentTracks(2);
    assert.equal(limited.length, 2);
    assert.equal(limited[0]?.track.id, "t3");
    assert.equal(limited[1]?.track.id, "t1");
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});
