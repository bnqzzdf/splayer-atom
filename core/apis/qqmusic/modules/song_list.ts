/**
 * 歌单详情
 * 使用 c.y.qq.com 的 GET 接口（不走 musicu.fcg）
 * 端点：https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg
 *
 * params:
 * - id  disstid（歌单 ID，必填）
 */

import { requestQmWebList } from "../core/request";
import { normalizeQmWebSong, type QmWebSong } from "../core/song";
import type { QMModule } from "../core/types";

interface CdListResp {
  code?: number;
  cdlist?: Array<{
    disstid?: string | number;
    dissname?: string;
    desc?: string;
    nickname?: string;
    logo?: string;
    visitnum?: number;
    songnum?: number;
    songlist?: QmWebSong[];
  }>;
}

const SONGLIST_URL =
  "https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysonglist=0&platform=yqq&needNewCode=0";

const songList: QMModule = async (params) => {
  const { id } = params;

  const url = `${SONGLIST_URL}&disstid=${encodeURIComponent(String(id ?? ""))}`;
  const data = await requestQmWebList<CdListResp>(url, "歌单");

  const cd = data.cdlist?.[0];
  if (!cd) return { code: 404, message: "歌单不存在" };

  const songs = (cd.songlist ?? []).map(normalizeQmWebSong);

  return {
    code: 200,
    id: cd.disstid,
    name: cd.dissname ?? "",
    description: cd.desc ?? "",
    creator: cd.nickname ?? "",
    cover: cd.logo ?? "",
    playCount: cd.visitnum ?? 0,
    total: cd.songnum ?? songs.length,
    songs,
  };
};

export default songList;
