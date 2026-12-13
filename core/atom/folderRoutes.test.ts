import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("Folder HTTP routes keep material streaming and path authorization inside library roots", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-folder-routes-data-"));
  const root = mkdtempSync(path.join(tmpdir(), "splayer-folder-routes-root-"));
  const outside = mkdtempSync(path.join(tmpdir(), "splayer-folder-routes-outside-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const pdf = path.join(root, "Booklet.pdf");
  const textFile = path.join(root, "Rip.log");
  const outsidePdf = path.join(outside, "secret.pdf");
  const albumDir = path.join(root, "Album");
  const emptyDir = path.join(root, "Empty");
  const outsideLink = path.join(root, "Outside Link");
  mkdirSync(albumDir);
  mkdirSync(emptyDir);
  symlinkSync(outside, outsideLink, "dir");
  writeFileSync(pdf, "%PDF-1.7\n0123456789");
  writeFileSync(textFile, "Exact Audio Copy\nOK\n");
  writeFileSync(outsidePdf, "%PDF-1.7\noutside");
  writeFileSync(
    path.join(albumDir, "Folder.png"),
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl9ZQAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  utimesSync(albumDir, 1_000, 1_000);
  utimesSync(emptyDir, 2_000, 2_000);
  utimesSync(pdf, 3_000, 3_000);
  utimesSync(textFile, 4_000, 4_000);

  const database = await import("@main/database");
  const { store } = await import("@main/store");
  const { buildFolderRoutes } = await import("./folderRoutes");

  try {
    database.initDatabase();
    store.set("library.scanDirs", [root]);
    store.set("library.pinnedFolders", []);
    const app = buildFolderRoutes();

    const rootsResponse = await app.request("http://folder.test/library/folders/roots");
    assert.equal(rootsResponse.status, 200);
    const roots = (await rootsResponse.json()) as {
      roots: Array<{ path: string; available: boolean }>;
    };
    assert.equal(roots.roots[0]?.path, root);
    assert.equal(roots.roots[0]?.available, true);

    const browseResponse = await app.request(
      `http://folder.test/library/folders/browse?path=${encodeURIComponent(root)}`,
    );
    assert.equal(browseResponse.status, 200);
    const browse = (await browseResponse.json()) as {
      entries: Array<{ kind: string; path: string }>;
    };
    assert.ok(browse.entries.some((entry) => entry.kind === "material" && entry.path === pdf));
    assert.ok(browse.entries.some((entry) => entry.kind === "material" && entry.path === textFile));

    const sortedBrowseResponse = await app.request(
      "http://folder.test/library/folders/browse?path=" +
        encodeURIComponent(root) +
        "&sort=mtime&order=desc",
    );
    assert.equal(sortedBrowseResponse.status, 200);
    const sortedBrowse = (await sortedBrowseResponse.json()) as {
      entries: Array<{ kind: string; name: string; path: string; mtime: number; size?: number }>;
    };
    assert.deepEqual(
      sortedBrowse.entries.map((entry) => entry.name),
      ["Empty", "Album", "Rip.log", "Booklet.pdf"],
      "HTTP browse sorting keeps entry groups fixed while applying the requested direction",
    );
    assert.ok(sortedBrowse.entries.every((entry) => Number.isFinite(entry.mtime)));
    assert.ok(
      sortedBrowse.entries
        .filter((entry) => entry.kind === "material")
        .every((entry) => typeof entry.size === "number"),
    );

    const invalidSortResponse = await app.request(
      "http://folder.test/library/folders/browse?path=" + encodeURIComponent(root) + "&sort=title",
    );
    assert.equal(invalidSortResponse.status, 400);
    assert.deepEqual(await invalidSortResponse.json(), { error: "FOLDER_BROWSE_SORT_INVALID" });

    const invalidOrderResponse = await app.request(
      "http://folder.test/library/folders/browse?path=" +
        encodeURIComponent(root) +
        "&order=sideways",
    );
    assert.equal(invalidOrderResponse.status, 400);
    assert.deepEqual(await invalidOrderResponse.json(), { error: "FOLDER_BROWSE_ORDER_INVALID" });

    const filteredBrowseResponse = await app.request(
      `http://folder.test/library/folders/browse?path=${encodeURIComponent(root)}&filter=booklet`,
    );
    assert.equal(filteredBrowseResponse.status, 200);
    const filteredBrowse = (await filteredBrowseResponse.json()) as {
      entries: Array<{ path: string }>;
    };
    assert.deepEqual(
      filteredBrowse.entries.map((entry) => entry.path),
      [pdf],
    );

    const emptyDirectoryThumb = await app.request(
      `http://folder.test/library/folders/directory/thumbnail?path=${encodeURIComponent(emptyDir)}`,
    );
    assert.equal(emptyDirectoryThumb.status, 404);
    assert.equal(emptyDirectoryThumb.headers.get("cache-control"), "no-store");

    const outsideDirectoryThumb = await app.request(
      `http://folder.test/library/folders/directory/thumbnail?path=${encodeURIComponent(outside)}`,
    );
    assert.equal(outsideDirectoryThumb.status, 403);

    const escapedBrowse = await app.request(
      `http://folder.test/library/folders/browse?path=${encodeURIComponent(outsideLink)}`,
    );
    assert.equal(escapedBrowse.status, 403);

    const escapedScan = await app.request("http://folder.test/library/folders/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: outsideLink, incremental: true }),
    });
    assert.equal(escapedScan.status, 403);

    const rangeResponse = await app.request(
      `http://folder.test/library/folders/material?path=${encodeURIComponent(pdf)}`,
      { headers: { Range: "bytes=0-3" } },
    );
    assert.equal(rangeResponse.status, 206);
    assert.equal(rangeResponse.headers.get("accept-ranges"), "bytes");
    assert.equal(rangeResponse.headers.get("content-range"), "bytes 0-3/19");
    assert.equal(await rangeResponse.text(), "%PDF");

    const invalidRange = await app.request(
      `http://folder.test/library/folders/material?path=${encodeURIComponent(pdf)}`,
      { headers: { Range: "bytes=999-1000" } },
    );
    assert.equal(invalidRange.status, 416);
    assert.equal(invalidRange.headers.get("content-range"), "bytes */19");

    const textResponse = await app.request(
      `http://folder.test/library/folders/material/text?path=${encodeURIComponent(textFile)}`,
    );
    assert.equal(textResponse.status, 200);
    const textBody = (await textResponse.json()) as { text: string; truncated: boolean };
    assert.match(textBody.text, /Exact Audio Copy/);
    assert.equal(textBody.truncated, false);

    const outsideResponse = await app.request(
      `http://folder.test/library/folders/material?path=${encodeURIComponent(outsidePdf)}`,
    );
    assert.equal(outsideResponse.status, 403);

    const locationResponse = await app.request("http://folder.test/library/folders/location", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        track: {
          id: "local-file",
          source: "local",
          path: path.join(root, "track.flac"),
          title: "Track",
          artists: [],
          duration: 0,
        },
      }),
    });
    assert.equal(locationResponse.status, 200);
    const location = (await locationResponse.json()) as { path: string; focusPath: string };
    assert.equal(location.path, root);
    assert.equal(location.focusPath, path.join(root, "track.flac"));

    const invalidBatch = await app.request("http://folder.test/library/folders/batch/queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targets: [{ kind: "path" }] }),
    });
    assert.equal(invalidBatch.status, 400);

    const invalidBatchPlaylist = await app.request(
      "http://folder.test/library/folders/batch/playlist",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playlistId: "x", targets: [] }),
      },
    );
    assert.equal(invalidBatchPlaylist.status, 400);
  } finally {
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("Folder HTTP routes classify disk EIO as 503 { code: EIO } while preserving 400/403/404/409", async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "splayer-folder-eio-data-"));
  const root = mkdtempSync(path.join(tmpdir(), "splayer-folder-eio-root-"));
  const outside = mkdtempSync(path.join(tmpdir(), "splayer-folder-eio-outside-"));
  const previousDataDir = process.env.ATOM_DATA_DIR;
  process.env.ATOM_DATA_DIR = dataDir;

  const pdf = path.join(root, "Booklet.pdf");
  const rangedPdf = path.join(root, "RangedBooklet.pdf");
  const textFile = path.join(root, "Rip.log");
  const imageFile = path.join(root, "Scan.png");
  const badDir = path.join(root, "FailingDiskDir");
  const disguisedPdf = path.join(root, "Disguised.pdf");
  const healthyLog = path.join(root, "Healthy.log");
  const missingDir = path.join(root, "DoesNotExist");
  mkdirSync(badDir);
  writeFileSync(pdf, "%PDF-1.7\n0123456789");
  writeFileSync(rangedPdf, "%PDF-1.7\n0123456789abcdef");
  writeFileSync(textFile, "Exact Audio Copy\nOK\n");
  writeFileSync(healthyLog, "Healthy log\n");
  writeFileSync(
    imageFile,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl9ZQAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  writeFileSync(disguisedPdf, "not a pdf header");

  const makeEioError = (syscall: string): NodeJS.ErrnoException => {
    const err = new Error(`EIO: i/o error, ${syscall}`) as NodeJS.ErrnoException;
    err.code = "EIO";
    err.errno = -5;
    err.syscall = syscall;
    return err;
  };

  const database = await import("@main/database");
  const { store } = await import("@main/store");
  const { buildFolderRoutes, isDiskIoError } = await import("./folderRoutes");

  const originalOpen = fsp.open;
  const originalReadFile = fsp.readFile;
  const originalStat = fsp.stat;

  try {
    assert.equal(isDiskIoError(makeEioError("read")), true);
    assert.equal(isDiskIoError({ errno: -5 }), true);
    assert.equal(isDiskIoError(new Error("Input/output error (os error 5)")), true);
    assert.equal(
      isDiskIoError(new Error("wrapper", { cause: makeEioError("open") })),
      true,
    );
    assert.equal(isDiskIoError(new Error("FOLDER_CURSOR_STALE")), false);
    assert.equal(isDiskIoError(new Error("FOLDER_PATH_OUTSIDE_LIBRARY_ROOT")), false);
    assert.equal(isDiskIoError(new Error("FOLDER_MATERIAL_NOT_FOUND")), false);
    assert.equal(isDiskIoError(new Error("FOLDER_MATERIAL_CONTENT_MISMATCH")), false);

    database.initDatabase();
    store.set("library.scanDirs", [root]);
    store.set("library.pinnedFolders", []);
    const app = buildFolderRoutes();

    let rangedOpenCount = 0;
    fsp.open = (async (filePath: Parameters<typeof fsp.open>[0], ...rest: unknown[]) => {
      const target = String(filePath);
      if (target === pdf || target === textFile) {
        throw makeEioError("read");
      }
      if (target === rangedPdf) {
        rangedOpenCount++;
        if (rangedOpenCount >= 2) {
          throw makeEioError("read");
        }
      }
      return (originalOpen as (...args: unknown[]) => ReturnType<typeof fsp.open>)(
        filePath,
        ...rest,
      );
    }) as typeof fsp.open;

    fsp.readFile = (async (filePath: Parameters<typeof fsp.readFile>[0], ...rest: unknown[]) => {
      if (String(filePath) === imageFile) {
        throw makeEioError("read");
      }
      return (originalReadFile as (...args: unknown[]) => ReturnType<typeof fsp.readFile>)(
        filePath,
        ...rest,
      );
    }) as typeof fsp.readFile;

    fsp.stat = (async (filePath: Parameters<typeof fsp.stat>[0], ...rest: unknown[]) => {
      if (String(filePath) === badDir) {
        throw makeEioError("stat");
      }
      return (originalStat as (...args: unknown[]) => ReturnType<typeof fsp.stat>)(
        filePath,
        ...rest,
      );
    }) as typeof fsp.stat;

    const materialRes = await app.request(
      `http://folder.test/library/folders/material?path=${encodeURIComponent(pdf)}`,
    );
    assert.equal(materialRes.status, 503);
    const materialBody = (await materialRes.json()) as { code?: string; error?: string };
    assert.equal(materialBody.code, "EIO");
    assert.match(materialBody.error ?? "", /EIO/);

    const headMaterialRes = await app.request(
      `http://folder.test/library/folders/material?path=${encodeURIComponent(pdf)}`,
      { method: "HEAD" },
    );
    assert.equal(headMaterialRes.status, 503);

    const rangedRes = await app.request(
      `http://folder.test/library/folders/material?path=${encodeURIComponent(rangedPdf)}`,
      { headers: { Range: "bytes=8-15" } },
    );
    assert.equal(rangedRes.status, 503);
    assert.equal(((await rangedRes.json()) as { code?: string }).code, "EIO");

    const textRes = await app.request(
      `http://folder.test/library/folders/material/text?path=${encodeURIComponent(textFile)}`,
    );
    assert.equal(textRes.status, 503);
    const textBody = (await textRes.json()) as { code?: string; error?: string };
    assert.equal(textBody.code, "EIO");
    assert.match(textBody.error ?? "", /EIO/);

    const thumbRes = await app.request(
      `http://folder.test/library/folders/material/thumbnail?path=${encodeURIComponent(imageFile)}`,
    );
    assert.equal(thumbRes.status, 503);
    const thumbBody = (await thumbRes.json()) as { code?: string; error?: string };
    assert.equal(thumbBody.code, "EIO");
    assert.match(thumbBody.error ?? "", /EIO/);

    const browseEioRes = await app.request(
      `http://folder.test/library/folders/browse?path=${encodeURIComponent(badDir)}`,
    );
    assert.equal(browseEioRes.status, 503);
    assert.equal(((await browseEioRes.json()) as { code?: string }).code, "EIO");

    const outsideRes = await app.request(
      `http://folder.test/library/folders/material?path=${encodeURIComponent(path.join(outside, "a.pdf"))}`,
    );
    assert.equal(outsideRes.status, 403);
    assert.equal(((await outsideRes.json()) as { code?: string }).code, undefined);

    const notFoundPinRes = await app.request("http://folder.test/library/folders/pins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: missingDir }),
    });
    assert.equal(notFoundPinRes.status, 404);

    const mismatchRes = await app.request(
      `http://folder.test/library/folders/material?path=${encodeURIComponent(disguisedPdf)}`,
    );
    assert.equal(mismatchRes.status, 400);
    assert.deepEqual(await mismatchRes.json(), { error: "FOLDER_MATERIAL_CONTENT_MISMATCH" });

    const firstPage = await app.request(
      `http://folder.test/library/folders/browse?path=${encodeURIComponent(root)}&limit=1`,
    );
    assert.equal(firstPage.status, 200);
    const firstJson = (await firstPage.json()) as { nextCursor?: string };
    assert.ok(firstJson.nextCursor);
    writeFileSync(path.join(root, "z-added.log"), "new\n");
    const staleRes = await app.request(
      `http://folder.test/library/folders/browse?path=${encodeURIComponent(root)}&limit=1&cursor=${encodeURIComponent(firstJson.nextCursor!)}`,
    );
    assert.equal(staleRes.status, 409);
    assert.deepEqual(await staleRes.json(), { error: "FOLDER_CURSOR_STALE" });
  } finally {
    fsp.open = originalOpen;
    fsp.readFile = originalReadFile;
    fsp.stat = originalStat;
    database.closeDatabase();
    if (previousDataDir === undefined) delete process.env.ATOM_DATA_DIR;
    else process.env.ATOM_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
