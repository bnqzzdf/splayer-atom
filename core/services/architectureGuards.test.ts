import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

const readRepo = (relPath: string): string => readFileSync(path.join(repoRoot, relPath), "utf8");

const walkFiles = (relDir: string, extensions: readonly string[], ignoreTests = true): string[] => {
  const results: string[] = [];
  const walk = (currentRel: string): void => {
    const abs = path.join(repoRoot, currentRel);
    for (const entry of readdirSync(abs)) {
      const childRel = path.posix.join(currentRel, entry);
      const childAbs = path.join(repoRoot, childRel);
      const st = statSync(childAbs);
      if (st.isDirectory()) {
        if (entry === "node_modules" || entry === "dist" || entry === "out" || entry === "target") {
          continue;
        }
        walk(childRel);
        continue;
      }
      if (!extensions.some((ext) => childRel.endsWith(ext))) continue;
      if (ignoreTests && (childRel.endsWith(".test.ts") || childRel.endsWith(".spec.ts"))) continue;
      results.push(childRel);
    }
  };
  walk(relDir);
  return results.sort();
};

test("repo-wide: no Electron, Desktop, or Host capability branch across core, src, or shared", () => {
  const files = [
    ...walkFiles("core", [".ts", ".mts"]),
    ...walkFiles("src", [".ts", ".tsx", ".vue"]),
    ...walkFiles("shared", [".ts", ".mts"]),
  ];
  const forbidden =
    /\b(?:ipcRenderer|ipcMain|hasHostCapability|isWebRemote|atomRuntime)\b|electron\/preload|electron-log|from\s+["']electron(?:\/|["'])/;
  const violations: string[] = [];
  for (const file of files) {
    const content = readRepo(file);
    const match = forbidden.exec(content);
    if (match) violations.push(`${file}: matched "${match[0]}"`);
  }
  assert.deepEqual(violations, [], `Electron/Desktop symbols detected:\n${violations.join("\n")}`);
});

test("host media ownership: Core HTTP DELETE routes never delete user music files", () => {
  const allowedDeleteRoutes = new Set([
    "/library/scan-dirs",
    "/library/folders/pins",
    "/library/metadata/overrides/:trackId",
    "/playlists/:id",
    "/playlists/:id/tracks",
    "/playlists",
    "/listenbrainz/link",
    "/streaming/server/:serverId",
    "/session/server/:serverId",
    "/session/queue/group/:groupId",
    "/session/queue/:index",
    "/session/queue",
    "/session/auto-close",
  ]);
  const routeFiles = [...walkFiles("core/atom", [".ts"]), ...walkFiles("core/server", [".ts"])];
  const routePattern = /\bapi\.delete\(\s*["'`]([^"'`]+)["'`]/g;
  const unexpected: string[] = [];
  for (const file of routeFiles) {
    const content = readRepo(file);
    for (const match of content.matchAll(routePattern)) {
      const route = match[1]!;
      if (!allowedDeleteRoutes.has(route)) unexpected.push(`${file}: DELETE ${route}`);
    }
  }
  assert.deepEqual(
    unexpected,
    [],
    `Unapproved DELETE route (host media files are user-owned):\n${unexpected.join("\n")}`,
  );
});

test("host media ownership: Core filesystem deletions are restricted to Atom-owned paths", () => {
  const allowedDeletionModules = new Set([
    "core/apis/musicbrainz.ts",
    "core/apis/qobuz/auth.ts",
    "core/apis/tidal/auth.ts",
    "core/atom/directInput.ts",
    "core/atom/exactInput.ts",
    "core/atom/upnp/media.ts",
    "core/plugins/registry.ts",
    "core/plugins/storage.ts",
    "core/services/cache.ts",
    "core/services/downloadManager.ts",
    "core/services/listenbrainz.ts",
    "core/services/songCache.ts",
  ]);
  const fsDeletePattern = /\b(?:fs|fsp)\.(?:rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync)\s*\(/;
  const violations: string[] = [];
  for (const file of walkFiles("core", [".ts", ".mts"])) {
    if (allowedDeletionModules.has(file)) continue;
    const content = readRepo(file);
    if (fsDeletePattern.test(content)) violations.push(file);
  }
  assert.deepEqual(
    violations,
    [],
    `Filesystem deletion outside Atom-owned cache/temp/staging/credential/plugin modules:\n${violations.join("\n")}`,
  );
});

test("Diretta strict Source Direct: direct runtime and bridge enforce DSP-free, realtime-safe path", () => {
  const directRuntime = readRepo("native/audio-engine-core/src/direct_runtime.rs");
  const direttaMod = readRepo("native/audio-engine-core/src/diretta/mod.rs");
  const bridgeCpp = readRepo("native/diretta-sys/src/bridge.cpp");
  const direttaBuildRs = readRepo("native/diretta-sys/build.rs");

  for (const [label, source] of [
    ["direct_runtime.rs", directRuntime],
    ["diretta/mod.rs", direttaMod],
  ] as const) {
    const codeBeforeTests = source.split("#[cfg(test)]")[0] ?? source;
    for (const forbidden of [
      "crate::dsp",
      "resampler",
      "Resampler",
      "equalizer",
      "Equalizer",
      "replaygain",
      "ReplayGain",
      "dsd2pcm",
      "DSD2PCM",
      "DoP",
    ]) {
      assert.ok(
        !codeBeforeTests.includes(forbidden),
        `${label} must not reference sample-altering/fallback symbol "${forbidden}"`,
      );
    }
  }

  const pullBody = bridgeCpp
    .split("bool pull(diretta_stream& stream)")[1]
    ?.split("const void* retain(")[0];
  assert.ok(pullBody, "DirectSource::pull callback must exist in bridge.cpp");
  for (const forbidden of [
    "malloc",
    "calloc",
    "realloc",
    "new ",
    "memcpy",
    "resize(",
    "push_back",
    "std::string",
    "std::vector",
    "mutex",
    "lock_guard",
    "unique_lock",
    "printf",
    "fprintf",
    "std::cout",
    "std::cerr",
    "discover",
    "atom_diretta_scan",
    "setStream",
  ]) {
    assert.ok(
      !pullBody.includes(forbidden),
      `Diretta realtime pull callback must not contain "${forbidden}"`,
    );
  }

  assert.doesNotMatch(direttaBuildRs, /home_dir|\bHOME\b|USERPROFILE/);
  const nativeRustFiles = [
    ...walkFiles("native/audio-engine-core/src", [".rs"]),
    ...walkFiles("native/audio-engine/src", [".rs"]),
    ...walkFiles("native/diretta-sys/src", [".rs", ".cpp", ".c"]),
  ];
  for (const file of nativeRustFiles) {
    assert.doesNotMatch(
      readRepo(file),
      /cfg\s*\(\s*atom_diretta\s*\)/,
      `${file} must not reintroduce crate-local cfg(atom_diretta)`,
    );
  }
  const bridgeCppFiles = readdirSync(path.join(repoRoot, "native/diretta-sys/src")).filter((f) =>
    f.endsWith(".cpp"),
  );
  assert.deepEqual(bridgeCppFiles, ["bridge.cpp"]);
});

test("Qobuz / TIDAL Rust protocol boundary: single N-API entry, no TS fallback, 0600 credentials", () => {
  const napiRs = readRepo("native/streaming-api/src/napi.rs");
  const napiExports = [...napiRs.matchAll(/#\[napi\]\s*pub\s+(?:async\s+)?fn\s+(\w+)/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(napiExports, ["call_streaming_provider"]);

  for (const file of [
    ...walkFiles("core/apis/qobuz", [".ts"]),
    ...walkFiles("core/apis/tidal", [".ts"]),
  ]) {
    const content = readRepo(file);
    assert.doesNotMatch(
      content,
      /\bfetch\s*\(|runtimeFetch|createHash\s*\(|SegmentTemplate/,
      `${file} must delegate HTTP, signatures, and DASH materialization to native/streaming-api`,
    );
  }

  assert.match(readRepo("core/apis/qobuz/auth.ts"), /chmodSync\([^,]+,\s*0o600\)/);
  assert.match(readRepo("core/apis/tidal/auth.ts"), /chmodSync\([^,]+,\s*0o600\)/);

  for (const file of walkFiles("native/streaming-api/src", [".rs"])) {
    const content = readRepo(file);
    assert.doesNotMatch(
      content,
      /qobuz-dl|rusqlite|better-sqlite3|\bdiretta\b|audio_engine/,
      `${file} must remain a pure protocol engine isolated from audio output and local DBs`,
    );
  }
});

test("Core boundary unit normalization: native seconds convert to milliseconds at Core boundary", () => {
  const eventsSource = readRepo("core/services/corePlayerEvents.ts");
  assert.match(eventsSource, /const enginePositionMs = toMs\(event\.position \?\? 0\)/);
  assert.match(eventsSource, /const duration = toMs\(event\.duration \?\? 0\)/);

  const tidalIndex = readRepo("core/apis/tidal/index.ts");
  assert.match(tidalIndex, /const expiresAtMs =/);
  assert.match(tidalIndex, /explicit < 10_000_000_000 \? explicit \* 1000 : explicit/);
});

test("native addon types are imported from @splayer/* and never via relative native/*/index.d.ts", () => {
  const files = [...walkFiles("core", [".ts", ".mts"]), ...walkFiles("shared", [".ts", ".mts"])];
  const violations: string[] = [];
  for (const file of files) {
    if (/from\s+["'][^"']*native\/[^"']*index(?:\.d\.ts)?["']/.test(readRepo(file))) {
      violations.push(file);
    }
  }
  assert.deepEqual(violations, []);
});

test("Web Control sessionClient endpoints match Core headless session routes", () => {
  const clientSource = readRepo("src/core/sessionClient.ts");
  const routesSource = readRepo("core/atom/headless/routes.ts");
  const clientPaths = [
    ...clientSource.matchAll(/coreResult<[^>]+>\(\s*["'`](\/session(?:\/[a-z0-9-]+)*)["'`]/g),
  ].map((m) => m[1]!);
  assert.ok(clientPaths.length > 0);
  const missing = clientPaths.filter(
    (routePath) => !new RegExp(`["']${routePath.replace(/\//g, "\\/")}["']`).test(routesSource),
  );
  assert.deepEqual(
    missing,
    [],
    `sessionClient calls Core route missing from headless/routes.ts:\n${missing.join("\n")}`,
  );
});

test("visibilitychange listeners in Web Control always pair addEventListener with removeEventListener", () => {
  const files = walkFiles("src", [".ts", ".tsx", ".vue"]);
  const violations: string[] = [];
  for (const file of files) {
    const content = readRepo(file);
    const hasAdd = /addEventListener\(\s*["']visibilitychange["']/.test(content);
    const hasRemove = /removeEventListener\(\s*["']visibilitychange["']/.test(content);
    if (hasAdd && !hasRemove) violations.push(file);
  }
  assert.deepEqual(
    violations,
    [],
    `visibilitychange addEventListener without removeEventListener:\n${violations.join("\n")}`,
  );
});

test("agent instructions stay concise, single-source, and free of stale contradictions", () => {
  const agents = readRepo("AGENTS.md");
  const byteSize = Buffer.byteLength(agents, "utf8");
  assert.ok(byteSize <= 2500, `AGENTS.md grew to ${byteSize} bytes (budget <= 2500)`);
  for (const obsolete of [
    "CLAUDE.md",
    ".github/copilot-instructions.md",
    ".github/instructions/review.instructions.md",
  ]) {
    assert.equal(existsSync(path.join(repoRoot, obsolete)), false, `${obsolete} must stay deleted`);
  }
  for (const doc of walkFiles("docs", [".md"], false)) {
    const content = readRepo(doc);
    assert.doesNotMatch(content, /used on \.133/, `${doc} leaks private LAN IP`);
    assert.doesNotMatch(
      content,
      /Use concise JSDoc for JS\/TS/,
      `${doc} contradicts AGENTS.md comment convention`,
    );
  }
});
