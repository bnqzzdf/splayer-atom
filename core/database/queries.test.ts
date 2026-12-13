import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("library queries keep albums, track numbers, and CUE positions in stable order", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-library-order-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const database = await import("./index");
  try {
    database.initDatabase();
    const insert = database.getDb().prepare(`
      INSERT INTO tracks (
        id, path, cue_start_ms, title, track, artists, album, duration,
        file_size, scanned_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const artist = JSON.stringify([{ id: 1, name: "Artist" }]);
    const rows = [
      ["b2", "/music/b-02.flac", null, "B 2", 2, artist, '{"name":"Album B"}', 1, 1, 1],
      ["b1b", "/music/b-01b.flac", 30_000, "B 1b", 1, artist, '{"name":"Album B"}', 1, 1, 1],
      ["a1", "/music/a-01.flac", null, "A 1", 1, artist, '{"name":"Album A"}', 1, 1, 1],
      ["b1a", "/music/b-01a.flac", 0, "B 1a", 1, artist, '{"name":"Album B"}', 1, 1, 1],
    ];
    for (const row of rows) insert.run(...row);

    assert.deepEqual(
      database.getAlbumTracks("Album B").map((track) => track.id),
      ["b1a", "b1b", "b2"],
    );
    assert.deepEqual(
      database.getArtistTracks("artist").map((track) => track.id),
      ["a1", "b1a", "b1b", "b2"],
    );
    assert.deepEqual(
      database.getAllTracks().map((track) => track.id),
      ["a1", "b1a", "b1b", "b2"],
    );

    const sameTitleRows = [
      [
        "r1d1t1",
        "/music/recording-a/CD1/01.flac",
        null,
        "Recording A D1T1",
        1,
        artist,
        '{"name":"Same Album"}',
        1,
        1,
        2,
      ],
      [
        "r1d1t2",
        "/music/recording-a/CD1/02.flac",
        null,
        "Recording A D1T2",
        2,
        artist,
        '{"name":"Same Album"}',
        1,
        1,
        2,
      ],
      [
        "r1d2t1",
        "/music/recording-a/CD2/01.flac",
        null,
        "Recording A D2T1",
        1,
        artist,
        '{"name":"Same Album"}',
        1,
        1,
        2,
      ],
      [
        "r2t1",
        "/music/recording-b/01.flac",
        null,
        "Recording B T1",
        1,
        JSON.stringify([{ name: "Other Artist" }]),
        '{"name":"Same Album"}',
        1,
        1,
        3,
      ],
    ];
    for (const row of sameTitleRows) insert.run(...row);

    const sameAlbums = database.getAlbumList().filter((album) => album.name === "Same Album");
    assert.equal(sameAlbums.length, 2, "不同物理专辑目录中的同名专辑必须保持独立");
    assert.notEqual(sameAlbums[0]?.id, sameAlbums[1]?.id);
    const recordingA = sameAlbums.find(
      (album) => database.getAlbumTracks(album.id, album.name).length === 3,
    );
    assert.ok(recordingA);
    const recordingATracks = database.getAlbumTracks(recordingA.id, recordingA.name);
    assert.deepEqual(
      recordingATracks.map((track) => track.id),
      ["r1d1t1", "r1d1t2", "r1d2t1"],
      "缺少 DISC 标签时应按 CD1/CD2 目录再按 track 排序",
    );
    assert.deepEqual(
      recordingATracks.map((track) => track.disc),
      [1, 1, 2],
    );

    database.upsertTracks([
      {
        id: "a1",
        path: "/music/a-01.flac",
        title: "A 1 updated",
        track: 1,
        artists: [{ name: "Artist" }],
        album: { name: "Album A", year: 1999 },
        duration: 1,
        fileSize: 1,
        mtime: 2,
        ctime: 1,
      },
    ]);
    const albumA = database.getAlbumList().find((album) => album.name === "Album A");
    assert.equal(albumA?.year, 1999);
    assert.equal(albumA?.addedAt, 1, "更新既有曲目时应保留首次入库时间");

    database
      .getDb()
      .prepare("UPDATE tracks SET cover = ? WHERE id = ?")
      .run("cache://covers/cover_deadbeefdeadbeef_thumb.jpg", "a1");
    assert.equal(
      database.getCoverSourcePath("cache://covers/cover_deadbeefdeadbeef_thumb.jpg"),
      "/music/a-01.flac",
    );

    database.upsertTracks([
      {
        id: "wild-percent",
        path: "/music/100% Hits/a.cue|Track01|0|1000",
        cuePath: "/music/100% Hits/a.cue",
        cueAudioPath: "/music/100% Hits/a.flac",
        title: "Percent",
        artists: [],
        duration: 1000,
        fileSize: 1,
        mtime: 1,
        ctime: 1,
      },
      {
        id: "wild-sibling",
        path: "/music/100X Hits/b.cue|Track01|0|1000",
        cuePath: "/music/100X Hits/b.cue",
        cueAudioPath: "/music/100X Hits/b.flac",
        title: "Sibling",
        artists: [],
        duration: 1000,
        fileSize: 1,
        mtime: 1,
        ctime: 1,
      },
    ]);
    assert.deepEqual(database.getCueTrackPathsByDirs(["/music/100% Hits"]), [
      "/music/100% Hits/a.cue|Track01|0|1000",
    ]);
    database.deleteTracksByDir("/music/100% Hits");
    assert.equal(
      database.getAllTracks().some((track) => track.id === "wild-percent"),
      false,
    );
    assert.equal(
      database.getAllTracks().some((track) => track.id === "wild-sibling"),
      true,
    );
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) {
      delete process.env.ATOM_DATA_DIR;
    } else {
      process.env.ATOM_DATA_DIR = previousDataDir;
    }
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("v11 classical metadata, album materials, metadata status, and quick search work end-to-end", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-classical-db-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const database = await import("./index");
  const { createLocalAlbumId } = await import("@main/utils/localAlbum");
  try {
    database.initDatabase();

    const albumPath1 = "/music/Dvorak/CD1/01.flac";
    const albumPath2 = "/music/Dvorak/CD1/02.flac";
    const albumPath3 = "/music/Dvorak/CD2/01.flac";
    const albumId = createLocalAlbumId("Dvořák: Symphonies", albumPath1);

    database.upsertTracks([
      {
        id: "dv1",
        path: albumPath1,
        title: "I. Adagio - Allegro molto",
        track: 1,
        disc: 1,
        artists: [{ name: "Rafael Kubelík" }, { name: "Berliner Philharmoniker" }],
        album: { id: albumId, name: "Dvořák: Symphonies", artist: "Rafael Kubelík", year: 1973 },
        duration: 540_000,
        codec: "flac",
        sampleRate: 96_000,
        bitRate: 2_800_000,
        channels: 2,
        bitsPerSample: 24,
        fileSize: 100,
        mtime: 10,
        ctime: 10,
        composer: "Antonín Dvořák",
        workId: "wk_dvorak_9",
        workTitle: "Symphony No. 9 in E minor, Op. 95",
        movementTitle: "I. Adagio - Allegro molto",
        movementNumber: 1,
        movementTotal: 4,
        conductor: "Rafael Kubelík",
        ensemble: "Berliner Philharmoniker",
        performers: ["Rafael Kubelík (conductor)", "Berliner Philharmoniker (orchestra)"],
        discSubtitle: "Symphony No. 9 'From the New World'",
        label: "Deutsche Grammophon",
        catalogNumber: "477 5082",
        recordingDate: "1972-06-15",
        genre: "Classical",
        metadataVersion: database.CURRENT_METADATA_VERSION,
        classicalExtra: {
          composers: ["Antonín Dvořák"],
          conductors: ["Rafael Kubelík"],
          ensembles: ["Berliner Philharmoniker"],
          genres: ["Classical"],
          mbWorkId: "mb-work-95",
        },
      },
      {
        id: "dv2",
        path: albumPath2,
        title: "II. Largo",
        track: 2,
        disc: 1,
        artists: [{ name: "Rafael Kubelík" }, { name: "Berliner Philharmoniker" }],
        album: { id: albumId, name: "Dvořák: Symphonies", artist: "Rafael Kubelík", year: 1973 },
        duration: 720_000,
        codec: "flac",
        sampleRate: 96_000,
        bitRate: 2_800_000,
        channels: 2,
        bitsPerSample: 24,
        fileSize: 120,
        mtime: 10,
        ctime: 10,
        composer: "Antonín Dvořák",
        workId: "wk_dvorak_9",
        workTitle: "Symphony No. 9 in E minor, Op. 95",
        movementTitle: "II. Largo",
        movementNumber: 2,
        movementTotal: 4,
        conductor: "Rafael Kubelík",
        ensemble: "Berliner Philharmoniker",
        discSubtitle: "Symphony No. 9 'From the New World'",
        label: "Deutsche Grammophon",
        catalogNumber: "477 5082",
        recordingDate: "1972-06-15",
        genre: "Classical",
        metadataVersion: database.CURRENT_METADATA_VERSION,
      },
      {
        id: "dv3",
        path: albumPath3,
        title: "Symphony No. 8 in G major, Op. 88: I. Allegro con brio",
        track: 1,
        disc: 2,
        artists: [{ name: "Rafael Kubelík" }],
        album: { id: albumId, name: "Dvořák: Symphonies", artist: "Rafael Kubelík", year: 1971 },
        duration: 600_000,
        codec: "dsd_dsf",
        sampleRate: 2_822_400,
        bitRate: 5_644_800,
        channels: 2,
        bitsPerSample: 1,
        fileSize: 200,
        mtime: 10,
        ctime: 10,
        composer: "Antonín Dvořák",
        discSubtitle: "Symphony No. 8",
        label: "Deutsche Grammophon",
        recordingDate: "1966-03-01",
        genre: "Classical",
        metadataVersion: 1,
      },
    ]);

    database.replaceAlbumMaterialsForAlbums(
      new Map([
        [
          albumId,
          [
            {
              id: "mat-pdf",
              albumId,
              path: "/music/Dvorak/Booklet.pdf",
              name: "Booklet.pdf",
              kind: "booklet_pdf",
              tier: "primary",
              size: 4096,
              mtime: 100,
            },
            {
              id: "mat-log",
              albumId,
              path: "/music/Dvorak/CD1/rip.log",
              name: "rip.log",
              kind: "rip_log",
              tier: "secondary",
              size: 512,
              mtime: 100,
            },
          ],
        ],
      ]),
    );

    assert.equal(database.hasTrackPath(albumPath1), true);
    assert.equal(database.hasTrackPath("/music/missing.flac"), false);
    assert.deepEqual(
      [...database.getKnownTrackPaths([albumPath1, "/music/missing.flac", albumPath2])].sort(),
      [albumPath1, albumPath2],
    );

    const status = database.getLocalMetadataStatus();
    assert.equal(status.currentVersion, database.CURRENT_METADATA_VERSION);
    assert.equal(status.totalTracks, 3);
    assert.equal(status.staleTracks, 1);
    assert.equal(status.needsRefresh, true);

    const albums = database.getAlbumList();
    assert.equal(albums.length, 1);
    assert.equal(albums[0]!.discCount, 2);
    assert.equal(albums[0]!.label, "Deutsche Grammophon");
    assert.equal(albums[0]!.hasBooklet, true);
    assert.equal(albums[0]!.composerSummary, "Antonín Dvořák");
    assert.equal(albums[0]!.yearRange, "1966–1973");

    const classical = database.getAlbumClassicalDetail(albumId);
    assert.equal(classical.hasClassicalGrouping, true);
    assert.equal(classical.discs.length, 2);
    assert.equal(classical.discSubtitles[1], "Symphony No. 9 'From the New World'");
    assert.equal(classical.discSubtitles[2], "Symphony No. 8");
    assert.equal(classical.works.length, 2);
    assert.deepEqual(classical.works[0]!.trackIds, ["dv1", "dv2"]);
    assert.deepEqual(classical.works[1]!.trackIds, ["dv3"]);
    assert.equal(classical.works[1]!.title, "Symphony No. 8 in G major, Op. 88");
    assert.equal(classical.materials.length, 2);
    assert.equal(classical.materials[0]!.tier, "primary");
    assert.equal(classical.materials[1]!.tier, "secondary");
    assert.ok(classical.formats.some((fmt) => fmt.includes("FLAC")));
    assert.ok(classical.formats.some((fmt) => fmt.includes("DSD64")));

    const trackMeta = database.getTrackClassicalMeta("dv1");
    assert.equal(trackMeta?.mbWorkId, "mb-work-95");
    assert.deepEqual(trackMeta?.performers, [
      "Rafael Kubelík (conductor)",
      "Berliner Philharmoniker (orchestra)",
    ]);
    assert.equal(trackMeta?.materials.length, 2);

    assert.equal(
      database.searchTracks("name").length,
      0,
      "searchTracks 不应误匹配 artists/album JSON 字段名",
    );
    assert.equal(database.searchTracks("dvorak").length, 3);
    assert.equal(database.searchTracks("Op.95").length, 2);

    const quick = database.quickSearchLocalLibrary("德沃夏克", 8);
    assert.equal(quick.composers.length, 1);
    assert.equal(quick.composers[0]!.name, "Antonín Dvořák");
    assert.equal(quick.works.length, 2);
    assert.equal(quick.albums.length, 1);
    assert.equal(quick.tracks.length, 3);

    database.deleteTracksByDir("/music/Dvorak");
    assert.deepEqual(database.getAlbumMaterials(albumId), []);

    const sharedAlbumA = createLocalAlbumId("Shared Dir Album A", "/music/Shared/01.flac");
    const sharedAlbumB = createLocalAlbumId("Shared Dir Album B", "/music/Shared/02.flac");
    const sharedPdf = "/music/Shared/Booklet.pdf";
    database.replaceAlbumMaterialsForAlbums(
      new Map([
        [
          sharedAlbumA,
          [
            {
              id: "shared-mat-a",
              albumId: sharedAlbumA,
              path: sharedPdf,
              name: "Booklet.pdf",
              kind: "booklet_pdf",
              tier: "primary",
              size: 2048,
              mtime: 200,
            },
          ],
        ],
        [
          sharedAlbumB,
          [
            {
              id: "shared-mat-b",
              albumId: sharedAlbumB,
              path: sharedPdf,
              name: "Booklet.pdf",
              kind: "booklet_pdf",
              tier: "primary",
              size: 2048,
              mtime: 200,
            },
          ],
        ],
      ]),
    );
    assert.equal(database.getAlbumMaterials(sharedAlbumA).length, 1);
    assert.equal(database.getAlbumMaterials(sharedAlbumB).length, 1);
    assert.equal(database.getAlbumMaterials(sharedAlbumA)[0]!.path, sharedPdf);
    assert.equal(database.getAlbumMaterials(sharedAlbumB)[0]!.path, sharedPdf);
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) {
      delete process.env.ATOM_DATA_DIR;
    } else {
      process.env.ATOM_DATA_DIR = previousDataDir;
    }
    rmSync(dataDir, { recursive: true, force: true });
  }
});
