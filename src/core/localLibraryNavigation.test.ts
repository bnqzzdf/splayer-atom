import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (relativePath: string): string =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");

const routerSource = read("router/index.ts");
const localListSource = read("pages/LocalList.vue");
const localLibrarySettingsSource = read("components/settings/custom/LocalLibrarySettings.vue");
const filterBarSource = read("components/library/LibraryFilterBar.vue");
const composersSource = read("pages/Composers.vue");
const performersSource = read("pages/Performers.vue");
const libraryStoreSource = read("stores/library.ts");
const sImgSource = read("components/ui/SImg.vue");
const coverRepairSource = read("../core/services/coverCacheRepair.ts");
const composerDetailSource = read("pages/ComposerDetail.vue");
const performerDetailSource = read("pages/PerformerDetail.vue");
const workDetailSource = read("pages/WorkDetail.vue");
const favoritesSource = read("pages/Favorites.vue");
const collectionSource = read("pages/Collection.vue");
const sideBarSource = read("components/layout/SideBar.vue");
const controlEventClientSource = read("core/controlEventClient.ts");

test("legacy /library, /songs, /artists/local, and /liked routes redirect cleanly", () => {
  assert.match(routerSource, /path: "songs",\s*redirect: "\/albums\/local"/);
  assert.match(routerSource, /path: "library",\s*redirect: "\/albums\/local"/);
  assert.match(routerSource, /path: "artists\/local",\s*redirect: "\/performers"/);
  assert.match(routerSource, /path: "liked",\s*redirect:\s*\{\s*path: "\/favorites"/);
  assert.doesNotMatch(sideBarSource, /renderHeartModeTrailing|useHeartMode/);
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

test("classical views defer collapsed facets, virtualize dense grids, and cache store projections by revision", () => {
  assert.match(filterBarSource, /if \(shouldEagerlyLoadFacets\(\)\) void loadFacets\(\)/);
  assert.match(filterBarSource, /watch\(expanded, \(isExpanded\) =>/);
  assert.match(composersSource, /<SVirtualList[\s\S]*:items="composerRows"/);
  assert.match(performersSource, /<SVirtualList[\s\S]*:items="performerRows"/);
  assert.match(composersSource, /useElementSize\(listHostRef\)/);
  assert.match(performersSource, /useElementSize\(listHostRef\)/);
  assert.match(libraryStoreSource, /MAX_STORE_PROJECTION_CACHE/);
  assert.match(libraryStoreSource, /inFlightProjections/);
  assert.match(libraryStoreSource, /invalidateProjectionCache\(\)/);
  assert.match(libraryStoreSource, /library_projections/);
  assert.match(libraryStoreSource, /resolveLibraryDataVersion/);
  assert.match(sImgSource, /syncComplete/);
  assert.doesNotMatch(sImgSource, /loading="lazy"/);
  assert.match(coverRepairSource, /waitQueue/);
  assert.match(composerDetailSource, /<SVirtualList[\s\S]*:items="filteredWorks"/);
  assert.match(performerDetailSource, /<SVirtualList[\s\S]*:items="filteredWorks"/);
  assert.match(composerDetailSource, /libraryStore\.revision/);
  assert.match(performerDetailSource, /libraryStore\.revision/);
  assert.match(workDetailSource, /libraryStore\.revision/);
  assert.match(collectionSource, /libraryStore\.revision/);
  assert.match(favoritesSource, /refreshLocalFavorites\(false\)/);
  assert.match(libraryStoreSource, /lastCoreRevision/);
  assert.match(libraryStoreSource, /favoritesSnapshot\.value = null/);
  assert.match(controlEventClientSource, /checkReconnectLibraryVersion/);
});
