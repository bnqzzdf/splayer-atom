import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const codeOnly = (source: string): string =>
  source
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join("\n");

const qmModulesSource = read("core/apis/qqmusic/modules/index.ts");
const qmNewSongSource = read("core/apis/qqmusic/modules/newsong.ts");
const qmNewAlbumSource = read("core/apis/qqmusic/modules/newalbum.ts");
const kgModulesSource = read("core/apis/kugou/modules/index.ts");
const kgNewSongSource = read("core/apis/kugou/modules/newsong.ts");
const kgHotArtistSource = read("core/apis/kugou/modules/hot_artist.ts");
const ncmModulesSource = read("core/apis/netease/modules/index.ts");
const ncmNewAlbumSource = read("core/apis/netease/modules/album_new.ts");
const ncmArtistListSource = read("core/apis/netease/modules/artist_list.ts");
const ncmTopArtistSource = read("core/apis/netease/modules/top_artists.ts");
const ncmToplistSource = read("core/apis/netease/modules/toplist.ts");
const ncmCollectionSource = read("src/services/collection/netease.ts");
const qmPlaylistApiSource = read("src/apis/playlist/qqmusic.ts");
const kgPlaylistApiSource = read("src/apis/playlist/kugou.ts");
const ncmPlaylistApiSource = read("src/apis/playlist/netease.ts");
const platformHomePageSource = read("src/pages/PlatformHome.vue");
const platformSectionPageSource = read("src/pages/PlatformSection.vue");
const platformHomeServiceSource = read("src/services/platformHome.ts");
const streamingLoginDialogSource = read("src/components/modals/StreamingLoginDialog.vue");
const zhLocale = JSON.parse(read("src/i18n/locales/zh-CN.json")) as {
  platformHome: Record<string, unknown>;
};
const enLocale = JSON.parse(read("src/i18n/locales/en-US.json")) as {
  platformHome: Record<string, unknown>;
};

test("流媒体接入的标签顺序按使用频率排，与共享层那份互不影响", () => {
  assert.match(
    platformHomeServiceSource,
    /ALL_PLATFORMS: Platform\[\] = \["qqmusic", "qobuz", "tidal", "kugou", "netease"\]/,
  );
  assert.match(platformHomeServiceSource, /netease: "网易"/);
  for (const label of [
    'qqmusic: "QQ"',
    'qobuz: "Qobuz"',
    'tidal: "TIDAL"',
    'kugou: "酷狗"',
    'netease: "网易"',
  ]) {
    assert.match(platformHomeServiceSource, new RegExp(label));
    assert.match(streamingLoginDialogSource, new RegExp(label));
  }
  assert.match(
    platformHomePageSource,
    /ALL_PLATFORMS\.filter\(\s*\(p\) =>[\s\S]*?providerSessions\.sessions\[p\]\?\.authenticated/,
  );
});

test("刷新后默认停在第一个标签页，而不是写死某个平台", () => {
  assert.match(platformHomePageSource, /const platform = ref<Platform>\(ALL_PLATFORMS\[0\]\)/);
  assert.doesNotMatch(platformHomePageSource, /ref<Platform>\("qobuz"\)/);
  assert.match(
    platformHomePageSource,
    /if \(list\.length && !list\.includes\(platform\.value\)\) \{[\s\S]*?platform\.value = list\[0\]/,
  );
});

test("QM 新歌首发走 musicu 且自带取流字段", () => {
  assert.match(qmNewSongSource, /"newsong\.NewSongServer"/);
  assert.match(qmNewSongSource, /"get_new_song_info"/);
  assert.match(qmNewSongSource, /mediaMid: song\.file\?\.media_mid/);
  assert.match(qmNewSongSource, /\{ type \}/);
  assert.match(qmModulesSource, /new_songs: newSong/);
  assert.match(qmPlaylistApiSource, /qmApi\.new_songs</);
  assert.match(platformHomePageSource, /newSongSection\("qm-new-songs"/);
});

test("QM 新碟首发的地区参数是 area，不是 albumType / type", () => {
  assert.match(qmNewAlbumSource, /"newalbum\.NewAlbumServer"/);
  assert.match(qmNewAlbumSource, /"get_new_album_info"/);
  assert.match(qmNewAlbumSource, /\{ area, num, page \}/);
  assert.doesNotMatch(codeOnly(qmNewAlbumSource), /albumType/);
  assert.match(qmModulesSource, /new_albums: newAlbum/);
  assert.match(qmPlaylistApiSource, /qmApi\.new_albums</);
  assert.match(platformHomePageSource, /qmNewAlbumSection\(albums\)/);
});

test("KG 新歌用移动站频道的 type 区分地区", () => {
  assert.match(kgNewSongSource, /m\.kugou\.com\/newsong\/index&json=true&type=\$\{type\}/);
  assert.match(kgNewSongSource, /params\.type \?\? 1/);
  assert.match(kgModulesSource, /new_songs: newSong/);
  assert.match(
    platformHomePageSource,
    /"kg-new-songs": async \(tab\) => \{\s+const tracks = await fetchKugouNewSongs\(30, Number\(tab\)\)/,
  );
});

test("KG 热门歌手读 data.info 且按 type 区分地区", () => {
  assert.match(kgHotArtistSource, /api\/v5\/singer\/list\?sort=1/);
  assert.doesNotMatch(codeOnly(kgHotArtistSource), /api\/v3\/singer/);
  assert.doesNotMatch(codeOnly(kgHotArtistSource), /data\.list/);
  assert.match(kgHotArtistSource, /\(data\.info \?\? \[\]\)/);
  assert.match(kgHotArtistSource, /&type=\$\{type\}/);
  assert.match(kgHotArtistSource, /singerid/);
  assert.match(kgModulesSource, /hot_artists: hotArtist/);
  assert.match(kgPlaylistApiSource, /kgApi\.hot_artists</);
});

test("六个书架的地区标签与取值都登记在 SHELF_TABS 里", () => {
  for (const shelf of [
    "qm-new-songs",
    "qm-new-albums",
    "kg-new-songs",
    "kg-hot-artists",
    "ncm-new-albums",
    "ncm-hot-artists",
  ]) {
    assert.ok(platformHomeServiceSource.includes(`"${shelf}": [`), `缺少 ${shelf} 的标签表`);
  }
  assert.match(
    platformHomeServiceSource,
    /"qm-new-songs": \[\s*\{ value: "5", labelKey: "platformHome\.region\.latest" \}/,
  );
  assert.match(
    platformHomeServiceSource,
    /"qm-new-albums": \[\s*\{ value: "1", labelKey: "platformHome\.region\.mainland" \}/,
  );
  assert.match(
    platformHomeServiceSource,
    /\{ value: "6", labelKey: "platformHome\.region\.korea" \}/,
  );
  assert.match(
    platformHomeServiceSource,
    /\{ value: "5", labelKey: "platformHome\.region\.japan" \}/,
  );
});

test("点地区标签只重载对应书架，且「更多」把书架与地区带到分区页", () => {
  assert.match(
    platformHomePageSource,
    /const selectShelfTab = async \(section: HomeSection, value: string\)/,
  );
  assert.match(platformHomePageSource, /@click="selectShelfTab\(section, tab\.value\)"/);
  assert.match(platformHomePageSource, /const next = await loadShelf\(section\.key\)/);
  assert.match(platformHomePageSource, /sections\.value\.splice\(index, 1, next \?\?/);
  assert.match(platformHomePageSource, /if \(!isRankGroupPlatform\.value\) await load\(\)/);
  assert.match(platformHomePageSource, /v-for="\(section, index\) in visibleSections"/);
  assert.match(
    platformHomePageSource,
    /more: \{ platform: platform\.value, section: section\.key, tab: activeTab \}/,
  );
  assert.match(platformSectionPageSource, /fetchQQMusicNewSongs\(SHELF_PAGE_SIZE, tab\)/);
  assert.match(platformSectionPageSource, /fetchQQMusicNewAlbums\(SHELF_PAGE_SIZE, tab\)/);
  assert.match(platformSectionPageSource, /fetchKugouNewSongs\(SHELF_PAGE_SIZE, tab\)/);
  assert.match(platformSectionPageSource, /fetchKugouHotArtists\(SHELF_PAGE_SIZE, tab\)/);
  assert.match(platformSectionPageSource, /tracks\.map\(trackToAlbumItem\)/);
  assert.match(platformSectionPageSource, /artists\.map\(kgHotArtistToItem\)/);
  assert.match(
    platformSectionPageSource,
    /watch\(\[platform, sectionKey, tidalPath, genre, shelfTab\]/,
  );
});

test("榜单分组的筛选标签跟着「榜单」区走，而不是留在页面顶部", () => {
  assert.match(platformHomePageSource, /const rankGroupTabs = computed<GenreItem\[\]>/);
  assert.match(platformHomePageSource, /\{ id: "", name: t\("platformHome\.allRanks"\) \}/);
  assert.match(
    platformHomePageSource,
    /const showGenreRow = computed\(\(\) => genres\.value\.length > 0 && !isRankGroupPlatform\.value\)/,
  );
  assert.match(platformHomePageSource, /<div v-if="showGenreRow" class="flex flex-wrap gap-1\.5">/);
  assert.match(
    platformHomePageSource,
    /<div v-if="isGroupStart\(index\)" class="mt-1 flex flex-col gap-2">/,
  );
  assert.match(platformHomePageSource, /v-for="tab in rankGroupTabs"/);
  assert.match(platformHomePageSource, /@click="selectGenre\(tab\.id\)"/);
  assert.match(platformHomePageSource, /group: t\("platformHome\.ranks"\)/);
  assert.doesNotMatch(platformHomePageSource, /rankFiltered/);
});

test("热门歌手卡片按歌手类型跳转，而不是被当成歌单", () => {
  assert.match(platformHomeServiceSource, /export const kgHotArtistToItem/);
  assert.match(codeOnly(platformHomeServiceSource), /kind: "artist"/);
});

test("网易新碟上架要有地区与偏移，否则页面只能看「全部」第一页", () => {
  assert.match(ncmNewAlbumSource, /"\/api\/album\/new"/);
  assert.match(ncmNewAlbumSource, /ALBUM_AREAS = new Set\(\["ALL", "ZH", "EA", "KR", "JP"\]\)/);
  assert.match(ncmNewAlbumSource, /offset: Number\(query\.offset \?\? 0\) \|\| 0/);
  assert.match(ncmModulesSource, /album_new,/);
  assert.match(ncmPlaylistApiSource, /neteaseApi\.album_new<NcmAlbumsResponse>/);
});

test("网易热门歌手走 v1 分类接口，而不是没有地区维度的 artist/top", () => {
  assert.match(ncmArtistListSource, /"\/api\/v1\/artist\/list"/);
  assert.doesNotMatch(codeOnly(ncmArtistListSource), /"\/api\/artist\/list"/);
  assert.match(ncmArtistListSource, /ARTIST_AREAS = new Set\(\[-1, 7, 96, 8, 16\]\)/);
  assert.match(ncmArtistListSource, /offset: Number\(query\.offset \?\? 0\) \|\| 0/);
  assert.match(ncmModulesSource, /artist_list,/);
  assert.match(ncmPlaylistApiSource, /neteaseApi\.artist_list<NcmArtistsResponse>/);
  assert.doesNotMatch(codeOnly(ncmTopArtistSource), /area/);
  assert.doesNotMatch(codeOnly(ncmArtistListSource), /artist\/top/);
  assert.doesNotMatch(codeOnly(ncmArtistListSource), /total/);
});

test("网易标签页由新碟上架 + 热门歌手两排书架组成，各带地区标签与「更多」", () => {
  assert.match(platformHomePageSource, /const albums = await fetchNeteaseNewAlbums\(30, tab\)/);
  assert.match(
    platformHomePageSource,
    /const artists = await fetchNeteaseHotArtists\(30, Number\(tab\)\)/,
  );
  assert.match(platformHomePageSource, /const ncmNewAlbumSection = \(albums: CoverItem\[\]\)/);
  assert.match(platformHomePageSource, /const ncmHotArtistSection = \(artists: CoverItem\[\]\)/);
  assert.match(platformHomePageSource, /key: "ncm-new-albums"/);
  assert.match(platformHomePageSource, /key: "ncm-hot-artists"/);
  assert.match(platformHomePageSource, /coverToNeteaseItem\(album, "album"\)/);
  assert.match(platformHomePageSource, /coverToNeteaseItem\(artist, "artist"\)/);
  assert.match(platformHomeServiceSource, /export const coverToNeteaseItem/);
});

test("网易分区页按 shelf + tab 逐页取数，而不是一把取完", () => {
  assert.match(platformSectionPageSource, /fetchNeteaseNewAlbums\(PAGE_SIZE, tab, offset\)/);
  assert.match(
    platformSectionPageSource,
    /fetchNeteaseHotArtists\(PAGE_SIZE, Number\(tab\), offset\)/,
  );
  assert.match(platformSectionPageSource, /more: albums\.length >= PAGE_SIZE/);
  assert.match(platformSectionPageSource, /more: artists\.length >= PAGE_SIZE/);
});

test("认证失败时的「去登录」打开统一登录弹窗，而不是跳设置页", () => {
  assert.match(platformHomePageSource, /const openLogin = \(\): void => \{/);
  assert.match(platformHomePageSource, /loginDialogOpen\.value = true/);
  assert.doesNotMatch(platformHomePageSource, /useSettingsDialog|ACCOUNT_SETTINGS_PLATFORMS/);
  assert.match(platformHomePageSource, /@click="openLogin"/);
  assert.match(platformHomePageSource, /<StreamingLoginDialog[\s\S]{0,120}:tab="platform"/);
});

test("新增文案中英文齐备", () => {
  for (const locale of [zhLocale, enLocale]) {
    for (const key of [
      "newSongs",
      "newAlbums",
      "ncmNewAlbums",
      "hotArtists",
      "fansCount",
      "ranks",
      "allRanks",
    ]) {
      assert.equal(typeof locale.platformHome[key], "string", `缺少 platformHome.${key}`);
    }
    const region = locale.platformHome.region as Record<string, string>;
    for (const key of [
      "all",
      "latest",
      "mainland",
      "hktw",
      "western",
      "korea",
      "japan",
      "chinese",
    ]) {
      assert.equal(typeof region[key], "string", `缺少 platformHome.region.${key}`);
    }
  }
  const zh = zhLocale.platformHome as Record<string, string>;
  assert.equal(zh.newAlbums, "新碟首发");
  assert.equal(zh.ncmNewAlbums, "新碟上架");
  assert.equal(zh.hotArtists, "热门歌手");
  assert.equal(zh.ranks, "榜单");
  assert.equal((zhLocale.platformHome.region as Record<string, string>).all, "全部");
});

test("网易榜单目录走 /api/toplist，且只留前端用得到的字段", () => {
  assert.match(ncmToplistSource, /request\("\/api\/toplist"/);
  assert.match(ncmModulesSource, /toplist,/);
  assert.match(ncmToplistSource, /toplistType: asString\(raw\?\.ToplistType\)/);
  assert.match(ncmPlaylistApiSource, /neteaseApi\.toplist</);
  assert.doesNotMatch(codeOnly(ncmToplistSource), /playlist\/detail|track\/all/);
});

test("网易榜单按 ToplistType 拆两栏，判据不写死在页面里", () => {
  assert.match(
    ncmPlaylistApiSource,
    /special: list\.filter\(\(item\) => Boolean\(item\.toplistType\)\)/,
  );
  assert.match(ncmPlaylistApiSource, /global: list\.filter\(\(item\) => !item\.toplistType\)/);
  assert.match(platformHomePageSource, /t\("platformHome\.ncmSpecialRanks"\)/);
  assert.match(platformHomePageSource, /t\("platformHome\.ncmGlobalRanks"\)/);
});

test("网易榜单进「榜单」区，与 QM/KG 共用分组筛选与 rank 跳转", () => {
  assert.match(
    platformHomePageSource,
    /platform\.value === "qqmusic" \|\| platform\.value === "kugou" \|\| platform\.value === "netease"/,
  );
  assert.match(
    platformHomePageSource,
    /const rankGroups = toplist \? ncmRankGroups\(toplist\) : \[\]/,
  );
  assert.match(platformHomePageSource, /nextGenres = groupsToGenres\(rankGroups\)/);
  assert.match(platformHomePageSource, /\.\.\.normalizeNeteaseRanks\(rankGroups\)/);
  assert.match(platformHomeServiceSource, /export const ncmToplistToItem/);
  assert.match(platformHomeServiceSource, /kind: "rank"/);
  assert.match(ncmCollectionSource, /if \(type !== "playlist" && type !== "rank"\)/);
});

test("网易榜单栏目文案中英齐备", () => {
  for (const locale of [zhLocale, enLocale]) {
    for (const key of ["ncmSpecialRanks", "ncmGlobalRanks"]) {
      assert.equal(typeof locale.platformHome[key], "string", `缺少 platformHome.${key}`);
    }
  }
  const zh = zhLocale.platformHome as Record<string, string>;
  assert.equal(zh.ncmSpecialRanks, "云音乐特色榜");
  assert.equal(zh.ncmGlobalRanks, "全球媒体榜");
});
