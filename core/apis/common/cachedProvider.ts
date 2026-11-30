import { buildCacheKey, ProviderResponseCache } from "./responseCache";

const NON_CACHEABLE = new Set([
  "login_qr_key",
  "login_qr_check",
  "user_detail",
  "song_url",
  "comment",
]);

const isCacheableResult = (value: unknown): boolean => {
  if (!value || typeof value !== "object") return true;
  const result = value as Record<string, unknown>;
  if (typeof result.code === "number" && result.code !== 200) return false;
  if (Array.isArray(result.songs) && result.songs.length === 0) return false;
  if (Array.isArray(result.albums) && result.albums.length === 0) return false;
  if (Array.isArray(result.artists) && result.artists.length === 0) return false;
  return !Array.isArray(result.playlists) || result.playlists.length > 0;
};

export const createCachedProvider = (
  provider: "kg" | "qm",
  modules: Record<string, (params: Record<string, unknown>) => Promise<unknown>>,
) => {
  const cache = new ProviderResponseCache<unknown>();

  return {
    clearCache: () => cache.clear(),
    call: async <T = unknown>(name: string, params: Record<string, unknown> = {}): Promise<T> => {
      const fn = Object.hasOwn(modules, name) ? modules[name] : undefined;
      if (!fn) throw new Error(`unknown ${provider} api: ${name}`);
      if (NON_CACHEABLE.has(name)) return (await fn(params)) as T;

      const key = buildCacheKey(name, params);
      const hit = cache.get(key);
      if (hit !== undefined) return hit as T;

      const value = (await fn(params)) as T;
      if (isCacheableResult(value)) cache.set(key, value);
      return value;
    },
  };
};
