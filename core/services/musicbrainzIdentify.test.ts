import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { Track } from "@shared/types/player";
import type { UpsertTrack } from "@main/database";

const isolatedDataDir = mkdtempSync(path.join(tmpdir(), "splayer-mb-suite-"));
const originalDataDir = process.env.ATOM_DATA_DIR;
process.env.ATOM_DATA_DIR = isolatedDataDir;

test.after(() => {
  if (originalDataDir === undefined) delete process.env.ATOM_DATA_DIR;
  else process.env.ATOM_DATA_DIR = originalDataDir;
  rmSync(isolatedDataDir, { recursive: true, force: true });
});

test("MusicBrainz request scheduler enforces strict serialized rate limiting", async () => {
  const { scheduleMusicBrainzRequest, setMusicBrainzRateLimitMsForTest } = await import(
    "@main/apis/musicbrainz"
  );
  setMusicBrainzRateLimitMsForTest(55);
  try {
    const startTimes: number[] = [];
    await Promise.all([
      scheduleMusicBrainzRequest(async () => {
        startTimes.push(Date.now());
      }),
      scheduleMusicBrainzRequest(async () => {
        startTimes.push(Date.now());
      }),
      scheduleMusicBrainzRequest(async () => {
        startTimes.push(Date.now());
      }),
    ]);
    assert.equal(startTimes.length, 3);
    assert.ok(
      startTimes[1]! - startTimes[0]! >= 45,
      `gap 0->1 too small: ${startTimes[1]! - startTimes[0]!}`,
    );
    assert.ok(
      startTimes[2]! - startTimes[1]! >= 45,
      `gap 1->2 too small: ${startTimes[2]! - startTimes[1]!}`,
    );
  } finally {
    setMusicBrainzRateLimitMsForTest(1050);
  }
});

test("evictDiskCacheDir removes expired files and enforces maxFiles/maxBytes LRU limits", async () => {
  const { evictDiskCacheDir } = await import("@main/apis/musicbrainz");
  const dir = mkdtempSync(path.join(tmpdir(), "splayer-mb-cache-"));
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const files = [
      { name: "expired.json", size: 100, ageSec: 3600 },
      { name: "oldest.json", size: 400, ageSec: 300 },
      { name: "middle.json", size: 400, ageSec: 200 },
      { name: "newest.json", size: 400, ageSec: 100 },
    ];
    for (const file of files) {
      const fullPath = path.join(dir, file.name);
      writeFileSync(fullPath, "x".repeat(file.size));
      const ts = nowSec - file.ageSec;
      utimesSync(fullPath, ts, ts);
    }

    evictDiskCacheDir(dir, { maxFiles: 2, maxBytes: 850, ttlMs: 1000 * 1000 });
    assert.deepEqual(readdirSync(dir).sort(), ["middle.json", "newest.json"]);

    evictDiskCacheDir(dir, { maxFiles: 5, maxBytes: 500 });
    assert.deepEqual(readdirSync(dir).sort(), ["newest.json"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("on-demand MusicBrainz identification builds track diffs, applies overrides with MBIDs, and propagates MBIDs to ListenBrainz", async () => {
  const { setMusicBrainzRateLimitMsForTest } = await import("@main/apis/musicbrainz");
  setMusicBrainzRateLimitMsForTest(0);

  const database = await import("@main/database");
  const { identifyAlbumWithMusicBrainz, applyMusicBrainzIdentification } = await import(
    "@main/services/musicbrainzIdentify"
  );
  const { buildLocalTrackMbids } = await import("@main/services/listenbrainz");
  const { makeListenPayload } = await import("@main/services/listenbrainzChild");
  const { buildAtomCompatRoutes } = await import("@main/atom/compat/routes");

  const track1: UpsertTrack = {
    id: "mb-t1",
    title: "I. Allegro con brio",
    artists: [{ name: "Carlos Kleiber" }],
    album: { id: "alb-mb", name: "Beethoven: Symphonies Nos. 5 & 7" },
    duration: 441_000,
    path: "/music/kleiber/01.flac",
    codec: "flac",
    sampleRate: 96_000,
    bitsPerSample: 24,
    channels: 2,
    fileSize: 1024,
    mtime: 100,
    ctime: 100,
    track: 1,
    disc: 1,
  };
  const track2: UpsertTrack = {
    id: "mb-t2",
    title: "II. Andante con moto",
    artists: [{ name: "Carlos Kleiber" }],
    album: { id: "alb-mb", name: "Beethoven: Symphonies Nos. 5 & 7" },
    duration: 597_000,
    path: "/music/kleiber/02.flac",
    codec: "flac",
    sampleRate: 96_000,
    bitsPerSample: 24,
    channels: 2,
    fileSize: 1024,
    mtime: 100,
    ctime: 100,
    track: 2,
    disc: 1,
  };

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/ws/2/release/?")) {
      return new Response(
        JSON.stringify({
          releases: [
            {
              id: "11111111-1111-1111-1111-111111111111",
              score: 98,
              title: "Symphonies Nos. 5 & 7",
              date: "1995-03-01",
              country: "DE",
              "artist-credit": [
                { name: "Ludwig van Beethoven", joinphrase: "; " },
                { name: "Carlos Kleiber" },
              ],
              "label-info": [
                {
                  "catalog-number": "447 400-2",
                  label: { name: "Deutsche Grammophon" },
                },
              ],
              media: [{ "track-count": 2 }],
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/ws/2/release/11111111-1111-1111-1111-111111111111")) {
      return new Response(
        JSON.stringify({
          id: "11111111-1111-1111-1111-111111111111",
          title: "Symphonies Nos. 5 & 7",
          date: "1975",
          country: "DE",
          "artist-credit": [{ name: "Ludwig van Beethoven" }],
          "label-info": [
            {
              "catalog-number": "447 400-2",
              label: { name: "Deutsche Grammophon" },
            },
          ],
          media: [
            {
              position: 1,
              title: "Symphony No. 5",
              tracks: [
                {
                  position: 1,
                  title: "Symphony No. 5 in C minor, Op. 67: I. Allegro con brio",
                  length: 441_500,
                  recording: {
                    id: "22222222-2222-2222-2222-222222222222",
                    title: "Symphony No. 5 in C minor, Op. 67: I. Allegro con brio",
                    length: 441_500,
                    relations: [
                      { type: "conductor", artist: { name: "Carlos Kleiber" } },
                      { type: "orchestra", artist: { name: "Wiener Philharmoniker" } },
                      {
                        type: "performance",
                        work: {
                          id: "33333333-3333-3333-3333-333333333333",
                          title: "Symphony No. 5 in C minor, Op. 67",
                          relations: [
                            { type: "composer", artist: { name: "Ludwig van Beethoven" } },
                          ],
                        },
                      },
                    ],
                  },
                },
                {
                  position: 2,
                  title: "Symphony No. 5 in C minor, Op. 67: II. Andante con moto",
                  length: 597_000,
                  recording: {
                    id: "44444444-4444-4444-4444-444444444444",
                    title: "Symphony No. 5 in C minor, Op. 67: II. Andante con moto",
                    length: 597_000,
                    relations: [
                      { type: "conductor", artist: { name: "Carlos Kleiber" } },
                      { type: "orchestra", artist: { name: "Wiener Philharmoniker" } },
                      {
                        type: "performance",
                        work: {
                          id: "33333333-3333-3333-3333-333333333333",
                          title: "Symphony No. 5 in C minor, Op. 67",
                          relations: [
                            { type: "composer", artist: { name: "Ludwig van Beethoven" } },
                          ],
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  };

  try {
    database.initDatabase();
    database.upsertTracks([track1, track2]);
    database.rebuildClassicalIndexes();

    const albumId = database.getAlbumList()[0]!.id;
    const response = await identifyAlbumWithMusicBrainz(albumId, undefined, {
      fetchImpl: mockFetch,
    });
    assert.equal(response.albumId, albumId);
    assert.equal(response.candidates.length, 1);

    const candidate = response.candidates[0]!;
    assert.equal(candidate.mbReleaseId, "11111111-1111-1111-1111-111111111111");
    assert.equal(candidate.label, "Deutsche Grammophon");
    assert.equal(candidate.catalogNumber, "447 400-2");
    assert.equal(candidate.trackDiffs.length, 2);

    const diff1 = candidate.trackDiffs[0]!;
    assert.equal(diff1.trackId, "mb-t1");
    assert.equal(diff1.proposed.composer, "Ludwig van Beethoven");
    assert.equal(diff1.proposed.workTitle, "Symphony No. 5 in C minor, Op. 67");
    assert.equal(diff1.proposed.conductor, "Carlos Kleiber");
    assert.equal(diff1.proposed.ensemble, "Wiener Philharmoniker");
    assert.equal(diff1.proposed.discSubtitle, "Symphony No. 5");
    assert.equal(diff1.proposed.mbWorkId, "33333333-3333-3333-3333-333333333333");
    assert.equal(diff1.proposed.mbRecordingId, "22222222-2222-2222-2222-222222222222");
    assert.equal(diff1.proposed.mbReleaseId, "11111111-1111-1111-1111-111111111111");

    // 通过 HTTP 路由应用识别结果
    const app = buildAtomCompatRoutes();
    const applyRes = await app.request(`/library/albums/${albumId}/identify/apply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mbReleaseId: candidate.mbReleaseId,
        trackPatches: candidate.trackDiffs.map((diff) => ({
          trackId: diff.trackId,
          patch: diff.proposed,
        })),
        writeBackToFiles: false,
      }),
    });
    assert.equal(applyRes.status, 200);
    const applyBody = (await applyRes.json()) as {
      success: boolean;
      data: { overrideSaved: number; writtenFiles: number; skippedReadOnly: number };
    };
    assert.equal(applyBody.success, true);
    assert.deepEqual(applyBody.data, {
      updatedTracks: 2,
      overrideSaved: 2,
      writtenFiles: 0,
      skippedReadOnly: 0,
      errors: [],
    });

    // 验证 ListenBrainz MBID 透传
    const loadedTrack1 = database.getTracksByIds(["mb-t1"])[0]! as Track;
    const mbids = buildLocalTrackMbids(loadedTrack1);
    assert.deepEqual(mbids, {
      recordingMbid: "22222222-2222-2222-2222-222222222222",
      releaseMbid: "11111111-1111-1111-1111-111111111111",
      workMbids: ["33333333-3333-3333-3333-333333333333"],
    });

    const payload = makeListenPayload(
      {
        artistName: "Carlos Kleiber",
        trackName: loadedTrack1.title,
        releaseName: loadedTrack1.album?.name,
        durationMs: loadedTrack1.duration,
        trackNumber: 1,
        listenedAt: 1_700_000_000,
        ...mbids,
      },
      "2.0.0",
      false,
    );
    const additionalInfo = (
      payload.track_metadata as { additional_info: Record<string, unknown> }
    ).additional_info;
    assert.equal(additionalInfo.recording_mbid, "22222222-2222-2222-2222-222222222222");
    assert.equal(additionalInfo.release_mbid, "11111111-1111-1111-1111-111111111111");
    assert.deepEqual(additionalInfo.work_mbids, ["33333333-3333-3333-3333-333333333333"]);

    // 确认 service 直接调用也返回同样结构
    const directResult = await applyMusicBrainzIdentification(albumId, {
      mbReleaseId: candidate.mbReleaseId,
      trackPatches: [{ trackId: "mb-t1", patch: { recordingDate: "1974-04" } }],
      writeBackToFiles: false,
    });
    assert.equal(directResult.overrideSaved, 1);
    assert.equal(database.getTracksByIds(["mb-t1"])[0]!.recordingDate, "1974-04");
  } finally {
    setMusicBrainzRateLimitMsForTest(1050);
    database.closeDatabase();
  }
});
