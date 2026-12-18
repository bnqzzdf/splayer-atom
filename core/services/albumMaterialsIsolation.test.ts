import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createLocalAlbumId } from "../utils/localAlbum";

test("syncAlbumMaterials isolates sibling CD folders and syncBoxSetRootMaterials scans art/volumes", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-mat-iso-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const musicRoot = path.join(dataDir, "music");
  const boxRoot = path.join(musicRoot, "Beethoven 118CD");
  const sectionDir = path.join(boxRoot, "FLAC", "(001-023) Orchestral Music");
  const cd1Dir = path.join(sectionDir, "CD 001");
  const cd2Dir = path.join(sectionDir, "CD 002");
  const artDir = path.join(boxRoot, "art");
  const volumesDir = path.join(artDir, "volumes");

  mkdirSync(cd1Dir, { recursive: true });
  mkdirSync(cd2Dir, { recursive: true });
  mkdirSync(volumesDir, { recursive: true });

  const track1 = path.join(cd1Dir, "01.flac");
  const track2 = path.join(cd2Dir, "01.flac");
  const cover1 = path.join(cd1Dir, "COVER.JPG");
  const cover2 = path.join(cd2Dir, "COVER.JPG");
  const sharedSectionPdf = path.join(sectionDir, "SectionNotes.pdf");
  const boxCover = path.join(boxRoot, "cover.jpg");
  const boxIndexImg = path.join(artDir, "12 disc index 1.jpg");
  const volumeImg = path.join(volumesDir, "4837652 symphonies.jpg");

  writeFileSync(track1, "fake");
  writeFileSync(track2, "fake");
  writeFileSync(cover1, "img1");
  writeFileSync(cover2, "img2");
  writeFileSync(sharedSectionPdf, "%PDF-1.4\n%fake");
  writeFileSync(boxCover, "box");
  writeFileSync(boxIndexImg, "idx");
  writeFileSync(volumeImg, "vol");

  Reflect.set(globalThis, Symbol.for("splayer.mat-iso-engine"), {
    scanDirs() {},
    cancelScan() {},
  });
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "./engine" && context.parentURL?.endsWith("/services/scanner.ts")) {
        return {
          url: 'data:text/javascript,export const getEngine=()=>globalThis[Symbol.for("splayer.mat-iso-engine")]',
          shortCircuit: true,
        };
      }
      return nextResolve(specifier, context);
    },
  });

  const database = await import("@main/database");
  const scanner = await import("./scanner");

  try {
    database.initDatabase();

    const album1Id = createLocalAlbumId("Symphonies 1 & 2", track1);
    const album2Id = createLocalAlbumId("Symphonies 3 & 4", track2);

    database.upsertTracks([
      {
        id: "t-cd1",
        path: track1,
        title: "Sym 1",
        track: 1,
        disc: 1,
        artists: [{ name: "Karajan" }],
        album: { id: album1Id, name: "Symphonies 1 & 2", year: 2020 },
        duration: 300_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 1,
        ctime: 1,
        genre: "Classical",
      },
      {
        id: "t-cd2",
        path: track2,
        title: "Sym 3",
        track: 1,
        disc: 2,
        artists: [{ name: "Karajan" }],
        album: { id: album2Id, name: "Symphonies 3 & 4", year: 2020 },
        duration: 300_000,
        codec: "flac",
        sampleRate: 44_100,
        bitsPerSample: 16,
        channels: 2,
        fileSize: 100,
        mtime: 1,
        ctime: 1,
        genre: "Classical",
      },
    ]);

    await scanner.syncAlbumMaterials([musicRoot]);

    const cd1Mats = database.getAlbumMaterials(album1Id);
    const cd2Mats = database.getAlbumMaterials(album2Id);
    assert.deepEqual(
      cd1Mats.map((m) => m.path).sort(),
      [cover1, sharedSectionPdf].sort(),
    );
    assert.deepEqual(
      cd2Mats.map((m) => m.path).sort(),
      [cover2, sharedSectionPdf].sort(),
    );

    const boxes = database.applyBoxSetOverride({
      action: "include",
      rootDir: boxRoot,
      title: "Beethoven 118CD",
    });
    const box = boxes.find((b) => b.title === "Beethoven 118CD");
    assert.ok(box);

    await scanner.syncBoxSetRootMaterials([musicRoot]);
    const detail = database.getBoxSetDetail(box.id);
    assert.ok(detail);
    assert.deepEqual(
      detail.materials.map((m) => m.path).sort(),
      [boxCover, boxIndexImg, volumeImg, sharedSectionPdf].sort(),
    );
  } finally {
    hooks.deregister();
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});
