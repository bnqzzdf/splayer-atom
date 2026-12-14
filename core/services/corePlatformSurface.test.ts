import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

const searchPageSource = read("../../src/pages/Search.vue");
const searchSourcesSource = read("../../src/composables/useSearchSources.ts");
const capabilitiesStoreSource = read("../../src/stores/coreCapabilities.ts");
const hotSource = read("../../src/apis/search/hot.ts");
const suggestSource = read("../../src/apis/search/suggest.ts");
const navSearchSource = read("../../src/components/layout/NavSearch.vue");
const artistLoaderSource = read("../../src/services/artistLoader.ts");
const artistPageSource = read("../../src/pages/Artist.vue");
const qqArtistSource = read("../../src/apis/artist/qqmusic.ts");
const kgArtistSource = read("../../src/apis/artist/kugou.ts");

test("search platform tabs are gated by the Core capability projection", () => {
  assert.match(capabilitiesStoreSource, /getCoreInfo\(\)/);
  assert.match(capabilitiesStoreSource, /supportsPlatform = \(platform: ManagedProviderPlatform\)/);
  assert.match(capabilitiesStoreSource, /capabilities\.value\[platform\] !== false/);

  assert.match(searchSourcesSource, /useCoreCapabilitiesStore\(\)/);
  assert.match(searchSourcesSource, /useProviderSessionsStore\(\)/);
  assert.match(searchSourcesSource, /coreCapabilities\.supportsPlatform\(platform\)/);
  assert.match(searchSourcesSource, /providerSessions\.isAuthenticated\(platform\)/);
  assert.match(searchSourcesSource, /ALL_PLATFORMS\.filter\(isSearchPlatformAvailable\)/);
  assert.match(searchPageSource, /useSearchSources\(\)/);
  assert.match(searchPageSource, /const searchSource = ref<SearchSource>\("local"\)/);
  assert.match(searchPageSource, /resolveAvailableSource\(candidateSource\)/);
  assert.match(navSearchSource, /useSearchSources\(\)/);
  assert.match(
    navSearchSource,
    /if \(!keys\.includes\(source\)\) \{[\s\S]*activeSource\.value = "local"/,
  );
});

test("hot search and suggestions follow the selected online platform", () => {
  assert.match(hotSource, /getHotSearches = async \(\s*platform: Platform = "netease",?\s*\)/);
  assert.match(hotSource, /const cache = new Map<Platform,/);
  assert.match(hotSource, /if \(platform === "netease"\) items = await loadNeteaseHot\(\)/);
  assert.match(hotSource, /else if \(platform === "qqmusic"\) items = await loadQQMusicHot\(\)/);
  assert.match(hotSource, /qqmusicCall<QQMusicHotResp>\("hot_search"\)/);

  assert.match(
    suggestSource,
    /getSearchSuggest = async \(\s*keyword: string,\s*platform: Platform = "netease",?\s*\)/,
  );
  assert.match(
    suggestSource,
    /if \(platform === "netease"\) return \{ \.\.\.\(await neteaseSuggest\(word\)\), platform \}/,
  );
  assert.match(
    suggestSource,
    /if \(platform === "qqmusic"\) return \{ \.\.\.\(await qqmusicSuggest\(word\)\), platform \}/,
  );
  assert.match(suggestSource, /qqSongToTrack\(song\)/);

  assert.match(navSearchSource, /getHotSearches\(activePlatform\.value\)/);
  assert.match(navSearchSource, /getSearchSuggest\(keyword, activePlatform\.value\)/);
  assert.match(navSearchSource, /coreCapabilities\.supportsPlatform\(status\.searchPlatform\)/);
  assert.match(navSearchSource, /entry\.source \?\? suggest\.value\.platform/);
  assert.match(navSearchSource, /if \(entry\.track\) \{/);
  assert.doesNotMatch(navSearchSource, /navigateToResource\(kind, String\(id\), "netease", name\)/);
});

test("artist page pagination is owned by the source, not by the page", () => {
  assert.match(artistLoaderSource, /export interface ArtistPagination \{/);
  assert.match(artistLoaderSource, /loadMore: \(offset: number, limit: number\)/);
  assert.match(
    artistLoaderSource,
    /export const loadArtist = async \([^)]*\): Promise<ArtistPagination \| null>/,
  );
  assert.match(artistLoaderSource, /fetchNeteaseArtistSongs\(artistId, offset, limit\)/);
  assert.match(artistLoaderSource, /fetchQQMusicArtistSongs\(artistId, offset, limit\)/);
  assert.match(artistLoaderSource, /fetchKugouArtistSongs\(artistId, offset, limit\)/);

  assert.match(qqArtistSource, /export const fetchQQMusicArtistSongs/);
  assert.match(kgArtistSource, /export const fetchKugouArtistSongs/);

  assert.match(artistPageSource, /page\.loadMore\(current\.tracks\.length, 50\)/);
  assert.match(artistPageSource, /pagination\.value = page/);
  assert.doesNotMatch(artistPageSource, /source !== "netease" \|\| !hasMoreSongs/);
  assert.doesNotMatch(artistPageSource, /source === "netease" && next\.tracks\.length >= 50/);
  assert.doesNotMatch(artistPageSource, /apis\/artist\/netease/);
});
