
import {
  clearSessionCookies,
  getSessionCookies,
  saveSessionCookies,
} from "@main/database/sessions";
import { store } from "@main/store";
import { buildCacheKey, ProviderResponseCache } from "../common/responseCache";
import { cookieToJson } from "./core/cookie";
import { getAnonymousToken, getDeviceId, setAnonymousToken, setDeviceId } from "./core/device";
import { createRequest } from "./core/request";
import { resetXeapiKey } from "./core/xeapi";
import { modules } from "./modules";
import { neteaseLog } from "@main/utils/logger";
import type { Query } from "./core/option";

const cache = new ProviderResponseCache<{ status: number; body: unknown }>();

const SESSION_MUTATING: ReadonlySet<string> = new Set([
  "login_qr_check",
  "login_refresh",
  "logout",
  "register_anonimous",
]);

const NON_CACHEABLE: ReadonlySet<string> = new Set([
  "login_qr_check",
  "login_qr_key",
  "login_refresh",
  "login_status",
  "logout",
  "register_anonimous",
  "song_url",
  "song_download_url",
  "scrobble",
  "scrobble_v1",
  "like",
  "like_v1",
  "likelist",
  "playlist_create",
  "playlist_delete",
  "playlist_tracks",
  "playlist_subscribe",
  "playlist_name_update",
  "playlist_desc_update",
  "playlist_order_update",
  "playlist_detail",
  "user_playlist",
  "user_subcount",
  "user_cloud",
  "user_cloud_del",
  "album_sub",
  "album_sublist",
  "artist_sub",
  "artist_sublist",
  "playmode_intelligence",
  "personal_fm",
  "fm_trash",
  "recommend_songs",
]);

const CN_IP_PREFIXES = [
  "116.25",
  "121.8",
  "120.36",
  "39.144",
  "117.136",
  "223.104",
  "171.8",
  "182.140",
];

let cachedRealIp = "";
const sessionRealIp = (): string => {
  if (!cachedRealIp) {
    const prefix = CN_IP_PREFIXES[Math.floor(Math.random() * CN_IP_PREFIXES.length)];
    const third = Math.floor(Math.random() * 256);
    const fourth = 1 + Math.floor(Math.random() * 254);
    cachedRealIp = `${prefix}.${third}.${fourth}`;
  }
  return cachedRealIp;
};

let sessionCache: Record<string, string> | null = null;
let anonymousSessionPromise: Promise<void> | null = null;

const syncDeviceState = (session: Record<string, string>): void => {
  if (session.deviceId) setDeviceId(session.deviceId);
  setAnonymousToken(session.MUSIC_A || "");
};

const loadSession = (): Record<string, string> => {
  if (!sessionCache) {
    sessionCache = getSessionCookies("netease");
    syncDeviceState(sessionCache);
  }
  return sessionCache;
};

const persistSession = (cookies: Record<string, string>): void => {
  sessionCache = cookies;
  syncDeviceState(cookies);
  saveSessionCookies("netease", cookies);
};

export const getNeteaseCookies = (): Record<string, string> => ({ ...loadSession() });

export const mergeNeteaseCookies = (patch: Record<string, string>): void => {
  persistSession({ ...loadSession(), ...patch });
  cache.clear();
};

export const clearNeteaseCookies = (): void => {
  sessionCache = {};
  setAnonymousToken("");
  resetXeapiKey();
  clearSessionCookies("netease");
  cache.clear();
};

const parseSetCookie = (arr: string[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const raw of arr) {
    const first = raw.split(";")[0];
    const eq = first.indexOf("=");
    if (eq <= 0) continue;
    const key = first.slice(0, eq).trim();
    const val = first.slice(eq + 1).trim();
    if (key) out[key] = val;
  }
  return out;
};

export const ensureNeteaseAnonymousSession = async (): Promise<void> => {
  const sessionState = loadSession();
  if (sessionState.MUSIC_U || sessionState.MUSIC_A || getAnonymousToken()) return;
  if (anonymousSessionPromise) return anonymousSessionPromise;

  anonymousSessionPromise = (async () => {
    const session = loadSession();
    const result = await modules.register_anonimous({ cookie: { ...session } }, createRequest);
    const body = result.body as { token?: unknown };
    const patch = parseSetCookie(result.cookie ?? []);
    const token = typeof body.token === "string" ? body.token : patch.MUSIC_A;
    if (!token) throw new Error("netease anonymous registration missing MUSIC_A");
    persistSession({
      ...loadSession(),
      ...patch,
      MUSIC_A: token,
      deviceId: getDeviceId(),
    });
    cache.clear();
    neteaseLog.info("游客会话初始化成功");
  })().finally(() => {
    anonymousSessionPromise = null;
  });

  return anonymousSessionPromise;
};

export const callNetease = async (
  name: string,
  params: Record<string, unknown> = {},
): Promise<{ status: number; body: any }> => {
  const fn = Object.hasOwn(modules, name) ? modules[name] : undefined;
  if (!fn) throw new Error(`unknown netease api: ${name}`);

  const isSessionEndpoint =
    name.startsWith("login") || name === "logout" || name === "register_anonimous";
  if (!isSessionEndpoint && params.cookie === undefined) {
    await ensureNeteaseAnonymousSession();
  }
  const session = loadSession();

  const cacheable = !NON_CACHEABLE.has(name);
  const cacheKey = cacheable ? buildCacheKey(name, params) : "";
  if (cacheable) {
    const hit = cache.get(cacheKey);
    if (hit) return hit;
  }

  const query: Query = {
    ...params,
    cookie:
      typeof params.cookie === "string"
        ? cookieToJson(params.cookie)
        : (params.cookie as Record<string, string> | undefined) || { ...session },
  };

  if (store.get("system.neteaseRealIp") && query.realIP === undefined) {
    query.realIP = sessionRealIp();
  }

  const res = await fn(query, createRequest);

  if (SESSION_MUTATING.has(name)) {
    const patch = parseSetCookie(res.cookie ?? []);
    if (name === "register_anonimous") {
      const token = (res.body as { token?: unknown }).token;
      if (typeof token === "string") patch.MUSIC_A = token;
      patch.deviceId = getDeviceId();
    }
    if (Object.keys(patch).length) {
      persistSession({ ...loadSession(), ...patch });
      cache.clear();
    }
  }

  const value = { status: res.status, body: res.body };
  if (cacheable && res.status === 200) cache.set(cacheKey, value);

  return value;
};
