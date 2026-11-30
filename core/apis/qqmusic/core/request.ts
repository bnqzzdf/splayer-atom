
import { QM_API_URL, QM_HEADERS, SESSION_TTL, getCommonParams } from "./config";
import {
  clearSessionCookies,
  getSessionCookies,
  saveSessionCookies,
} from "@main/database/sessions";
import { coreLog } from "@main/utils/logger";
import { sessionToCookieHeader } from "./credential";

interface SessionCache {
  uid?: string;
  sid?: string;
  userip?: string;
  expireAt: number;
}

let session: SessionCache = { expireAt: 0 };
let initPromise: Promise<void> | null = null;
let userCookies: Record<string, string> | null = null;
let sessionGeneration = 0;

const invalidateSession = (): void => {
  sessionGeneration++;
  session = { expireAt: 0 };
};

export const getQQMusicCookies = (): Record<string, string> => {
  if (userCookies !== null) return userCookies;
  userCookies = getSessionCookies("qqmusic");
  return userCookies;
};

export const mergeQQMusicCookies = (cookies: Record<string, string>): void => {
  const current = getQQMusicCookies();
  userCookies = { ...current, ...cookies };
  saveSessionCookies("qqmusic", userCookies);
  invalidateSession();
  coreLog.info(`[qm-cookie] 已保存 Cookie (${Object.keys(userCookies).length} 个字段)`);
};

export const clearQQMusicCookies = (): void => {
  userCookies = {};
  clearSessionCookies("qqmusic");
  invalidateSession();
  coreLog.info("[qm-cookie] 已从数据库中清空 QM Session");
};

export const getQQMusicUin = (): string => {
  const cookies = getQQMusicCookies();
  const raw = cookies.qm_str_musicid || cookies.uin || cookies.wxuin || cookies.p_uin || "";
  return raw ? raw.replace(/^o/, "") : "0";
};

const MAX_RETRY = 2;
const RETRY_BACKOFF = 300;

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface FcgResponse {
  code?: number;
  request?: { code?: number; data?: unknown };
  [key: string]: unknown;
}

interface QMRequestOptions {
  session?: boolean;
  comm?: Record<string, unknown>;
}

const postRaw = async (
  body: unknown,
  extraHeaders?: Record<string, string>,
): Promise<FcgResponse> => {
  const cookies = getQQMusicCookies();
  const cookieStr = sessionToCookieHeader(cookies);

  const res = await fetch(QM_API_URL, {
    method: "POST",
    headers: {
      ...QM_HEADERS,
      ...(cookieStr ? { Cookie: cookieStr } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  return (await res.json()) as FcgResponse;
};

const ensureSession = (): Promise<void> => {
  if (session.uid && session.expireAt > Date.now()) return Promise.resolve();
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const generation = sessionGeneration;
    try {
      const uin = getQQMusicUin();
      const body = {
        comm: {
          ...getCommonParams(),
          ...(uin && uin !== "0" ? { uin } : {}),
        },
        request: {
          module: "music.getSession.session",
          method: "GetSession",
          param: { caller: 0, uid: uin, vkey: 0 },
        },
      };
      const data = await postRaw(body);
      if (generation === sessionGeneration && data.code === 0 && data.request?.code === 0) {
        const info =
          ((data.request.data as { session?: Partial<SessionCache> }) ?? {}).session ?? {};
        session = {
          uid: info.uid,
          sid: info.sid,
          userip: info.userip,
          expireAt: Date.now() + SESSION_TTL,
        };
      }
    } catch {
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
};

export const qmRequest = async <T = unknown>(
  module: string,
  method: string,
  param: Record<string, unknown>,
  options: QMRequestOptions = {},
): Promise<T> => {
  const useSession = options.session !== false;
  if (useSession) await ensureSession();

  const uin = getQQMusicUin();
  const cookies = getQQMusicCookies();
  const musickey = cookies.qm_keyst || cookies.qqmusic_key;
  const loginType =
    cookies.tmeLoginType !== undefined
      ? Number(cookies.tmeLoginType)
      : musickey?.startsWith("W_X")
        ? 1
        : 2;

  const comm = {
    ...getCommonParams(),
    ...(uin && uin !== "0" ? { uin, qq: uin } : {}),
    ...(musickey ? { authst: musickey, tmeLoginType: loginType } : {}),
    ...(useSession && session.uid ? { uid: session.uid } : {}),
    ...(useSession && session.sid ? { sid: session.sid } : {}),
    ...(useSession && session.userip ? { userip: session.userip } : {}),
    ...(options.comm ?? {}),
  };

  const body = { comm, request: { module, method, param } };

  let lastErr: unknown;
  for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
    try {
      const data = await postRaw(body);
      const outerCode = data.code ?? 0;
      const innerCode = data.request?.code ?? 0;
      if (outerCode !== 0 || innerCode !== 0) {
        throw new Error(`QM API 错误: outer=${outerCode} inner=${innerCode}`);
      }
      return data.request?.data as T;
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRY) await delay(RETRY_BACKOFF);
    }
  }
  throw lastErr;
};

export const requestQmWebList = async <T>(url: string, kind: string): Promise<T> => {
  const res = await fetch(url, {
    headers: { ...QM_HEADERS, Referer: "https://y.qq.com/" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`QM ${kind}请求失败: HTTP ${res.status}`);
  const text = await res.text();
  const json = text
    .trim()
    .replace(/^jsonCallback\s*\(/, "")
    .replace(/\)\s*;?$/, "");
  return JSON.parse(json) as T;
};
