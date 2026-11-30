
import { requestQmWebList } from "../core/request";
import { normalizeQmWebSong, type QmWebSong } from "../core/song";
import type { QMModule } from "../core/types";

interface ToplistInfo {
  ListName?: string;
  info?: string;
  headPic_v12?: string;
  pic_v12?: string;
  MacListPicUrl?: string;
  pic?: string;
  listennum?: number;
}

interface ToplistResp {
  code?: number;
  topinfo?: ToplistInfo;
  date?: string;
  update_time?: string;
  total_song_num?: number;
  songlist?: Array<{ data?: QmWebSong }>;
}

const TOPLIST_URL =
  "https://c.y.qq.com/v8/fcg-bin/fcg_v8_toplist_cp.fcg?page=detail&type=top&format=json&inCharset=utf8&outCharset=utf-8&platform=yqq&needNewCode=0";

const leaderboard: QMModule = async (params) => {
  const topid = String(params.topid ?? params.topId ?? "").trim();
  if (!topid) return { code: 400, message: "topid required" };

  const limit = Number(params.limit ?? 50) || 50;
  const offset = Number(params.offset ?? 0) || 0;

  const url = `${TOPLIST_URL}&topid=${encodeURIComponent(topid)}&song_begin=${offset}&song_num=${limit}`;
  const data = await requestQmWebList<ToplistResp>(url, "榜单");

  const info = data.topinfo ?? {};
  const songs = (data.songlist ?? [])
    .map((entry) => entry?.data ?? (entry as unknown as QmWebSong))
    .filter((item): item is QmWebSong => Boolean(item?.songmid))
    .map(normalizeQmWebSong);

  return {
    code: 200,
    id: topid,
    name: info.ListName ?? "",
    description: info.info ?? "",
    cover: (info.headPic_v12 || info.pic_v12 || info.MacListPicUrl || info.pic || "").replace(
      /^http:\/\//,
      "https://",
    ),
    playCount: info.listennum ?? 0,
    updateTime: data.update_time || data.date || "",
    total: data.total_song_num ?? songs.length,
    songs,
  };
};

export default leaderboard;
