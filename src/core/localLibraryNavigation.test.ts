import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (relativePath: string): string =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");

const routerSource = read("router/index.ts");
const localListSource = read("pages/LocalList.vue");
const localLibrarySettingsSource = read("components/settings/custom/LocalLibrarySettings.vue");

test("legacy /library, /songs, and /artists/local routes redirect cleanly to classical views", () => {
  assert.match(routerSource, /path: "songs",\s*redirect: "\/albums\/local"/);
  assert.match(routerSource, /path: "library",\s*redirect: "\/albums\/local"/);
  assert.match(routerSource, /path: "artists\/local",\s*redirect: "\/performers"/);
});

test("LocalList is a pure album browsing page while local library maintenance lives in Settings", () => {
  assert.doesNotMatch(localListSource, /FolderManager|startScan\(|cancelScan\(|scanProgress|scanDirs/);
  assert.match(localLibrarySettingsSource, /FolderManager/);
  assert.match(localLibrarySettingsSource, /libraryStore\.syncScanProgress\(\)/);
  assert.match(localLibrarySettingsSource, /libraryStore\.startScan\(true\)/);
  assert.match(localLibrarySettingsSource, /libraryStore\.startScan\(false\)/);
  assert.match(localLibrarySettingsSource, /libraryStore\.cancelScan\(\)/);
});

test("album local list owns page-local search instead of adding a Core search path", () => {
  assert.match(localListSource, /const searchQuery = ref\(""\)/);
  assert.match(localListSource, /`\$\{album\.name\}\\n\$\{album\.artist\}`/);
});
