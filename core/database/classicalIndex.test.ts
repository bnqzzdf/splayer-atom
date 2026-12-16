import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import type {
  AlbumClassicalDetail,
  AlbumSummary,
  ComposerDetail,
  ComposerSummary,
  LibraryFacets,
  PerformerDetail,
  PerformerSummary,
  WorkDetail,
  WorkSummary,
} from "@shared/types/library";
import type { Track } from "@shared/types/player";

test("v11 -> v12 migration auto-backfills people, works, work_recordings, and library_fts", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-v11-v12-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const dbDir = path.join(dataDir, "database");
  mkdirSync(dbDir, { recursive: true });
  const dbFile = path.join(dbDir, "library.db");

  const legacy = new Database(dbFile);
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
      metadata_version INTEGER NOT NULL DEFAULT 1,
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
    PRAGMA user_version = 11;
  `);
  legacy
    .prepare(
      `INSERT INTO tracks
        (id, path, title, track, disc, artists, album, duration, codec, sample_rate, bits_per_sample, channels, file_size, scanned_at,
         composer, work_title, conductor, ensemble, label, recording_date, genre)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      "legacy-1",
      "/music/Mozart/01.flac",
      "I. Molto allegro",
      1,
      1,
      JSON.stringify([{ name: "Karl Böhm" }]),
      JSON.stringify({ name: "Mozart: Symphonies" }),
      450_000,
      "flac",
      96_000,
      24,
      2,
      100,
      1,
      "莫扎特",
      "Symphony No. 40 in G minor, K. 550",
      "Karl Böhm",
      "Berliner Philharmoniker",
      "Deutsche Grammophon",
      "1962-05-01",
      "Classical",
    );
  legacy.close();

  const database = await import("./index");
  const { DATABASE_SCHEMA_VERSION } = await import("./migration");
  try {
    database.initDatabase();
    assert.equal(database.getDb().pragma("user_version", { simple: true }), DATABASE_SCHEMA_VERSION);
    const composers = database.getComposers();
    assert.equal(composers.length, 1);
    assert.equal(composers[0]!.name, "Wolfgang Amadeus Mozart");
    assert.equal(composers[0]!.period, "Classical");
    assert.equal(database.getWorks().length, 1);
    assert.deepEqual(database.searchTrackIdsViaFts("KV 550"), ["legacy-1"]);
    assert.deepEqual(database.searchTrackIdsViaFts("bohm"), ["legacy-1"]);
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("classical indexing merges multilingual composers, cross-album & box-set works, separates roles, and powers facets & HTTP routes", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-classical-p2-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const database = await import("./index");
  const { createLocalAlbumId } = await import("@main/utils/localAlbum");
  const { buildAtomCompatRoutes } = await import("@main/atom/compat/routes");

  try {
    database.initDatabase();

    const karajanAlbumId = createLocalAlbumId("Beethoven: Symphony No. 9", "/music/Karajan/01.dsf");
    const boxAlbumId = createLocalAlbumId("Beethoven Complete Box", "/music/Box/CD1/01.flac");
    const quartetsAlbumId = createLocalAlbumId("Razumovsky Quartets", "/music/Quartets/01.flac");
    const dvorakAlbumId = createLocalAlbumId("Dvorak Cello Concerto", "/music/Dvorak/01.flac");

    database.upsertTracks([
      // 录音 1：独立 SACD/DSD 专辑（中文作曲家别名）
      {
        id: "b9-k-1",
        path: "/music/Karajan/01.dsf",
        title: "I. Allegro ma non troppo",
        track: 1,
        disc: 1,
        artists: [{ name: "Herbert von Karajan" }, { name: "Berliner Philharmoniker" }],
        album: { id: karajanAlbumId, name: "Beethoven: Symphony No. 9", year: 1963 },
        duration: 900_000,
        codec: "dsd_dsf",
        sampleRate: 2_822_400,
        bitRate: 5_644_800,
        channels: 2,
        bitsPerSample: 1,
        fileSize: 500,
        mtime: 10,
        ctime: 10,
        composer: "贝多芬",
        workTitle: "Symphony No. 9 in D minor, Op. 125",
        conductor: "Herbert von Karajan",
        ensemble: "Berliner Philharmoniker",
        performers: ["Gundula Janowitz (soprano)"],
        label: "Deutsche Grammophon",
        recordingDate: "1962-10-15",
        genre: "Classical",
      },
      {
        id: "b9-k-2",
        path: "/music/Karajan/02.dsf",
        title: "II. Molto vivace",
        track: 2,
        disc: 1,
        artists: [{ name: "Herbert von Karajan" }, { name: "Berliner Philharmoniker" }],
        album: { id: karajanAlbumId, name: "Beethoven: Symphony No. 9", year: 1963 },
        duration: 620_000,
        codec: "dsd_dsf",
        sampleRate: 2_822_400,
        bitRate: 5_644_800,
        channels: 2,
        bitsPerSample: 1,
        fileSize: 400,
        mtime: 10,
        ctime: 10,
        composer: "Ludwig van Beethoven",
        workTitle: "Symphony No. 9 in D minor, Op. 125",
        conductor: "Herbert von Karajan",
        ensemble: "Berliner Philharmoniker",
        label: "Deutsche Grammophon",
        recordingDate: "1962-10-15",
        genre: "Classical",
      },
      // 录音 2：4-CD 盒装内同一部 Op. 125（日文作曲家别名 + 德文标题）
      {
        id: "b9-f-1",
        path: "/music/Box/CD1/01.flac",
        title: "I. Allegro ma non troppo",
        track: 1,
        disc: 1,
        artists: [{ name: "Wilhelm Furtwängler" }, { name: "Bayreuth Festival Orchestra" }],
        album: { id: boxAlbumId, name: "Beethoven Complete Box", year: 1951 },
        duration: 1_050_000,
        codec: "flac",
        sampleRate: 96_000,
        bitRate: 2_800_000,
        channels: 2,
        bitsPerSample: 24,
        fileSize: 300,
        mtime: 10,
        ctime: 10,
        composer: "ベートーヴェン",
        workTitle: "Sinfonie Nr. 9 d-Moll, Op. 125",
        conductor: "Wilhelm Furtwängler",
        ensemble: "Bayreuth Festival Orchestra",
        discSubtitle: "CD 1: Ninth Symphony (Bayreuth 1951)",
        label: "EMI Classics",
        recordingDate: "1951-07-29",
        genre: "Classical",
      },
      {
        id: "box-d2",
        path: "/music/Box/CD2/01.flac",
        title: "Overture",
        track: 1,
        disc: 2,
        artists: [{ name: "Wilhelm Furtwängler" }],
        album: { id: boxAlbumId, name: "Beethoven Complete Box", year: 1951 },
        duration: 400_000,
        codec: "flac",
        sampleRate: 44_100,
        bitRate: 900_000,
        channels: 2,
        bitsPerSample: 16,
        fileSize: 200,
        mtime: 10,
        ctime: 10,
        composer: "Beethoven, Ludwig van",
        label: "EMI Classics",
        recordingDate: "1951-07-29",
        genre: "Classical",
      },
      {
        id: "box-d3",
        path: "/music/Box/CD3/01.flac",
        title: "Fidelio Excerpt",
        track: 1,
        disc: 3,
        artists: [{ name: "Wilhelm Furtwängler" }],
        album: { id: boxAlbumId, name: "Beethoven Complete Box", year: 1951 },
        duration: 300_000,
        codec: "flac",
        sampleRate: 44_100,
        bitRate: 900_000,
        channels: 2,
        bitsPerSample: 16,
        fileSize: 200,
        mtime: 10,
        ctime: 10,
        composer: "Ludwig van Beethoven",
        label: "EMI Classics",
        genre: "Classical",
      },
      {
        id: "box-d4",
        path: "/music/Box/CD4/01.flac",
        title: "Coriolan Overture",
        track: 1,
        disc: 4,
        artists: [{ name: "Wilhelm Furtwängler" }],
        album: { id: boxAlbumId, name: "Beethoven Complete Box", year: 1951 },
        duration: 450_000,
        codec: "flac",
        sampleRate: 44_100,
        bitRate: 900_000,
        channels: 2,
        bitsPerSample: 16,
        fileSize: 200,
        mtime: 10,
        ctime: 10,
        composer: "Ludwig van Beethoven",
        label: "EMI Classics",
        genre: "Classical",
      },
      // Op. 59 No. 1 与 Op. 59 No. 2 必须保持独立作品
      {
        id: "op59-1",
        path: "/music/Quartets/01.flac",
        title: "I. Allegro",
        track: 1,
        disc: 1,
        artists: [{ name: "Takács Quartet" }],
        album: { id: quartetsAlbumId, name: "Razumovsky Quartets", year: 2002 },
        duration: 600_000,
        codec: "flac",
        sampleRate: 44_100,
        bitRate: 800_000,
        channels: 2,
        bitsPerSample: 16,
        fileSize: 200,
        mtime: 10,
        ctime: 10,
        composer: "Ludwig van Beethoven",
        workTitle: "String Quartet No. 7 in F major, Op. 59 No. 1",
        ensemble: "Takács Quartet",
        label: "Decca",
        recordingDate: "2002-01-10",
        genre: "Chamber",
      },
      {
        id: "op59-2",
        path: "/music/Quartets/02.flac",
        title: "I. Allegro",
        track: 2,
        disc: 1,
        artists: [{ name: "Takács Quartet" }],
        album: { id: quartetsAlbumId, name: "Razumovsky Quartets", year: 2002 },
        duration: 500_000,
        codec: "flac",
        sampleRate: 44_100,
        bitRate: 800_000,
        channels: 2,
        bitsPerSample: 16,
        fileSize: 200,
        mtime: 10,
        ctime: 10,
        composer: "Ludwig van Beethoven",
        workTitle: "String Quartet No. 8 in E minor, Op. 59 No. 2",
        ensemble: "Takács Quartet",
        label: "Decca",
        recordingDate: "2002-01-10",
        genre: "Chamber",
      },
      // 德沃夏克 + 独奏家
      {
        id: "dv-cello-1",
        path: "/music/Dvorak/01.flac",
        title: "I. Allegro",
        track: 1,
        disc: 1,
        artists: [{ name: "Mstislav Rostropovich" }],
        album: { id: dvorakAlbumId, name: "Dvorak Cello Concerto", year: 1969 },
        duration: 920_000,
        codec: "flac",
        sampleRate: 96_000,
        bitRate: 2_600_000,
        channels: 2,
        bitsPerSample: 24,
        fileSize: 300,
        mtime: 10,
        ctime: 10,
        composer: "Antonín Dvořák",
        workTitle: "Cello Concerto in B minor, Op. 104",
        conductor: "Herbert von Karajan",
        ensemble: "Berliner Philharmoniker",
        performers: ["Mstislav Rostropovich (cello)"],
        label: "Deutsche Grammophon",
        recordingDate: "1968-09-20",
        genre: "Romantic",
      },
    ]);

    database.rebuildClassicalIndexes();

    // 1. 多语种作曲家合并
    const composers = database.getComposers();
    assert.equal(composers.length, 2);
    const beethoven = composers.find((c) => c.name === "Ludwig van Beethoven");
    const dvorak = composers.find((c) => c.name === "Antonín Dvořák");
    assert.ok(beethoven);
    assert.ok(dvorak);
    assert.equal(beethoven.birthYear, 1770);
    assert.equal(beethoven.period, "Classical");
    assert.equal(beethoven.workCount, 4, "Op. 125 (merged) + Op. 59 No. 1 + Op. 59 No. 2 + Coriolan Overture");
    assert.equal(beethoven.recordingCount, 5);
    assert.equal(database.getComposers({ q: "贝多芬" }).length, 1);
    assert.equal(database.getComposers({ q: "dvorak" }).length, 1);

    // 2. 跨专辑与盒装自动聚合 + 子编号区分
    const works = database.getWorks({ composerId: beethoven.id, sort: "catalog" });
    assert.equal(works.length, 4);
    assert.equal(works[0]!.catalogNumber, "Op. 59 No. 1");
    assert.equal(works[1]!.catalogNumber, "Op. 59 No. 2");
    assert.equal(works[2]!.catalogNumber, "Op. 125");
    assert.equal(works[2]!.recordingCount, 2);
    assert.equal(works[3]!.title, "Coriolan Overture");

    const op125Detail = database.getWorkDetail(works[2]!.id);
    assert.ok(op125Detail);
    assert.equal(op125Detail.recordings.length, 2);
    assert.equal(op125Detail.recordings.some((r) => r.isBoxSet), true);
    assert.equal(op125Detail.recordings.some((r) => !r.isBoxSet && r.formatBadge === "DSD64"), true);

    // 3. 角色分离
    const conductors = database.getPerformers({ role: "conductor" });
    assert.deepEqual(
      conductors.map((p) => p.name).sort(),
      ["Herbert von Karajan", "Wilhelm Furtwängler"],
    );
    const orchestras = database.getPerformers({ role: "orchestra" });
    assert.deepEqual(
      orchestras.map((p) => p.name).sort(),
      ["Bayreuth Festival Orchestra", "Berliner Philharmoniker"],
    );
    const ensembles = database.getPerformers({ role: "ensemble" });
    assert.deepEqual(
      ensembles.map((p) => p.name),
      ["Takács Quartet"],
    );
    const soloists = database.getPerformers({ role: "soloist" });
    assert.deepEqual(
      soloists.map((p) => p.name).sort(),
      ["Gundula Janowitz", "Mstislav Rostropovich"],
    );

    // 4. FTS5 搜索（变音符 + 作品编号 + 多语种作曲家）
    assert.deepEqual(database.searchTracks("dvorak").map((t) => t.id), ["dv-cello-1"]);
    assert.equal(database.searchTracks("Op.125").length, 3);
    assert.equal(database.searchTracks("furtwangler").length, 4);

    // 5. 多维分面筛选（Focus）
    const facets = database.getLibraryFacets();
    assert.equal(facets.formats.find((f) => f.value === "dsd")?.count, 2);
    assert.equal(facets.formats.find((f) => f.value === "hires")?.count, 2);
    assert.equal(facets.formats.find((f) => f.value === "cd")?.count, 5);
    assert.equal(facets.containers.find((c) => c.value === "boxset")?.count, 4);

    const dsdWorks = database.getWorks({ format: "dsd" });
    assert.equal(dsdWorks.length, 1);
    assert.equal(dsdWorks[0]!.catalogNumber, "Op. 125");

    const dgHiResAlbums = database.getFilteredAlbums({
      label: "Deutsche Grammophon",
      format: "hires",
    });
    assert.deepEqual(
      dgHiResAlbums.map((a) => a.name),
      ["Dvorak Cello Concerto"],
    );

    // 6. Compat HTTP 路由端到端验证
    const app = buildAtomCompatRoutes();

    const composersRes = await app.request("http://core.test/library/composers?period=Classical");
    assert.equal(composersRes.status, 200);
    const { data: composersData } = (await composersRes.json()) as { data: ComposerSummary[] };
    assert.equal(composersData.length, 1);

    const composerDetailRes = await app.request(
      `http://core.test/library/composers/${encodeURIComponent(beethoven.id)}`,
    );
    assert.equal(composerDetailRes.status, 200);
    const { data: composerDetail } = (await composerDetailRes.json()) as { data: ComposerDetail };
    assert.equal(composerDetail.works.length, 4);
    assert.ok(composerDetail.topPerformers.length > 0);

    assert.equal(
      (await app.request("http://core.test/library/composers/missing")).status,
      404,
    );

    const workDetailRes = await app.request(
      `http://core.test/library/works/${encodeURIComponent(works[2]!.id)}`,
    );
    assert.equal(workDetailRes.status, 200);
    const { data: workDetail } = (await workDetailRes.json()) as { data: WorkDetail };
    assert.equal(workDetail.recordings.length, 2);
    assert.equal((await app.request("http://core.test/library/works/missing")).status, 404);

    const navInfo = database.getWorkNavigationInfo(works[2]!.id);
    assert.ok(navInfo);
    assert.equal(navInfo.workId, works[2]!.id);
    assert.equal(navInfo.composerId, beethoven.id);
    assert.equal(navInfo.recordingCount, 2);
    assert.equal(database.getWorkNavigationInfo("missing"), null);

    const perfRes = await app.request("http://core.test/library/performers?role=soloist");
    assert.equal(perfRes.status, 200);
    const { data: perfList } = (await perfRes.json()) as { data: PerformerSummary[] };
    assert.equal(perfList.length, 2);

    const perfDetailRes = await app.request(
      `http://core.test/library/performers/${encodeURIComponent(perfList[0]!.id)}`,
    );
    assert.equal(perfDetailRes.status, 200);
    const { data: perfDetail } = (await perfDetailRes.json()) as { data: PerformerDetail };
    assert.ok(perfDetail.albums.length > 0);
    assert.equal((await app.request("http://core.test/library/performers/missing")).status, 404);

    const facetsRes = await app.request("http://core.test/library/facets?format=dsd");
    assert.equal(facetsRes.status, 200);
    const { data: scopedFacets } = (await facetsRes.json()) as { data: LibraryFacets };
    assert.equal(scopedFacets.labels.length, 1);
    assert.equal(scopedFacets.labels[0]!.value, "Deutsche Grammophon");

    const boxAlbumsRes = await app.request("http://core.test/library/albums?container=boxset");
    assert.equal(boxAlbumsRes.status, 200);
    const { data: boxAlbums } = (await boxAlbumsRes.json()) as { data: AlbumSummary[] };
    assert.deepEqual(
      boxAlbums.map((a) => a.name),
      ["Beethoven Complete Box"],
    );

    const dsdTracksRes = await app.request("http://core.test/library/tracks?format=dsd");
    assert.equal(dsdTracksRes.status, 200);
    const { data: dsdTracks, total: dsdTotal } = (await dsdTracksRes.json()) as {
      data: Track[];
      total: number;
    };
    assert.equal(dsdTotal, 2);
    assert.equal(dsdTracks.length, 2);

    const worksRouteRes = await app.request("http://core.test/library/works?decade=1960s");
    assert.equal(worksRouteRes.status, 200);
    const { data: works1960s } = (await worksRouteRes.json()) as { data: WorkSummary[] };
    assert.equal(works1960s.length, 2);

    for (const specialName of [
      "Beethoven 2020 – Chamber Music 2: Trios",
      "贝多芬 — 室内乐 \"三首\"",
      "Argerich \"Live\" A–Z",
    ]) {
      const classicalRes = await app.request(
        `http://core.test/library/albums/${encodeURIComponent(karajanAlbumId)}/classical?name=${encodeURIComponent(specialName)}`,
      );
      assert.equal(classicalRes.status, 200);
      const etag = classicalRes.headers.get("etag");
      assert.ok(etag);
      assert.match(etag, /^W\/"lv-\d+-[0-9a-f]{16}"$/);
      const { data: classicalData } = (await classicalRes.json()) as {
        data: AlbumClassicalDetail;
      };
      assert.equal(classicalData.albumId, karajanAlbumId);
      assert.equal(classicalData.hasClassicalGrouping, true);

      const notModifiedRes = await app.request(
        `http://core.test/library/albums/${encodeURIComponent(karajanAlbumId)}/classical?name=${encodeURIComponent(specialName)}`,
        { headers: { "if-none-match": etag } },
      );
      assert.equal(notModifiedRes.status, 304);
    }

    assert.equal(
      (await app.request(`http://core.test/library/composers/${encodeURIComponent("作曲家–\"测试\"")}`))
        .status,
      404,
    );

    // 7. FTS5 前缀命中与中文/词中子串命中合并（不丢失词中中文匹配）
    database.upsertTracks([
      {
        id: "cjk-prefix",
        path: "/music/Cjk/01.flac",
        title: "交响曲第一号",
        track: 1,
        disc: 1,
        artists: [],
        album: { name: "CJK Symphonies" },
        duration: 300_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
      },
      {
        id: "cjk-mid",
        path: "/music/Cjk/02.flac",
        title: "贝多芬第九交响曲",
        track: 2,
        disc: 1,
        artists: [],
        album: { name: "CJK Symphonies" },
        duration: 300_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
      },
    ]);
    database.rebuildClassicalIndexes();
    const cjkIds = database.searchTracks("交响曲").map((t) => t.id);
    assert.deepEqual(cjkIds, ["cjk-prefix", "cjk-mid"]);
    const quickCjk = database.quickSearchLocalLibrary("交响曲", 8);
    assert.deepEqual(
      quickCjk.tracks.map((t) => t.id),
      ["cjk-prefix", "cjk-mid"],
    );
    const filteredCjk = database.getFilteredTracks({ q: "交响曲" });
    assert.deepEqual(
      filteredCjk.map((t) => t.id).sort(),
      ["cjk-mid", "cjk-prefix"],
    );
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("deduplicates cross-disc opera acts and interleaved movements while preserving distinct takes on the same album", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-classical-dedup-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const database = await import("./index");
  const { createLocalAlbumId } = await import("@main/utils/localAlbum");

  try {
    database.initDatabase();

    const tristanAlbumId = createLocalAlbumId(
      "Wagner: Tristan und Isolde",
      "/music/Wagner/Tristan/CD1/01.flac",
    );
    const mravinskyAlbumId = createLocalAlbumId(
      "Mravinsky Edition, Vol. 4",
      "/music/Mravinsky/01.flac",
    );
    const historicalAlbumId = createLocalAlbumId(
      "Beethoven Historical Recordings",
      "/music/Historical/01.flac",
    );
    const langAlbumId = createLocalAlbumId(
      "The Greatest Piano Music by Lang Lang",
      "/music/LangLang/40.flac",
    );

    database.upsertTracks([
      // 1. 跨碟多幕歌剧 + 同幕内前后两段均为 Prelude
      {
        id: "tr-a1-1",
        path: "/music/Wagner/Tristan/CD1/01.flac",
        title: "Tristan und Isolde, WWV 90, Act I: Prelude",
        track: 1,
        disc: 1,
        artists: [{ name: "Carlos Kleiber" }, { name: "Staatskapelle Dresden" }],
        album: { id: tristanAlbumId, name: "Wagner: Tristan und Isolde", year: 1982 },
        duration: 600_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Richard Wagner",
        conductor: "Carlos Kleiber",
        ensemble: "Staatskapelle Dresden",
        genre: "Opera",
      },
      {
        id: "tr-a1-2",
        path: "/music/Wagner/Tristan/CD1/02.flac",
        title: "Tristan und Isolde, WWV 90, Act I: Westwärts schweift der Blick",
        track: 2,
        disc: 1,
        artists: [{ name: "Carlos Kleiber" }, { name: "Staatskapelle Dresden" }],
        album: { id: tristanAlbumId, name: "Wagner: Tristan und Isolde", year: 1982 },
        duration: 300_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Richard Wagner",
        conductor: "Carlos Kleiber",
        ensemble: "Staatskapelle Dresden",
        genre: "Opera",
      },
      {
        id: "tr-a2-1",
        path: "/music/Wagner/Tristan/CD2/01.flac",
        title: "Tristan und Isolde, WWV 90, Act II: Prelude",
        track: 1,
        disc: 2,
        artists: [{ name: "Carlos Kleiber" }, { name: "Staatskapelle Dresden" }],
        album: { id: tristanAlbumId, name: "Wagner: Tristan und Isolde", year: 1982 },
        duration: 240_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Richard Wagner",
        conductor: "Carlos Kleiber",
        ensemble: "Staatskapelle Dresden",
        genre: "Opera",
      },
      // 2. 同专辑轨道号交错的两部交响曲
      {
        id: "mr-3-1",
        path: "/music/Mravinsky/01-3.flac",
        title: "Symphony No. 3 in E-Flat Major, Op. 55: I. Allegro con brio",
        track: 1,
        disc: 1,
        artists: [{ name: "Evgeny Mravinsky" }],
        album: { id: mravinskyAlbumId, name: "Mravinsky Edition, Vol. 4", year: 1961 },
        duration: 500_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Ludwig van Beethoven",
        conductor: "Evgeny Mravinsky",
        genre: "Classical",
      },
      {
        id: "mr-5-1",
        path: "/music/Mravinsky/01-5.flac",
        title: "Symphony No. 5 in C Minor, Op. 67: I. Allegro con brio",
        track: 1,
        disc: 1,
        artists: [{ name: "Evgeny Mravinsky" }],
        album: { id: mravinskyAlbumId, name: "Mravinsky Edition, Vol. 4", year: 1961 },
        duration: 420_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Ludwig van Beethoven",
        conductor: "Evgeny Mravinsky",
        genre: "Classical",
      },
      {
        id: "mr-3-2",
        path: "/music/Mravinsky/02-3.flac",
        title: "Symphony No. 3 in E-Flat Major, Op. 55: II. Marcia funebre",
        track: 2,
        disc: 1,
        artists: [{ name: "Evgeny Mravinsky" }],
        album: { id: mravinskyAlbumId, name: "Mravinsky Edition, Vol. 4", year: 1961 },
        duration: 480_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Ludwig van Beethoven",
        conductor: "Evgeny Mravinsky",
        genre: "Classical",
      },
      {
        id: "mr-5-2",
        path: "/music/Mravinsky/02-5.flac",
        title: "Symphony No. 5 in C Minor, Op. 67: II. Andante con moto",
        track: 2,
        disc: 1,
        artists: [{ name: "Evgeny Mravinsky" }],
        album: { id: mravinskyAlbumId, name: "Mravinsky Edition, Vol. 4", year: 1961 },
        duration: 540_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Ludwig van Beethoven",
        conductor: "Evgeny Mravinsky",
        genre: "Classical",
      },
      // 3. 同一合辑中的两版完整贝多芬第五交响曲不得误合并
      {
        id: "hist-f-1",
        path: "/music/Historical/01.flac",
        title: "Symphony No. 5 in C Minor, Op. 67: I. Allegro con brio (Live 1943)",
        track: 1,
        disc: 1,
        artists: [{ name: "Wilhelm Furtwängler" }],
        album: { id: historicalAlbumId, name: "Beethoven Historical Recordings", year: 1943 },
        duration: 430_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Ludwig van Beethoven",
        conductor: "Wilhelm Furtwängler",
        genre: "Classical",
      },
      {
        id: "hist-k-1",
        path: "/music/Historical/02.flac",
        title: "Symphony No. 5 in C Minor, Op. 67: I. Allegro con brio",
        track: 2,
        disc: 1,
        artists: [{ name: "Herbert von Karajan" }],
        album: { id: historicalAlbumId, name: "Beethoven Historical Recordings", year: 1954 },
        duration: 410_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Ludwig van Beethoven",
        conductor: "Herbert von Karajan",
        genre: "Classical",
      },
      // 4. 精选辑内非连续且倒序的乐章应合并并按乐章号重排，同时补充主要演奏者到 soloists
      {
        id: "lang-op18-2",
        path: "/music/LangLang/40.flac",
        title: "Piano Concerto No. 2 in C Minor, Op. 18: II. Adagio sostenuto (Live)",
        track: 40,
        disc: 1,
        artists: [{ name: "Lang Lang, Mariinsky Orchestra & Valery Gergiev" }],
        album: { id: langAlbumId, name: "The Greatest Piano Music by Lang Lang", year: 2024 },
        duration: 747_000,
        codec: "alac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Sergei Rachmaninoff",
        genre: "Classical",
      },
      {
        id: "lang-op18-1",
        path: "/music/LangLang/44.flac",
        title: "Piano Concerto No. 2 in C Minor, Op. 18: I. Moderato (Live)",
        track: 44,
        disc: 1,
        artists: [{ name: "Lang Lang, Mariinsky Orchestra & Valery Gergiev" }],
        album: { id: langAlbumId, name: "The Greatest Piano Music by Lang Lang", year: 2024 },
        duration: 694_000,
        codec: "alac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Sergei Rachmaninoff",
        genre: "Classical",
      },
    ]);

    database.rebuildClassicalIndexes();

    const works = database.getWorks();
    const tristan = works.find((w) => w.catalogNumber === "WWV 90");
    assert.ok(tristan);
    assert.equal(tristan.title, "Tristan und Isolde, WWV 90");
    assert.equal(tristan.recordingCount, 1);
    const tristanDetail = database.getWorkDetail(tristan.id)!;
    assert.equal(tristanDetail.recordings.length, 1);
    assert.deepEqual(
      tristanDetail.recordings[0]!.tracks.map((t) => t.id),
      ["tr-a1-1", "tr-a1-2", "tr-a2-1"],
    );

    const op55 = works.find((w) => w.catalogNumber === "Op. 55");
    assert.ok(op55);
    assert.equal(op55.recordingCount, 1);
    const op55Detail = database.getWorkDetail(op55.id)!;
    assert.deepEqual(
      op55Detail.recordings[0]!.tracks.map((t) => t.id),
      ["mr-3-1", "mr-3-2"],
    );

    const op67 = works.find((w) => w.catalogNumber === "Op. 67");
    assert.ok(op67);
    assert.equal(op67.recordingCount, 3, "1 Mravinsky + 2 distinct Historical performances");

    const op18 = works.find((w) => w.catalogNumber === "Op. 18");
    assert.ok(op18);
    assert.equal(op18.recordingCount, 1);
    const op18Detail = database.getWorkDetail(op18.id)!;
    assert.deepEqual(
      op18Detail.recordings[0]!.tracks.map((t) => t.id),
      ["lang-op18-1", "lang-op18-2"],
    );
    assert.ok(op18Detail.recordings[0]!.conductors.includes("Valery Gergiev"));
    assert.ok(op18Detail.recordings[0]!.ensembles.includes("Mariinsky Orchestra"));
    assert.ok(op18Detail.recordings[0]!.soloists.includes("Lang Lang"));
    assert.equal(op18Detail.recordings[0]!.soloists.includes("Valery Gergiev"), false);

    assert.throws(
      () =>
        database.applyBoxSetOverride({
          action: "include",
          rootDir: "/music/NoSuchBoxFolder",
          title: "Empty Box",
        }),
      /box_set_no_matching_albums/,
    );
    const orphanCount = database
      .getDb()
      .prepare("SELECT COUNT(*) as c FROM box_set_overrides")
      .get() as { c: number };
    assert.equal(orphanCount.c, 0);

    database.upsertTracks([
      {
        id: "twobox-1",
        path: "/music/TwoDiscBox/Disc A/01.flac",
        title: "Sonata A",
        track: 1,
        disc: 1,
        artists: [{ name: "Artist A" }],
        album: { id: "two-disc-a", name: "Two Disc A", year: 2020 },
        duration: 200_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Johann Sebastian Bach",
        genre: "Classical",
      },
      {
        id: "twobox-2",
        path: "/music/TwoDiscBox/Disc B/01.flac",
        title: "Sonata B",
        track: 1,
        disc: 1,
        artists: [{ name: "Artist B" }],
        album: { id: "two-disc-b", name: "Two Disc B", year: 2020 },
        duration: 210_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Johann Sebastian Bach",
        genre: "Classical",
      },
    ]);
    database.rebuildClassicalIndexes();

    const afterFolderBox = database.applyBoxSetOverride({
      action: "include",
      rootDir: "/music/TwoDiscBox",
      title: "Folder Two Disc Box",
    });
    const folderBox = afterFolderBox.find((b) => b.title === "Folder Two Disc Box");
    assert.ok(folderBox);
    assert.equal(folderBox.source, "manual");
    assert.equal(folderBox.albumCount, 2);

    const afterAlbumBox = database.applyBoxSetOverride({
      action: "include",
      albumIds: [mravinskyAlbumId, historicalAlbumId],
      title: "Custom Album Box",
    });
    const albumBox = afterAlbumBox.find((b) => b.title === "Custom Album Box");
    assert.ok(albumBox);
    assert.equal(albumBox.source, "manual");
    assert.equal(albumBox.albumCount, 2);
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});
