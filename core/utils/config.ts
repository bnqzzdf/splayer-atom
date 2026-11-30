import path from "node:path";
import { store } from "@main/store";
import { runtimeEnvironment } from "@main/atom/runtime/environment";
import { defaultCacheDir } from "./paths";

export const isWin = process.platform === "win32";

export const getAppCacheDir = (): string => store.get("cache.dir") || defaultCacheDir;

export const getCoverCacheDir = (): string => path.join(getAppCacheDir(), "covers");

export const getArtistCacheDir = (): string => path.join(getAppCacheDir(), "artists");

export const getBackgroundsDir = (): string => path.join(getAppCacheDir(), "backgrounds");

export const getSongCacheDir = (): string => path.join(getAppCacheDir(), "songs");

export const getDownloadDir = (): string =>
  store.get("download.dir") || path.join(runtimeEnvironment.musicDir, runtimeEnvironment.appName);
