import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import type { UpsertTrack } from "@main/database";
import { lookupComposerInfo } from "@main/utils/classicalGrouping";

test("Chinese full-name transliterations and unambiguous surnames merge cleanly without collapsing ambiguous surnames", () => {
  const cases: Array<[string, string]> = [
    ["路德维希・凡・贝多芬", "Ludwig van Beethoven"],
    ["路德维希·凡·贝多芬", "Ludwig van Beethoven"],
    ["贝多芬", "Ludwig van Beethoven"],
    ["古斯塔夫・马勒", "Gustav Mahler"],
    ["马勒", "Gustav Mahler"],
    ["约翰・塞巴斯蒂安・巴赫", "Johann Sebastian Bach"],
    ["弗雷德里克・肖邦", "Frédéric Chopin"],
    ["沃尔夫冈・阿马德乌斯・莫扎特", "Wolfgang Amadeus Mozart"],
    ["谢尔盖・拉赫玛尼诺夫", "Sergei Rachmaninoff"],
    ["理查・施特劳斯", "Richard Strauss"],
    ["约翰・施特劳斯", "Johann Strauss II"],
    ["谭盾", "Tan Dun"],
    ["Tan Dun", "Tan Dun"],
  ];

  for (const [input, expected] of cases) {
    const resolved = lookupComposerInfo(input);
    assert.ok(resolved, `expected canonical composer for ${input}`);
    assert.equal(resolved.name, expected, `mismatch for ${input}`);
  }

  // 歧义姓氏不得误合并到无关作曲家；已有明确词条（如克拉拉·舒曼）应准确指向自身而非罗伯特·舒曼
  assert.equal(lookupComposerInfo("克拉拉・舒曼")?.name, "Clara Schumann");
  assert.equal(lookupComposerInfo("卡尔・菲利普・埃马努埃尔・巴赫"), undefined);
  assert.equal(lookupComposerInfo("约瑟夫・施特劳斯"), undefined);
});

test("v12 -> v13 migration creates Phase 3 tables/columns and auto-rebuilds classical indexes to merge Chinese full-name composers", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-v12-v13-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const dbDir = path.join(dataDir, "database");
  mkdirSync(dbDir, { recursive: true });
  const dbPath = path.join(dbDir, "library.db");

  const legacy = new Database(dbPath);
  legacy.pragma("user_version = 12");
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
    CREATE TABLE playlist_tracks (
      playlist_id TEXT NOT NULL,
      track_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      added_at INTEGER NOT NULL,
      PRIMARY KEY (playlist_id, track_id)
    );
    CREATE TABLE play_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      track_id TEXT NOT NULL,
      source TEXT NOT NULL,
      title TEXT NOT NULL,
      artist_names TEXT NOT NULL,
      album_name TEXT NOT NULL DEFAULT '',
      album_id TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      listened_ms INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL
    );
    CREATE TABLE people (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      sort_name TEXT NOT NULL,
      period TEXT,
      birth_year INTEGER,
      death_year INTEGER
    );
    CREATE TABLE person_aliases (
      alias_normalized TEXT PRIMARY KEY,
      person_id TEXT NOT NULL
    );
    CREATE TABLE track_credits (
      track_id TEXT NOT NULL,
      person_id TEXT NOT NULL,
      role TEXT NOT NULL,
      instrument TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (track_id, person_id, role, instrument)
    );
    CREATE TABLE works (
      id TEXT PRIMARY KEY,
      composer_id TEXT,
      title TEXT NOT NULL,
      normalized_title TEXT NOT NULL,
      catalog_type TEXT,
      catalog_number TEXT,
      catalog_sort_key TEXT,
      form_genre TEXT,
      period TEXT,
      source TEXT NOT NULL DEFAULT 'tag'
    );
    CREATE TABLE work_recordings (
      id TEXT PRIMARY KEY,
      work_id TEXT NOT NULL,
      album_id TEXT NOT NULL,
      album_name TEXT NOT NULL,
      disc INTEGER NOT NULL DEFAULT 1,
      disc_subtitle TEXT,
      year INTEGER,
      recording_date TEXT,
      label TEXT,
      catalog_number TEXT,
      cover TEXT,
      track_count INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      format_summary TEXT,
      formats_json TEXT NOT NULL DEFAULT '[]',
      is_box_set INTEGER NOT NULL DEFAULT 0,
      conductors_json TEXT NOT NULL DEFAULT '[]',
      ensembles_json TEXT NOT NULL DEFAULT '[]',
      soloists_json TEXT NOT NULL DEFAULT '[]',
      track_ids_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE VIRTUAL TABLE library_fts USING fts5(
      track_id UNINDEXED,
      title,
      work_title,
      catalog_number,
      composer_names,
      performer_names,
      album_title,
      disc_subtitle,
      label,
      tokenize='unicode61 remove_diacritics 2'
    );
  `);

  const insertTrack = legacy.prepare(`
    INSERT INTO tracks (
      id, path, title, track, disc, artists, album, duration, codec, sample_rate,
      bits_per_sample, channels, file_size, scanned_at, composer, work_title,
      conductor, ensemble, genre
    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, 'flac', 96000, 24, 2, 1024, 100, ?, ?, ?, ?, 'Classical')
  `);
  insertTrack.run(
    "b-1",
    "/music/beethoven/5-kleiber.flac",
    "I. Allegro con brio",
    1,
    JSON.stringify([{ name: "Carlos Kleiber" }]),
    JSON.stringify({ id: "alb-b5-1", name: "Beethoven: Symphony No. 5" }),
    440_000,
    "Ludwig van Beethoven",
    "Symphony No. 5 in C minor, Op. 67",
    "Carlos Kleiber",
    "Wiener Philharmoniker",
  );
  insertTrack.run(
    "b-2",
    "/music/beethoven/5-karajan.flac",
    "I. Allegro con brio",
    1,
    JSON.stringify([{ name: "Herbert von Karajan" }]),
    JSON.stringify({ id: "alb-b5-2", name: "贝多芬第五交响曲" }),
    450_000,
    "路德维希・凡・贝多芬",
    "Symphony No. 5 in C minor, Op. 67",
    "Herbert von Karajan",
    "Berliner Philharmoniker",
  );

  // 模拟 v12 未合并的两个重复作曲家记录
  legacy
    .prepare(
      "INSERT INTO people (id, name, normalized_name, sort_name) VALUES (?, ?, ?, ?)",
    )
    .run("person:beethoven", "Ludwig van Beethoven", "ludwig van beethoven", "Beethoven, Ludwig van");
  legacy
    .prepare(
      "INSERT INTO people (id, name, normalized_name, sort_name) VALUES (?, ?, ?, ?)",
    )
    .run("person:zh-beethoven", "路德维希・凡・贝多芬", "路德维希・凡・贝多芬", "路德维希・凡・贝多芬");
  legacy
    .prepare(
      "INSERT INTO track_credits (track_id, person_id, role, instrument, position) VALUES (?, ?, 'composer', '', 0)",
    )
    .run("b-1", "person:beethoven");
  legacy
    .prepare(
      "INSERT INTO track_credits (track_id, person_id, role, instrument, position) VALUES (?, ?, 'composer', '', 0)",
    )
    .run("b-2", "person:zh-beethoven");
  legacy.close();

  const database = await import("./index");
  const { DATABASE_SCHEMA_VERSION } = await import("./migration");
  try {
    database.initDatabase();
    const db = database.getDb();
    assert.equal(db.pragma("user_version", { simple: true }), DATABASE_SCHEMA_VERSION);

    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((row) => row.name);
    assert.ok(tables.includes("metadata_overrides"));
    assert.ok(tables.includes("library_favorites"));

    const playlistCols = (
      db.prepare("PRAGMA table_info(playlist_tracks)").all() as { name: string }[]
    ).map((row) => row.name);
    assert.ok(playlistCols.includes("group_id"));

    const historyCols = (
      db.prepare("PRAGMA table_info(play_history)").all() as { name: string }[]
    ).map((row) => row.name);
    for (const col of ["work_id", "recording_id", "composer", "conductor", "completed"]) {
      assert.ok(historyCols.includes(col), `missing play_history.${col}`);
    }

    const composers = database.getComposers();
    assert.equal(composers.length, 1);
    assert.equal(composers[0]!.name, "Ludwig van Beethoven");
    assert.equal(composers[0]!.trackCount, 2);

    const works = database.getWorks();
    assert.equal(works.length, 1);
    assert.equal(works[0]!.recordingCount, 2);
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("metadata_overrides batch edit, rescan persistence, read-only skipping, reset, audit, and HTTP routes", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-overrides-"));
  const musicDir = mkdtempSync(path.join(tmpdir(), "splayer-overrides-music-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const readonlyFile = path.join(musicDir, "readonly.flac");
  writeFileSync(readonlyFile, "not-a-real-flac");
  chmodSync(readonlyFile, 0o444);

  const database = await import("./index");
  const { buildAtomCompatRoutes } = await import("@main/atom/compat/routes");

  const makeUpsert = (overrides: Partial<UpsertTrack> & { id: string; path: string }): UpsertTrack => ({
    title: "Track",
    artists: [{ name: "Unknown" }],
    album: { id: "alb-1", name: "Album 1" },
    duration: 300_000,
    codec: "flac",
    sampleRate: 96_000,
    bitsPerSample: 24,
    channels: 2,
    fileSize: 1024,
    mtime: 100,
    ctime: 100,
    track: 1,
    disc: 1,
    ...overrides,
  });

  try {
    database.initDatabase();
    const tNormal = makeUpsert({
      id: "t-normal",
      title: "Allegro",
      path: readonlyFile,
      album: { id: "alb-missing", name: "Untagged Symphony" },
      artists: [],
    });
    const tCue = makeUpsert({
      id: "t-cue",
      title: "Symphony No. 9 - I. Allegro ma non troppo",
      path: path.join(musicDir, "beethoven.cue#1"),
      cuePath: path.join(musicDir, "beethoven.cue"),
      cueAudioPath: path.join(musicDir, "beethoven.flac"),
      cueStartMs: 0,
      cueEndMs: 900_000,
      album: { id: "alb-cue", name: "Beethoven 9 (CUE)" },
      composer: "Ludwig van Beethoven",
      artists: [{ name: "Wilhelm Furtwängler" }],
      genre: "Classical",
    });
    const tCue2 = makeUpsert({
      id: "t-cue-2",
      title: "Symphony No. 9 - II. Molto vivace",
      path: path.join(musicDir, "beethoven.cue#2"),
      cuePath: path.join(musicDir, "beethoven.cue"),
      cueAudioPath: path.join(musicDir, "beethoven.flac"),
      cueStartMs: 900_000,
      cueEndMs: 1_600_000,
      track: 2,
      album: { id: "alb-cue", name: "Beethoven 9 (CUE)" },
      composer: "Ludwig van Beethoven",
      artists: [{ name: "Wilhelm Furtwängler" }],
      genre: "Classical",
    });
    const tSacd = makeUpsert({
      id: "t-sacd",
      title: "Nocturne in E-flat",
      path: `${path.join(musicDir, "chopin.iso")}|Track01`,
      codec: "dsd64",
      sampleRate: 2_822_400,
      bitsPerSample: 1,
      album: { id: "alb-sacd", name: "Chopin SACD" },
      composer: "Frédéric Chopin",
      workTitle: "Nocturnes, Op. 9",
      artists: [{ name: "Arthur Rubinstein" }],
    });

    database.upsertTracks([tNormal, tCue, tCue2, tSacd]);
    database.rebuildClassicalIndexes();

    const app = buildAtomCompatRoutes();

    // 1. 巡检接口：检测缺作曲家/作品/演绎者、启发式推断与只读来源标记
    const auditRes = await app.request("/library/audit/missing-metadata?issue=all");
    assert.equal(auditRes.status, 200);
    const auditBody = (await auditRes.json()) as {
      data: {
        summary: {
          totalTracks: number;
          missingAny: number;
          completeTracks: number;
          autoGroupedTracks: number;
          missingComposer: number;
          missingWork: number;
          missingPerformer: number;
          heuristicOnly: number;
          overriddenTracks: number;
        };
        albums: Array<{
          albumId: string;
          issues: string[];
          isReadOnlySource: boolean;
        }>;
      };
    };
    assert.equal(auditBody.data.summary.totalTracks, 4);
    assert.equal(auditBody.data.summary.missingAny, 1);
    assert.equal(auditBody.data.summary.autoGroupedTracks, 2);
    assert.equal(auditBody.data.summary.completeTracks, 1);
    assert.equal(
      auditBody.data.summary.completeTracks +
        auditBody.data.summary.autoGroupedTracks +
        auditBody.data.summary.missingAny,
      auditBody.data.summary.totalTracks,
    );
    assert.equal(auditBody.data.summary.missingComposer, 1);
    assert.equal(auditBody.data.summary.missingWork, 1);
    assert.equal(auditBody.data.summary.missingPerformer, 1);
    assert.equal(auditBody.data.summary.heuristicOnly, 2);
    assert.equal(auditBody.data.summary.overriddenTracks, 0);

    const cueAlbum = database.getAlbumList().find((a) => a.name === "Beethoven 9 (CUE)");
    assert.ok(cueAlbum);
    const cueAudit = auditBody.data.albums.find((item) => item.albumId === cueAlbum.id);
    assert.ok(cueAudit);
    assert.equal(cueAudit.isReadOnlySource, true);
    assert.ok(cueAudit.issues.includes("heuristic_only"));

    const missingAnyRes = await app.request("/library/audit/missing-metadata?issue=missing_any");
    const missingAnyBody = (await missingAnyRes.json()) as {
      data: { albums: Array<{ albumId: string; issues: string[] }> };
    };
    assert.ok(!missingAnyBody.data.albums.some((item) => item.albumId === cueAlbum.id));
    assert.ok(missingAnyBody.data.albums.every((item) => !item.issues.includes("heuristic_only")));

    const heuristicRes = await app.request("/library/audit/missing-metadata?issue=heuristic_only");
    const heuristicBody = (await heuristicRes.json()) as {
      data: { albums: Array<{ albumId: string }> };
    };
    assert.deepEqual(
      heuristicBody.data.albums.map((item) => item.albumId),
      [cueAlbum.id],
    );

    // 2. 默认安全模式批量编辑覆盖层（不改原文件）
    const editRes = await app.request("/library/metadata/batch-edit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        trackIds: ["t-normal"],
        patch: {
          composer: "古斯塔夫・马勒",
          workTitle: "Symphony No. 5 in C-sharp minor",
          movementTitle: "I. Trauermarsch",
          movementNumber: 1,
          movementTotal: 5,
          conductor: "Claudio Abbado",
          ensemble: "Lucerne Festival Orchestra",
          performers: ["Reinhold Friedrich"],
          label: "Deutsche Grammophon",
          catalogNumber: "477 5082",
          recordingDate: "2004-08",
          discSubtitle: "CD 1",
          mbWorkId: "mb-work-mahler-5",
          mbRecordingId: "mb-rec-mahler-5-1",
          mbReleaseId: "mb-rel-mahler-5",
        },
        writeBackToFiles: false,
      }),
    });
    assert.equal(editRes.status, 200);
    const editBody = (await editRes.json()) as {
      data: { overrideSaved: number; writtenFiles: number; skippedReadOnly: number };
    };
    assert.deepEqual(editBody.data, {
      updatedTracks: 1,
      overrideSaved: 1,
      writtenFiles: 0,
      skippedReadOnly: 0,
      errors: [],
    });

    const loaded = database.getTracksByIds(["t-normal"])[0]!;
    assert.equal(loaded.composer, "古斯塔夫・马勒");
    assert.equal(loaded.workTitle, "Symphony No. 5 in C-sharp minor");
    assert.equal(loaded.conductor, "Claudio Abbado");
    assert.equal(loaded.ensemble, "Lucerne Festival Orchestra");
    assert.equal(loaded.label, "Deutsche Grammophon");

    const classicalMeta = database.getTrackClassicalMeta("t-normal");
    assert.ok(classicalMeta);
    assert.equal(classicalMeta.mbWorkId, "mb-work-mahler-5");
    assert.equal(classicalMeta.mbRecordingId, "mb-rec-mahler-5-1");
    assert.equal(classicalMeta.mbReleaseId, "mb-rel-mahler-5");
    assert.deepEqual(classicalMeta.performers, ["Reinhold Friedrich"]);

    assert.ok(database.getComposers().some((c) => c.name === "Gustav Mahler"));
    assert.ok(database.searchTracks("Abbado").some((t) => t.id === "t-normal"));

    // 3. 模拟增量/全量重扫覆盖原始 tracks 行后，非破坏性覆盖层依然保持生效
    database.upsertTracks([{ ...tNormal, mtime: 200 }]);
    database.rebuildClassicalIndexes();
    const afterRescan = database.getTracksByIds(["t-normal"])[0]!;
    assert.equal(afterRescan.composer, "古斯塔夫・马勒");
    assert.equal(afterRescan.workTitle, "Symphony No. 5 in C-sharp minor");
    assert.equal(afterRescan.conductor, "Claudio Abbado");

    // 4. 显式开启写回时，只读文件 / CUE / SACD ISO 安全跳过并统计 skippedReadOnly
    const writeBackRes = await app.request("/library/metadata/batch-edit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        trackIds: ["t-normal", "t-cue", "t-sacd"],
        patch: { conductor: "Claudio Abbado" },
        writeBackToFiles: true,
      }),
    });
    assert.equal(writeBackRes.status, 200);
    const writeBackBody = (await writeBackRes.json()) as {
      data: { overrideSaved: number; writtenFiles: number; skippedReadOnly: number };
    };
    assert.deepEqual(writeBackBody.data, {
      updatedTracks: 3,
      overrideSaved: 3,
      writtenFiles: 0,
      skippedReadOnly: 3,
      errors: [],
    });

    // 5. 重置单曲覆盖层恢复原始扫描元数据
    const resetRes = await app.request("/library/metadata/overrides/t-normal", {
      method: "DELETE",
    });
    assert.equal(resetRes.status, 200);
    const resetBody = (await resetRes.json()) as {
      success: boolean;
      data: { removed: boolean };
    };
    assert.equal(resetBody.success, true);
    assert.equal(resetBody.data.removed, true);

    const reverted = database.getTracksByIds(["t-normal"])[0]!;
    assert.equal(reverted.composer, undefined);
    assert.equal(reverted.workTitle, undefined);
    assert.equal(reverted.conductor, undefined);
  } finally {
    chmodSync(readonlyFile, 0o644);
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(musicDir, { recursive: true, force: true });
  }
});
