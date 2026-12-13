import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("local library likes are Core-owned and legacy imports merge without replacing", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-library-likes-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const database = await import("./index");
  const likes = await import("./libraryLikes");
  try {
    database.initDatabase();
    const insert = database.getDb().prepare(
      `INSERT INTO tracks (id, path, title, artists, duration, file_size, scanned_at)
       VALUES (?, ?, ?, '[]', 1, 1, 1)`,
    );
    insert.run("a", "/music/a.flac", "A");
    insert.run("b", "/music/b.flac", "B");

    likes.setLibraryTrackLiked("a", true);
    likes.importLibraryLikedTrackIds(["b", "missing"]);
    assert.deepEqual(new Set(likes.getLibraryLikedTrackIds()), new Set(["a", "b"]));

    likes.setLibraryTrackLiked("a", false);
    assert.deepEqual(likes.getLibraryLikedTrackIds(), ["b"]);
    assert.throws(() => likes.setLibraryTrackLiked("missing", true), /LIBRARY_TRACK_NOT_FOUND/);

    insert.run("c", "/music/sub/c.flac", "C");
    likes.setLibraryTrackLiked("c", true);
    assert.deepEqual(new Set(likes.getLibraryLikedTrackIds()), new Set(["b", "c"]));

    database.deleteTracksByPaths(["/music/b.flac"]);
    assert.deepEqual(likes.getLibraryLikedTrackIds(), ["c"]);

    database.deleteTracksByDir("/music/sub");
    assert.deepEqual(likes.getLibraryLikedTrackIds(), []);
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("entity-level local favorites sync track likes and hydrate classical entities via HTTP routes", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-entity-favorites-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const database = await import("./index");
  const likes = await import("./libraryLikes");
  const classicalIndex = await import("./classicalIndex");
  const { buildHeadlessRoutes } = await import("../atom/headless/routes");
  try {
    database.initDatabase();
    const insert = database.getDb().prepare(
      `INSERT INTO tracks
        (id, path, title, track, disc, artists, album, duration, composer, work_id, work_title, conductor, ensemble, file_size, scanned_at)
       VALUES (?, ?, ?, ?, 1, '[]', ?, 300000, ?, ?, ?, ?, ?, 1024, 1000)`,
    );
    insert.run(
      "t1",
      "/music/beethoven/01.flac",
      "Symphony No. 5 - I. Allegro con brio",
      1,
      JSON.stringify({ name: "Beethoven Symphonies", year: 1975 }),
      "Ludwig van Beethoven",
      "work-op67",
      "Symphony No. 5, Op. 67",
      "Carlos Kleiber",
      "Wiener Philharmoniker",
    );
    classicalIndex.rebuildClassicalIndexes();

    const works = classicalIndex.getWorks();
    const composers = classicalIndex.getComposers();
    const performers = classicalIndex.getPerformers();
    const albums = database.getAlbumList();
    const workDetail = classicalIndex.getWorkDetail(works[0].id);
    assert.ok(workDetail && workDetail.recordings.length === 1);

    const app = buildHeadlessRoutes();

    const badRes = await app.request("/library/favorites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entityType: "invalid", entityId: "x", liked: true }),
    });
    assert.equal(badRes.status, 400);

    for (const [entityType, entityId] of [
      ["track", "t1"],
      ["work", works[0].id],
      ["recording", workDetail.recordings[0].id],
      ["composer", composers[0].id],
      ["album", albums[0].id],
      ["performer", performers[0].id],
      ["work", "stale-missing-work-id"],
    ] as const) {
      const res = await app.request("/library/favorites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityType, entityId, liked: true }),
      });
      assert.equal(res.status, 200);
    }

    assert.deepEqual(likes.getLibraryLikedTrackIds(), ["t1"]);

    const snapRes = await app.request("/library/favorites");
    assert.equal(snapRes.status, 200);
    const { data: snap } = (await snapRes.json()) as {
      data: ReturnType<typeof likes.getLocalFavoritesSnapshot>;
    };
    assert.equal(snap.tracks.length, 1);
    assert.equal(snap.works.length, 1);
    assert.equal(snap.recordings.length, 1);
    assert.equal(snap.composers.length, 1);
    assert.equal(snap.albums.length, 1);
    assert.equal(snap.performers.length, 1);

    const filteredRes = await app.request("/library/favorites?type=work");
    assert.equal(filteredRes.status, 200);
    const { data: filtered } = (await filteredRes.json()) as {
      data: ReturnType<typeof likes.getLocalFavoritesSnapshot>;
    };
    assert.equal(filtered.works.length, 1);
    assert.equal(filtered.tracks.length, 0);

    likes.setEntityFavorite("track", "t1", false);
    assert.deepEqual(likes.getLibraryLikedTrackIds(), []);
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});
