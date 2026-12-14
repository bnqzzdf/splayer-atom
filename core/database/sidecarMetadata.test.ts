import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import type { AtomSidecarMetadata } from "@shared/types/library";
import type { UpsertTrack } from "./queries";

const isolatedDataDir = mkdtempSync(path.join(tmpdir(), "splayer-p4-suite-"));
const originalDataDir = process.env.ATOM_DATA_DIR;
process.env.ATOM_DATA_DIR = isolatedDataDir;

test.after(() => {
  if (originalDataDir === undefined) delete process.env.ATOM_DATA_DIR;
  else process.env.ATOM_DATA_DIR = originalDataDir;
  rmSync(isolatedDataDir, { recursive: true, force: true });
});

test("v13 -> v14 migration creates box_sets & sidecar_metadata tables and auto-rebuilds classical indexes", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-v13-v14-"));
  const prev = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const dbDir = path.join(dataDir, "database");
  mkdirSync(dbDir, { recursive: true });
  const dbPath = path.join(dbDir, "library.db");

  const legacy = new Database(dbPath);
  legacy.pragma("user_version = 13");
  legacy.exec(`
    CREATE TABLE tracks (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL UNIQUE,
      cue_path TEXT,
      cue_audio_path TEXT,
      cue_start_ms INTEGER,
      cue_end_ms INTEGER,
      cue_start_frame75 INTEGER,
      cue_end_frame75 INTEGER,
      title TEXT NOT NULL,
      track INTEGER,
      disc INTEGER,
      artists TEXT NOT NULL DEFAULT '[]',
      album TEXT,
      duration INTEGER NOT NULL,
      cover TEXT,
      codec TEXT,
      sample_rate INTEGER,
      bit_rate INTEGER,
      channels INTEGER,
      bits_per_sample INTEGER,
      file_size INTEGER NOT NULL,
      file_mtime INTEGER,
      file_ctime INTEGER,
      scanned_at INTEGER NOT NULL,
      composer TEXT,
      work_id TEXT,
      work_title TEXT,
      movement_title TEXT,
      movement_number INTEGER,
      movement_total INTEGER,
      conductor TEXT,
      ensemble TEXT,
      performers_json TEXT,
      disc_subtitle TEXT,
      label TEXT,
      catalog_number TEXT,
      recording_date TEXT,
      genre TEXT,
      metadata_version INTEGER NOT NULL DEFAULT 2,
      classical_extra_json TEXT
    );
    CREATE TABLE lyric_match_cache (
      fingerprint TEXT NOT NULL,
      platform TEXT NOT NULL,
      platform_id TEXT NOT NULL,
      extra TEXT,
      matched_at INTEGER NOT NULL,
      PRIMARY KEY (fingerprint, platform)
    );
  `);
  legacy
    .prepare(
      `INSERT INTO tracks
        (id, path, title, track, disc, artists, album, duration, codec, sample_rate, bits_per_sample, channels, file_size, scanned_at, composer, genre)
       VALUES (?, ?, ?, 1, 1, ?, ?, 480000, 'flac', 96000, 24, 2, 1024, 100, ?, 'Classical')`,
    )
    .run(
      "ov-1",
      "/music/Beethoven/Coriolan.flac",
      "Coriolan Overture, Op. 62",
      JSON.stringify([{ name: "Alfred Brendel, Vienna Philharmonic & Sir Simon Rattle" }]),
      JSON.stringify({ name: "Beethoven: Overtures" }),
      "Ludwig van Beethoven & Johann Friedrich Rochlitz",
    );
  legacy.close();

  const { DATABASE_SCHEMA_VERSION, migrate } = await import("./migration");
  const migrated = new Database(dbPath);
  const res = migrate(migrated);
  assert.equal(res.previousVersion, 13);
  assert.equal(res.currentVersion, DATABASE_SCHEMA_VERSION);
  assert.equal(migrated.pragma("user_version", { simple: true }), DATABASE_SCHEMA_VERSION);
  const tables = (
    migrated.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
      name: string;
    }[]
  ).map((r) => r.name);
  for (const tbl of ["box_sets", "box_set_discs", "box_set_overrides", "sidecar_metadata"]) {
    assert.ok(tables.includes(tbl), `expected table ${tbl}`);
  }
  migrated.close();

  if (prev === undefined) delete process.env.ATOM_DATA_DIR;
  else process.env.ATOM_DATA_DIR = prev;
  rmSync(dataDir, { recursive: true, force: true });
});

test("sidecar precedence (override > sidecar > tags), export/import routes, box set routes, credit splitting, and EIO telemetry", async () => {
  const musicDir = mkdtempSync(path.join(tmpdir(), "splayer-p4-music-"));
  const boxDir = path.join(musicDir, "Beethoven 2020 Complete (10 CDs)");
  const disc1Dir = path.join(boxDir, "01 - Overtures");
  const disc2Dir = path.join(boxDir, "02 - Symphonies");
  const disc3Dir = path.join(boxDir, "03 - Concertos");
  mkdirSync(disc1Dir, { recursive: true });
  mkdirSync(disc2Dir, { recursive: true });
  mkdirSync(disc3Dir, { recursive: true });

  const track1Path = path.join(disc1Dir, "01-coriolan.flac");
  const track2Path = path.join(disc2Dir, "01-sym5.flac");
  const track3Path = path.join(disc3Dir, "01-conc5.flac");
  writeFileSync(track1Path, "audio");
  writeFileSync(track2Path, "audio");
  writeFileSync(track3Path, "audio");

  // 写入只读便携侧车 atom-metadata.json 到第一碟目录
  const sidecarOnDisk: AtomSidecarMetadata = {
    version: 1,
    album: {
      label: "Sidecar DG",
      catalogNumber: "SC-001",
      recordingDate: "1977-05",
    },
    tracks: [
      {
        match: { fileName: "01-coriolan.flac" },
        patch: {
          composer: "Ludwig van Beethoven",
          workTitle: "Coriolan Overture, Op. 62",
          conductor: "Karl Böhm",
          ensemble: "Wiener Philharmoniker",
        },
      },
    ],
  };
  writeFileSync(path.join(disc1Dir, "atom-metadata.json"), JSON.stringify(sidecarOnDisk), "utf8");

  const database = await import("./index");
  const { buildAtomCompatRoutes } = await import("@main/atom/compat/routes");
  const {
    isIoReadError,
    recordScanIoError,
    resetScanIoErrorsForTest,
    syncSidecarMetadataForDirs,
  } = await import("@main/services/scanner");

  const makeUpsert = (overrides: Partial<UpsertTrack> & { id: string; path: string }): UpsertTrack => ({
    title: "Track",
    artists: [{ name: "Unknown" }],
    album: { name: "Album" },
    duration: 420_000,
    codec: "flac",
    sampleRate: 96_000,
    bitsPerSample: 24,
    channels: 2,
    fileSize: 2048,
    mtime: 100,
    ctime: 100,
    track: 1,
    disc: 1,
    ...overrides,
  });

  try {
    database.initDatabase();
    resetScanIoErrorsForTest();

    database.upsertTracks([
      makeUpsert({
        id: "p4-t1",
        path: track1Path,
        title: "Coriolan Overture, Op. 62",
        artists: [{ name: "Alfred Brendel, Vienna Philharmonic & Sir Simon Rattle" }],
        album: { name: "Beethoven 2020 – Overtures" },
        label: "Embedded Label",
        genre: "Classical",
      }),
      makeUpsert({
        id: "p4-t2",
        path: track2Path,
        title: "Symphony No. 5 in C minor, Op. 67: I. Allegro con brio",
        artists: [{ name: "Alfons Kontarsky, Aloys Kontarsky, 维也纳爱乐 & 卡尔・伯姆" }],
        album: { name: "Beethoven 2020 – Symphonies" },
        composer: "Ludwig van Beethoven & Johann Friedrich Rochlitz",
        genre: "Classical",
      }),
      makeUpsert({
        id: "p4-t3",
        path: track3Path,
        title: "Piano Concerto No. 5 in E-flat Major, Op. 73: I. Allegro",
        artists: [{ name: "Maurizio Pollini" }],
        album: { name: "Beethoven 2020 – Concertos" },
        composer: "Ludwig van Beethoven",
        conductor: "Karl Böhm",
        ensemble: "Wiener Philharmoniker",
        genre: "Classical",
      }),
    ]);

    // 1. 只读扫描发现 atom-metadata.json
    const changed = await syncSidecarMetadataForDirs([musicDir]);
    assert.equal(changed, true);
    database.rebuildClassicalIndexes();

    // 验证 sidecar 覆盖内嵌标签
    const fromSidecar = database.getTracksByIds(["p4-t1"])[0]!;
    assert.equal(fromSidecar.label, "Sidecar DG");
    assert.equal(fromSidecar.conductor, "Karl Böhm");
    assert.equal(fromSidecar.ensemble, "Wiener Philharmoniker");

    // 2. 验证智能演职员拆分 & 指挥/乐团自动分类
    const performers = database.getPerformers();
    const rattle = performers.find((p) => p.name === "Simon Rattle");
    assert.ok(rattle, "expected Simon Rattle split out from compound credit");
    assert.equal(rattle.primaryRole, "conductor");
    const bohm = performers.find((p) => p.name === "Karl Böhm");
    assert.ok(bohm, "expected 卡尔・伯姆 merged with Karl Böhm");
    assert.equal(bohm.primaryRole, "conductor");
    const vpoZh = performers.find((p) => p.name === "维也纳爱乐");
    assert.ok(vpoZh, "expected 维也纳爱乐 split out");
    assert.equal(vpoZh.primaryRole, "orchestra");
    assert.ok(
      !performers.some((p) => p.name.includes("Alfred Brendel, Vienna Philharmonic")),
      "compound credit string must not pollute performers table",
    );

    // 3. 验证用户覆盖层 > sidecar > 内嵌标签的确定性优先级
    database.saveTrackOverrides([{ trackId: "p4-t1", patch: { label: "User Override DG" } }]);
    assert.equal(database.getTracksByIds(["p4-t1"])[0]!.label, "User Override DG");
    assert.equal(database.getTracksByIds(["p4-t1"])[0]!.conductor, "Karl Böhm");
    // 删除用户覆盖后回落到 sidecar
    database.deleteTrackOverride("p4-t1");
    assert.equal(database.getTracksByIds(["p4-t1"])[0]!.label, "Sidecar DG");

    const app = buildAtomCompatRoutes();

    // 4. 验证导出与导入侧车 JSON HTTP 路由
    const album1 = database.getAlbumList().find((a) => a.name === "Beethoven 2020 – Overtures");
    assert.ok(album1);
    assert.ok(album1.boxSetId, "album1 should carry boxSetId");
    assert.equal(album1.boxSetDiscOrder, 1);

    const exportRes = await app.request(`/library/albums/${album1.id}/sidecar-export`);
    assert.equal(exportRes.status, 200);
    const exportBody = (await exportRes.json()) as { data: AtomSidecarMetadata };
    assert.equal(exportBody.data.version, 1);
    assert.equal(exportBody.data.album?.label, "Sidecar DG");
    assert.equal(exportBody.data.tracks.length, 1);

    const importRes = await app.request(`/library/albums/${album1.id}/sidecar-import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sidecar: {
          version: 1,
          album: { label: "Imported Decca" },
          tracks: [
            { match: { disc: 1, track: 1 }, patch: { recordingDate: "1981-09" } },
            { match: { fileName: "non-existent.flac" }, patch: { conductor: "Nobody" } },
          ],
        },
      }),
    });
    assert.equal(importRes.status, 200);
    const importBody = (await importRes.json()) as {
      success: boolean;
      data: { matchedTracks: number; unmatchedEntries: number; overrideSaved: number };
    };
    assert.equal(importBody.success, true);
    assert.deepEqual(importBody.data, {
      matchedTracks: 1,
      unmatchedEntries: 1,
      overrideSaved: 1,
    });
    assert.equal(database.getTracksByIds(["p4-t1"])[0]!.label, "Imported Decca");
    assert.equal(database.getTracksByIds(["p4-t1"])[0]!.recordingDate, "1981-09");

    // 5. 验证 Box Sets HTTP 路由、折叠专辑与重命名/解散覆盖
    const boxesRes = await app.request("/library/box-sets");
    assert.equal(boxesRes.status, 200);
    const boxesBody = (await boxesRes.json()) as {
      data: Array<{ id: string; title: string; discCount: number; rootDir: string }>;
    };
    assert.equal(boxesBody.data.length, 1);
    const box = boxesBody.data[0]!;
    assert.equal(box.discCount, 3);

    const boxDetailRes = await app.request(`/library/box-sets/${box.id}`);
    assert.equal(boxDetailRes.status, 200);
    const boxDetailBody = (await boxDetailRes.json()) as {
      data: { discs: Array<{ albumId: string }>; works: Array<{ workId: string }> };
    };
    assert.equal(boxDetailBody.data.discs.length, 3);
    assert.ok(boxDetailBody.data.works.length >= 2);

    // collapseBoxSets=true 折叠套装内单碟
    const collapsedRes = await app.request("/library/albums?collapseBoxSets=true");
    assert.equal(collapsedRes.status, 200);
    const collapsedBody = (await collapsedRes.json()) as { data: unknown[] };
    assert.equal(collapsedBody.data.length, 0);

    // 重命名套装（使用与 BoxSetDetail.vue 一致的 { rootDir, albumIds } 载荷）
    const renameRes = await app.request("/library/box-sets/override", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        rootDir: box.rootDir,
        albumIds: boxDetailBody.data.discs.map((d) => d.albumId),
        action: "rename",
        title: "Beethoven 2020 (Renamed)",
      }),
    });
    assert.equal(renameRes.status, 200);
    const renameBody = (await renameRes.json()) as { data: Array<{ title: string }> };
    assert.equal(renameBody.data[0]!.title, "Beethoven 2020 (Renamed)");

    // 解散套装后单碟回归专辑列表
    const dissolveRes = await app.request("/library/box-sets/override", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        rootDir: box.rootDir,
        albumIds: boxDetailBody.data.discs.map((d) => d.albumId),
        action: "exclude",
      }),
    });
    assert.equal(dissolveRes.status, 200);
    const dissolveBody = (await dissolveRes.json()) as { data: unknown[] };
    assert.equal(dissolveBody.data.length, 0);
    const afterDissolveAlbums = (await (
      await app.request("/library/albums?collapseBoxSets=true")
    ).json()) as { data: unknown[] };
    assert.equal(afterDissolveAlbums.data.length, 3);

    // 6. 验证磁盘 EIO 遥测与 metadata-status 上报
    const eioErr = Object.assign(new Error("EIO: i/o error, read"), { code: "EIO", errno: -5 });
    assert.equal(isIoReadError(eioErr), true);
    assert.equal(isIoReadError(Object.assign(new Error("ENOENT"), { code: "ENOENT" })), false);
    for (let i = 0; i < 12; i++) {
      recordScanIoError(`/mnt/disk/bad-${i}.flac`, eioErr);
    }
    const statusRes = await app.request("/library/metadata-status");
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as {
      data: { lastScanIoErrors?: number; lastScanIoErrorSamples?: string[] };
    };
    assert.equal(statusBody.data.lastScanIoErrors, 12);
    assert.equal(statusBody.data.lastScanIoErrorSamples?.length, 10);
  } finally {
    resetScanIoErrorsForTest();
    database.closeDatabase();
    rmSync(musicDir, { recursive: true, force: true });
  }
});
