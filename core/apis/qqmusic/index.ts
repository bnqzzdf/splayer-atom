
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
