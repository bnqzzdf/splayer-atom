import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

const qmModulesSource = read("../apis/qqmusic/modules/index.ts");
const qmLeaderboardSource = read("../apis/qqmusic/modules/leaderboard.ts");
const qmSongSource = read("../apis/qqmusic/core/song.ts");
const qmToplistSource = read("../apis/qqmusic/modules/toplist.ts");
const kgModulesSource = read("../apis/kugou/modules/index.ts");
const kgRankSource = read("../apis/kugou/modules/rank.ts");
const kgSongCoreSource = read("../apis/kugou/core/song.ts");
const kgSquareSource = read("../apis/kugou/modules/playlist_square.ts");
const kgNewSongSource = read("../apis/kugou/modules/newsong.ts");
const qmSquareSource = read("../apis/qqmusic/modules/playlist_square.ts");
const qmPlaylistApiSource = read("../../src/apis/playlist/qqmusic.ts");
const kgPlaylistApiSource = read("../../src/apis/playlist/kugou.ts");
const collectionTypesSource = read("../../src/types/collection.ts");
const qmCollectionSource = read("../../src/services/collection/qqmusic.ts");
const kgCollectionSource = read("../../src/services/collection/kugou.ts");
const navigateSource = read("../../src/utils/navigate.ts");
const shareUrlSource = read("../../src/utils/format/shareUrl.ts");
const playerTypesSource = read("../../shared/types/player.ts");

test("QM leaderboard reads the web toplist payload that actually carries songmid", () => {
  assert.match(qmLeaderboardSource, /fcg_v8_toplist_cp\.fcg/);
  assert.match(qmLeaderboardSource, /\.map\(\(entry\) => entry\?\.data \?\?/);
  assert.match(qmLeaderboardSource, /\.map\(normalizeQmWebSong\)/);
  assert.match(qmSongSource, /mid: item\.songmid \?\? ""/);
  assert.match(qmSongSource, /mediaMid: item\.strMediaMid \?\? ""/);
  assert.match(qmLeaderboardSource, /Boolean\(item\?\.songmid\)/);
  assert.match(qmLeaderboardSource, /\^http:\\\/\\\/\//);
  assert.doesNotMatch(qmLeaderboardSource, /songInfoList/);
});

test("QM toplist directory is exposed and registered", () => {
  assert.match(qmToplistSource, /musicToplist\.ToplistInfoServer",\s*"GetAll"/);
  assert.match(qmToplistSource, /groups/);
  assert.match(qmModulesSource, /import toplist from "\.\/toplist"/);
  assert.match(qmModulesSource, /^\s*toplist,$/m);
  assert.match(qmToplistSource, /\^http:\\\/\\\/\//);
});

test("KG rank module covers directory and detail and is registered", () => {
  assert.match(kgRankSource, /api\/v3\/rank\/list/);
  assert.match(kgRankSource, /api\/v3\/rank\/song/);
  assert.match(kgRankSource, /api\/v3\/rank\/info/);
  assert.match(kgRankSource, /normalizeKgAuthorSong/);
  assert.match(kgSongCoreSource, /raw\.authors/);
  assert.match(kgSongCoreSource, /raw\["320hash"\] \|\| raw\.hash_high/);
  assert.match(kgModulesSource, /rank_list: rankList/);
  assert.match(kgModulesSource, /rank_detail: rankDetail/);
});

test("rank is a first-class collection type with loaders and share URLs", () => {
  assert.match(collectionTypesSource, /"album" \| "playlist" \| "radio" \| "cloud" \| "rank"/);
  assert.match(playerTypesSource, /\|\s*"rank"/);
  assert.match(navigateSource, /export const navigateToRank/);
  assert.match(qmCollectionSource, /if \(type === "rank"\)/);
  assert.match(qmCollectionSource, /fetchQQMusicRank/);
  assert.match(kgCollectionSource, /if \(type === "rank"\)/);
  assert.match(kgCollectionSource, /fetchKugouRank/);
  assert.match(shareUrlSource, /^\s*rank: \{$/m);
});

test("home shelves use the channels that are actually reachable, not the gated app modules", () => {
  assert.match(qmSquareSource, /fcg_get_diss_by_tag\.fcg/);
  assert.doesNotMatch(qmSquareSource, /u\.y\.qq\.com/);
  assert.match(qmModulesSource, /hot_playlists: playlistSquare/);
  assert.match(qmPlaylistApiSource, /export const fetchQQMusicHotPlaylists/);

  assert.match(kgSquareSource, /m\.kugou\.com\/plist\/index&json=true/);
  assert.match(kgNewSongSource, /m\.kugou\.com\/newsong\/index&json=true/);
  assert.match(kgModulesSource, /hot_playlists: playlistSquare/);
  assert.match(kgModulesSource, /new_songs: newSong/);
  assert.match(kgPlaylistApiSource, /export const fetchKugouHotPlaylists/);
  assert.match(kgPlaylistApiSource, /export const fetchKugouNewSongs/);
});

test("KG author-song normalizer is shared so rank and new songs cannot drift apart", () => {
  assert.match(kgRankSource, /normalizeKgAuthorSong/);
  assert.match(kgNewSongSource, /normalizeKgAuthorSong/);
  assert.doesNotMatch(kgRankSource, /const normalizeRankSong/);
  assert.match(kgSongCoreSource, /export const normalizeKgAuthorSong/);
});
