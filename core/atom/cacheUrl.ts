import path from "node:path";
import { getAppCacheDir } from "@main/utils/config";
import { resolveCacheUrl } from "./cachePath";

export const toCacheUrl = (filePath: string | undefined | null): string | undefined => {
  if (!filePath) return undefined;
  const relative = path.relative(getAppCacheDir(), filePath);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
  return `cache://${relative.replace(/\\/g, "/")}`;
};

export const fromCacheUrl = (url: string | undefined | null): string | undefined => {
  return resolveCacheUrl(url, getAppCacheDir());
};
