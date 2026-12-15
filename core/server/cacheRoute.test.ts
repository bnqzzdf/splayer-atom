import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Hono } from "hono";
import { createDynamicCacheRoute } from "./cacheRoute";

test("image cache route survives late directory creation and follows cache root changes", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "splayer-atom-cache-route-"));
  let root = path.join(temp, "first", "covers");
  const app = new Hono();
  app.use(
    "/cache/covers/*",
    createDynamicCacheRoute("/cache/covers", () => root),
  );

  try {
    const missRes = await app.request("/cache/covers/cover.jpg");
    assert.equal(missRes.status, 404);
    assert.equal(missRes.headers.get("cache-control"), "no-store");

    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, "cover.jpg"), "first");
    const hitRes = await app.request("/cache/covers/cover.jpg");
    assert.equal(await hitRes.text(), "first");
    assert.equal(hitRes.headers.get("cache-control"), "public, max-age=31536000, immutable");

    root = path.join(temp, "second", "covers");
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, "cover.jpg"), "second");
    assert.equal(await (await app.request("/cache/covers/cover.jpg")).text(), "second");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("image cache route can rebuild a missing file before serving it", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "splayer-atom-cache-repair-"));
  const root = path.join(temp, "covers");
  const app = new Hono();
  let repairs = 0;
  app.use(
    "/cache/covers/*",
    createDynamicCacheRoute(
      "/cache/covers",
      () => root,
      async (relativePath) => {
        repairs++;
        await mkdir(root, { recursive: true });
        await writeFile(path.join(root, relativePath), "rebuilt");
        return true;
      },
    ),
  );

  try {
    const response = await app.request("/cache/covers/cover.jpg");
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "rebuilt");
    assert.equal(repairs, 1);

    assert.equal(await (await app.request("/cache/covers/cover.jpg")).text(), "rebuilt");
    assert.equal(repairs, 1);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
