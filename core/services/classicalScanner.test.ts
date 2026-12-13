import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { WSContext } from "hono/ws";
import type { JsScanEvent, JsScannedTrack } from "@splayer/audio-engine";
import type {
  AlbumClassicalDetail,
  LocalMetadataStatus,
  LocalQuickSearchResult,
  ScanProgress,
} from "@shared/types/library";

test("scanner indexes classical tags, album materials, and serves compat classical routes", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-classical-scan-data-"));
  const root = mkdtempSync(path.join(tmpdir(), "splayer-classical-scan-root-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const albumDir = path.join(root, "Beethoven Symphonies");
  const discDir = path.join(albumDir, "CD1");
  const scansDir = path.join(albumDir, "Scans");
  mkdirSync(discDir, { recursive: true });
  mkdirSync(scansDir, { recursive: true });

  const track1Path = path.join(discDir, "01.flac");
  const track2Path = path.join(discDir, "02.flac");
  const bookletPath = path.join(albumDir, "Booklet.pdf");
  const scanPath = path.join(scansDir, "page01.png");
  const logPath = path.join(discDir, "eac.log");
  writeFileSync(track1Path, "flac1");
  writeFileSync(track2Path, "flac2");
  writeFileSync(bookletPath, "%PDF-1.7\nbooklet");
  writeFileSync(
    scanPath,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl9ZQAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  writeFileSync(logPath, "Exact Audio Copy log\n");

  let callback!: (event: JsScanEvent) => void;
  const engineKey = Symbol.for("splayer.classical-scanner-engine");
  Reflect.set(globalThis, engineKey, {
    scanDirs(_dirs: string[], listener: typeof callback) {
      callback = listener;
    },
    probeSacdTracks: async () => [],
    cancelScan() {},
  });
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "./engine" && context.parentURL?.endsWith("/services/scanner.ts")) {
        return {
          url: 'data:text/javascript,export const getEngine=()=>globalThis[Symbol.for("splayer.classical-scanner-engine")]',
          shortCircuit: true,
        };
      }
      return nextResolve(specifier, context);
    },
  });

  const database = await import("@main/database");
  const scanner = await import("./scanner");
  const { buildAtomCompatRoutes } = await import("@main/atom/compat/routes");
  const { addWsClient, removeWsClient } = await import("@main/server/broadcast");

  let resolveDone: ((progress: ScanProgress) => void) | null = null;
  const ws = new WSContext({
    readyState: 1,
    close() {},
    send(payload) {
      const event = JSON.parse(String(payload));
      if (event.type === "libraryScanProgress" && event.data.phase === "done") {
        resolveDone?.(event.data);
        resolveDone = null;
      }
    },
  });
  addWsClient(ws);

  try {
    database.initDatabase();

    const makeNativeTrack = (
      filePath: string,
      trackNum: number,
      movementName: string,
    ): JsScannedTrack =>
      ({
        path: filePath,
        title: movementName,
        artist: "Herbert von Karajan",
        albumArtist: "Herbert von Karajan",
        album: "Beethoven: Symphonies",
        year: 1963,
        track: trackNum,
        disc: 1,
        duration: 420,
        codec: "flac",
        sampleRate: 96_000,
        bitRate: 2_800_000,
        channels: 2,
        bitsPerSample: 24,
        fileSize: 1000,
        mtime: 10,
        ctime: 10,
        composers: ["Ludwig van Beethoven"],
        artistsList: ["Herbert von Karajan", "Berliner Philharmoniker"],
        conductors: ["Herbert von Karajan"],
        ensembles: ["Berliner Philharmoniker"],
        performers: ["Herbert von Karajan (conductor)"],
        genres: ["Classical"],
        work: "Symphony No. 5 in C minor, Op. 67",
        movementName,
        movementNumber: trackNum,
        movementTotal: 4,
        discSubtitle: "Symphonies Nos. 5 & 6",
        label: "Deutsche Grammophon",
        catalogNumber: "463 088-2",
        recordingDate: "1962-03-10",
        mbWorkId: "mb-beethoven-op67",
      }) as JsScannedTrack;

    scanner.startScan([root], false);
    const donePromise = new Promise<ScanProgress>((resolve) => {
      resolveDone = resolve;
    });
    callback({
      eventType: "progress",
      total: 2,
      scanned: 2,
      tracks: [
        makeNativeTrack(track1Path, 1, "I. Allegro con brio"),
        makeNativeTrack(track2Path, 2, "II. Andante con moto"),
      ],
    });
    callback({ eventType: "done", total: 2, scanned: 2 });
    const progress = await donePromise;
    assert.equal(progress.changed, true);

    const expectedTrack1Id = createHash("sha256").update(track1Path).digest("hex").slice(0, 16);
    const tracks = database.getAllTracks();
    assert.equal(tracks.length, 2);
    assert.equal(tracks[0]!.id, expectedTrack1Id);
    assert.equal(tracks[0]!.composer, "Ludwig van Beethoven");
    assert.equal(tracks[0]!.workTitle, "Symphony No. 5 in C minor, Op. 67");
    assert.equal(tracks[0]!.movementTitle, "I. Allegro con brio");
    assert.equal(tracks[0]!.conductor, "Herbert von Karajan");
    assert.equal(tracks[0]!.ensemble, "Berliner Philharmoniker");
    assert.equal(tracks[0]!.discSubtitle, "Symphonies Nos. 5 & 6");
    assert.equal(tracks[0]!.label, "Deutsche Grammophon");

    const albumId = tracks[0]!.album!.id!;
    const app = buildAtomCompatRoutes();

    const classicalRes = await app.request(
      `http://core.test/library/albums/${encodeURIComponent(albumId)}/classical`,
    );
    assert.equal(classicalRes.status, 200);
    const { data: classical } = (await classicalRes.json()) as { data: AlbumClassicalDetail };
    assert.equal(classical.hasClassicalGrouping, true);
    assert.equal(classical.works.length, 1);
    assert.equal(classical.works[0]!.source, "tag");
    assert.deepEqual(
      classical.materials.map((m) => [m.kind, m.tier]),
      [
        ["booklet_pdf", "primary"],
        ["scan_image", "primary"],
        ["rip_log", "secondary"],
      ],
    );

    const statusRes = await app.request("http://core.test/library/metadata-status");
    assert.equal(statusRes.status, 200);
    const { data: status } = (await statusRes.json()) as { data: LocalMetadataStatus };
    assert.equal(status.totalTracks, 2);
    assert.equal(status.staleTracks, 0);
    assert.equal(status.needsRefresh, false);

    const quickRes = await app.request(
      `http://core.test/library/quick-search?q=${encodeURIComponent("Op.67")}&limit=5`,
    );
    assert.equal(quickRes.status, 200);
    const { data: quick } = (await quickRes.json()) as { data: LocalQuickSearchResult };
    assert.equal(quick.works.length, 1);
    assert.equal(quick.tracks.length, 2);
  } finally {
    removeWsClient(ws);
    database.closeDatabase();
    hooks.deregister();
    Reflect.deleteProperty(globalThis, engineKey);
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
