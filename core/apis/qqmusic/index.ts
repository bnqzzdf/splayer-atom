/**
 * QM 主进程服务
 *
 * 搜索可匿名使用；扫码或 Cookie 登录态由 Core 持久化，播放直链由 Core 原生模块解析。
 * 插件仅作为播放解析失败时的兜底。
 *
 * 统一入口：callQQMusic(name, params)
 */

import { createCachedProvider } from "../common/cachedProvider";
import { modules } from "./modules";
import {
  clearQQMusicCookies as clearRequestCookies,
  getQQMusicCookies,
  getQQMusicUin,
  mergeQQMusicCookies as mergeRequestCookies,
} from "./core/request";
import type { QMParams } from "./core/types";

export { getQQMusicCookies, getQQMusicUin };

const provider = createCachedProvider("qm", modules);

export const callQQMusic: (name: string, params?: QMParams) => Promise<any> = provider.call;

export const mergeQQMusicCookies = (cookies: Record<string, string>): void => {
  mergeRequestCookies(cookies);
  provider.clearCache();
};

export const clearQQMusicCookies = (): void => {
  clearRequestCookies();
  provider.clearCache();
};
