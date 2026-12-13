import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import {
  createLocalAlbumId,
  inferDiscNumberFromPath,
  isDiscDirectoryName,
  localAlbumRoot,
} from "./localAlbum";

test("localAlbum recognizes extended disc/volume/part/book and Roman numeral labels", () => {
  assert.equal(inferDiscNumberFromPath("/music/Bach/Vol. 3/01.flac"), 3);
  assert.equal(inferDiscNumberFromPath("/music/Bach/Volume II/01.flac"), 2);
  assert.equal(inferDiscNumberFromPath("/music/Bach/Book IV - Preludes/01.flac"), 4);
  assert.equal(inferDiscNumberFromPath("/music/Opera/Part 2/01.flac"), 2);
  assert.equal(isDiscDirectoryName("Box 1"), true);
  assert.equal(isDiscDirectoryName("CD 12 - Late Quartets"), true);
  assert.equal(isDiscDirectoryName("Artwork"), false);
});

test("localAlbumRoot strips up to two nested box/disc levels while keeping single-disc albums stable", () => {
  assert.equal(
    localAlbumRoot("/music/Karajan/Box 1/CD 01/01.flac"),
    path.resolve("/music/Karajan"),
  );
  assert.equal(
    localAlbumRoot("/music/Karajan/Box 1/CD 02/01.flac"),
    path.resolve("/music/Karajan"),
  );
  assert.equal(
    createLocalAlbumId("Karajan 1960s", "/music/Karajan/Box 1/CD 01/01.flac"),
    createLocalAlbumId("Karajan 1960s", "/music/Karajan/Box 2/CD 15/01.flac"),
  );
  assert.equal(
    localAlbumRoot("/music/Single Album/01.flac"),
    path.resolve("/music/Single Album"),
  );
});
