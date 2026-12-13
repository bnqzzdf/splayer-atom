import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { PlaylistDetail } from "@shared/types/playlist";

test("work-grouped local playlists append in order, project workGroups, and support atomic reorder", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-playlists-work-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const database = await import("./index");
  const playlists = await import("./playlists");
  const { buildHeadlessRoutes } = await import("../atom/headless/routes");
  try {
    database.initDatabase();
    const insert = database.getDb().prepare(
      `INSERT INTO tracks
        (id, path, title, track, disc, artists, album, duration, composer, work_id, work_title, file_size, scanned_at)
       VALUES (?, ?, ?, ?, 1, '[]', ?, ?, ?, ?, ?, 1024, 1000)`,
    );
    const albumJson = JSON.stringify({ name: "Beethoven Concert" });
    insert.run("s5-1", "/m/s5-1.flac", "Sym 5 - I", 1, albumJson, 420000, "Ludwig van Beethoven", "op67", "Symphony No. 5, Op. 67");
    insert.run("s5-2", "/m/s5-2.flac", "Sym 5 - II", 2, albumJson, 540000, "Ludwig van Beethoven", "op67", "Symphony No. 5, Op. 67");
    insert.run("s7-1", "/m/s7-1.flac", "Sym 7 - I", 3, albumJson, 600000, "Ludwig van Beethoven", "op92", "Symphony No. 7, Op. 92");
    insert.run("s7-2", "/m/s7-2.flac", "Sym 7 - II", 4, albumJson, 480000, "Ludwig van Beethoven", "op92", "Symphony No. 7, Op. 92");
    insert.run("encore", "/m/enc.flac", "Bagatelle", 5, albumJson, 180000, "Ludwig van Beethoven", null, null);

    const created = playlists.createPlaylist({ type: "local", title: "Evening Concert" });
    const app = buildHeadlessRoutes();

    const add1 = await app.request(`/playlists/${created.id}/works`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trackIds: ["s5-1", "s5-2"] }),
    });
    assert.equal(add1.status, 200);

    const add2 = await app.request(`/playlists/${created.id}/works`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trackIds: ["s7-1", "s7-2"], groupId: "grp-sym7" }),
    });
    assert.equal(add2.status, 200);
    const { data: afterTwo } = (await add2.json()) as { data: PlaylistDetail };
    assert.deepEqual(
      afterTwo.tracks.map((t) => t.id),
      ["s5-1", "s5-2", "s7-1", "s7-2"],
    );
    assert.equal(afterTwo.workGroups?.length, 2);
    assert.equal(afterTwo.workGroups?.[0].startIndex, 0);
    assert.equal(afterTwo.workGroups?.[0].durationMs, 960000);
    assert.equal(afterTwo.workGroups?.[1].groupId, "grp-sym7");
    assert.equal(afterTwo.workGroups?.[1].startIndex, 2);

    playlists.addPlaylistTracks(created.id, ["encore"], { position: "append" });

    const reorderWork = await app.request(`/playlists/${created.id}/reorder`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fromIndex: 2, toIndex: 0, count: 2 }),
    });
    assert.equal(reorderWork.status, 200);
    const { data: reordered } = (await reorderWork.json()) as { data: PlaylistDetail };
    assert.deepEqual(
      reordered.tracks.map((t) => t.id),
      ["s7-1", "s7-2", "s5-1", "s5-2", "encore"],
    );
    assert.equal(reordered.workGroups?.[0].groupId, "grp-sym7");
    assert.equal(reordered.workGroups?.[0].startIndex, 0);
    assert.equal(reordered.workGroups?.[1].startIndex, 2);

    const reorderSingle = await app.request(`/playlists/${created.id}/reorder`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fromIndex: 4, toIndex: 0, count: 1 }),
    });
    assert.equal(reorderSingle.status, 200);
    const { data: afterSingle } = (await reorderSingle.json()) as { data: PlaylistDetail };
    assert.deepEqual(
      afterSingle.tracks.map((t) => t.id),
      ["encore", "s7-1", "s7-2", "s5-1", "s5-2"],
    );

    const notFound = await app.request("/playlists/missing/works", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trackIds: ["s5-1"] }),
    });
    assert.equal(notFound.status, 404);

    const badReorder = await app.request(`/playlists/${created.id}/reorder`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fromIndex: 10, toIndex: 0, count: 1 }),
    });
    assert.equal(badReorder.status, 400);
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});
