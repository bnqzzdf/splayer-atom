import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("projection cache invalidates on mutations, preserves custom sorts without mutating cache, and matches single-pass facets", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-projection-cache-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const database = await import("./index");
  try {
    database.initDatabase();
    database.upsertTracks([
      {
        id: "pc-1",
        path: "/music/BoxSet/CD1/01.flac",
        title: "Symphony No. 9 in D Minor, Op. 125: I. Allegro ma non troppo",
        track: 1,
        disc: 1,
        artists: [{ name: "Herbert von Karajan" }, { name: "Berliner Philharmoniker" }],
        album: { id: "alb-b9", name: "Beethoven: Symphony No. 9", year: 1963 },
        duration: 900_000,
        codec: "flac",
        sampleRate: 96_000,
        bitsPerSample: 24,
        channels: 2,
        fileSize: 1000,
        mtime: 100,
        ctime: 100,
        composer: "Ludwig van Beethoven",
        conductor: "Herbert von Karajan",
        ensemble: "Berliner Philharmoniker",
        performers: ["Gundula Janowitz (Soprano)"],
        label: "Deutsche Grammophon",
        recordingDate: "1963-01-01",
        genre: "Classical",
      },
      {
        id: "pc-2",
        path: "/music/Single/01.dsf",
        title: "Goldberg Variations, BWV 988: Aria",
        track: 1,
        disc: 1,
        artists: [{ name: "Glenn Gould" }],
        album: { id: "alb-gb", name: "Bach: Goldberg Variations", year: 1981 },
        duration: 190_000,
        codec: "dsd_lsbf",
        sampleRate: 2_822_400,
        bitsPerSample: 1,
        channels: 2,
        fileSize: 2000,
        mtime: 200,
        ctime: 200,
        composer: "Johann Sebastian Bach",
        performers: ["Glenn Gould (Piano)"],
        label: "Sony Classical",
        recordingDate: "1981-04-01",
        genre: "Baroque",
      },
    ]);
    database.rebuildClassicalIndexes();

    const firstAlbums = database.getAlbumList();
    assert.equal(database.getAlbumList(), firstAlbums);
    assert.equal(firstAlbums.length, 2);

    const firstComposers = database.getComposers();
    assert.equal(database.getComposers(), firstComposers);
    assert.equal(firstComposers.length, 2);

    const composersSortedByName = database.getComposers({ sort: "name", order: "desc" });
    assert.notEqual(composersSortedByName, firstComposers);
    assert.equal(database.getComposers(), firstComposers);

    const firstWorks = database.getWorks();
    assert.equal(database.getWorks(), firstWorks);
    assert.equal(firstWorks.length, 2);

    const firstPerformers = database.getPerformers();
    assert.equal(database.getPerformers(), firstPerformers);
    const karajan = firstPerformers.find((p) => p.name === "Herbert von Karajan");
    assert.ok(karajan);
    assert.equal(karajan.primaryRole, "conductor");
    assert.equal(karajan.workCount, 1);
    assert.equal(karajan.albumCount, 1);
    assert.equal(karajan.trackCount, 1);

    const performersByName = database.getPerformers({ sort: "name", order: "asc" });
    assert.notEqual(performersByName, firstPerformers);
    assert.equal(database.getPerformers(), firstPerformers);

    const conductorsOnly = database.getPerformers({ role: "conductor" });
    assert.equal(conductorsOnly.some((p) => p.name === "Herbert von Karajan"), true);
    assert.equal(conductorsOnly.some((p) => p.name === "Glenn Gould"), false);

    const firstFacets = database.getLibraryFacets();
    assert.equal(database.getLibraryFacets(), firstFacets);
    assert.deepEqual(
      firstFacets.formats.map((f) => f.value),
      ["dsd", "hires"],
    );
    assert.deepEqual(
      firstFacets.labels.map((l) => l.value).sort(),
      ["Deutsche Grammophon", "Sony Classical"],
    );

    const dsdFacets = database.getLibraryFacets({ format: "dsd" });
    assert.equal(dsdFacets.composers.length, 1);
    assert.equal(dsdFacets.composers[0]!.label, "Johann Sebastian Bach");
    assert.equal(dsdFacets.formats.length, 2);

    database.saveTrackOverrides([{ trackId: "pc-1", patch: { label: "DG Archiv Override" } }]);
    const albumsAfterOverride = database.getAlbumList();
    assert.notEqual(albumsAfterOverride, firstAlbums);
    assert.equal(
      albumsAfterOverride.find((a) => a.name === "Beethoven: Symphony No. 9")?.label,
      "DG Archiv Override",
    );

    database.upsertTracks([
      {
        id: "pc-3",
        path: "/music/Single2/01.flac",
        title: "Nocturne Op. 9 No. 2",
        track: 1,
        disc: 1,
        artists: [{ name: "Maurizio Pollini" }],
        album: { id: "alb-ch", name: "Chopin Nocturnes", year: 2005 },
        duration: 270_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 500,
        mtime: 300,
        ctime: 300,
        composer: "Frédéric Chopin",
        performers: ["Maurizio Pollini (Piano)"],
        label: "Deutsche Grammophon",
        recordingDate: "2005-01-01",
      },
    ]);
    database.rebuildClassicalIndexes();
    assert.equal(database.getWorks().length, 3);
    assert.equal(database.getComposers().length, 3);
    assert.equal(database.getLibraryFacets().labels.length, 3);

    database.deleteTracksByPaths(["/music/Single2/01.flac"]);
    assert.equal(database.getAlbumList().length, 2);

    const versionBeforeRestart = database.getLibraryDataVersion();
    const albumsBeforeRestart = database.getAlbumList();
    const performersBeforeRestart = database.getPerformers();
    const worksBeforeRestart = database.getWorks();
    const composersBeforeRestart = database.getComposers();
    const facetsBeforeRestart = database.getLibraryFacets();

    database.setLastScanIoErrors(2, ["/music/err1.flac"]);
    assert.equal(database.getLibraryDataVersion(), versionBeforeRestart);
    assert.equal(database.getAlbumList(), albumsBeforeRestart);

    database.closeDatabase();
    database.initDatabase();

    const jsonNormalize = <T>(val: T): T => JSON.parse(JSON.stringify(val)) as T;
    assert.equal(database.getLibraryDataVersion(), versionBeforeRestart);
    assert.deepEqual(database.getAlbumList(), jsonNormalize(albumsBeforeRestart));
    assert.deepEqual(database.getPerformers(), jsonNormalize(performersBeforeRestart));
    assert.deepEqual(database.getWorks(), jsonNormalize(worksBeforeRestart));
    assert.deepEqual(database.getComposers(), jsonNormalize(composersBeforeRestart));
    assert.deepEqual(database.getLibraryFacets(), jsonNormalize(facetsBeforeRestart));

    const beethoven = database.getComposers().find((c) => c.name === "Ludwig van Beethoven")!;
    const beethovenDetail = database.getComposerDetail(beethoven.id);
    assert.ok(beethovenDetail);
    assert.equal(beethovenDetail.works.length, 1);
    assert.equal(beethovenDetail.albums.length, 1);
    assert.equal(beethovenDetail.topPerformers.some((p) => p.name === "Herbert von Karajan"), true);
    assert.equal(database.getComposerDetail(beethoven.id), beethovenDetail);

    const karajanAgain = database.getPerformers().find((p) => p.name === "Herbert von Karajan")!;
    const karajanDetail = database.getPerformerDetail(karajanAgain.id);
    assert.ok(karajanDetail);
    assert.equal(karajanDetail.works.length, 1);
    assert.equal(karajanDetail.albums.length, 1);
    assert.equal(database.getPerformerDetail(karajanAgain.id), karajanDetail);

    database.upsertTracks([
      {
        id: "pc-4",
        path: "/music/Beethoven5/01.flac",
        title: "Symphony No. 5 in C Minor, Op. 67: I. Allegro con brio",
        track: 1,
        disc: 1,
        artists: [{ name: "Herbert von Karajan" }, { name: "Berliner Philharmoniker" }],
        album: { id: "alb-b5", name: "Beethoven: Symphony No. 5", year: 1962 },
        duration: 450_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 600,
        mtime: 400,
        ctime: 400,
        composer: "Ludwig van Beethoven",
        conductor: "Herbert von Karajan",
        ensemble: "Berliner Philharmoniker",
      },
    ]);
    database.rebuildClassicalIndexes();
    const beethovenAfterAdd = database.getComposerDetail(beethoven.id);
    assert.ok(beethovenAfterAdd);
    assert.notEqual(beethovenAfterAdd, beethovenDetail);
    assert.equal(beethovenAfterAdd.works.length, 2);
    assert.equal(database.getPerformerDetail(karajanAgain.id)?.works.length, 2);

    const auditFirst = database.getMetadataAudit("missing_any");
    assert.equal(database.getMetadataAudit("missing_any"), auditFirst);
    database.saveTrackOverrides([{ trackId: "pc-4", patch: { workTitle: "Symphony No. 5, Op. 67" } }]);
    assert.notEqual(database.getMetadataAudit("missing_any"), auditFirst);

    const boxSets = database.getBoxSets();
    if (boxSets.length > 0) {
      const boxDetail = database.getBoxSetDetail(boxSets[0]!.id);
      assert.ok(boxDetail);
      assert.equal(database.getBoxSetDetail(boxSets[0]!.id), boxDetail);
    }
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});
