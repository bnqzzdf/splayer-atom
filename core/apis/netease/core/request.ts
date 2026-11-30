
import { randomBytes } from "node:crypto";
import {
  API_DOMAIN,
  DOMAIN,
  ENCRYPT_RESPONSE,
  OS_MAP,
  SPECIAL_STATUS_CODES,
  UA_MAP,
  XEAPI_DOMAIN,
  type CryptoMode,
} from "./config";
import { cookieObjToString, cookieToJson } from "./cookie";
import * as encrypt from "./crypto";
import { getAnonymousToken, getDeviceId } from "./device";
import { ensureXeapiKey, getXeapiSession, updateXeapiSession } from "./xeapi";
import { fetchWithProxy } from "@main/utils/proxy";

export interface RequestOptions {
  crypto?: CryptoMode | "";
  cookie?: string | Record<string, string>;
  ua?: string;
  domain?: string;
  realIP?: string;
  ip?: string;
  e_r?: boolean;
  checkToken?: boolean;
}

export interface RequestResponse {
  status: number;
  body: Record<string, unknown>;
  cookie: string[];
}

export class NeteaseRequestError extends Error {
  readonly response: RequestResponse;
  constructor(response: RequestResponse) {
    const body = response.body as { code?: number | string; msg?: string; message?: string };
    const code = body?.code ?? response.status;
    const msg = body?.msg ?? body?.message ?? "";
    super(msg ? `netease ${code}: ${msg}` : `netease ${code}`);
    this.name = "NeteaseRequestError";
    this.response = response;
  }
}

interface NeteaseBody {
  code?: number | string;
  [key: string]: unknown;
}

const csrfFrom = (cookie: Record<string, string>): string => cookie["__csrf"] || "";

const OSX_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const WNMCID = (() => {
  const chars = "abcdefghijklmnopqrstuvwxyz";
  let s = "";
  for (let i = 0; i < 6; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return `${s}.${Date.now()}.01.0`;
})();

const generateRequestId = (): string => {
  const rand = Math.floor(Math.random() * 1000)
    .toString()
    .padStart(4, "0");
  return `${Date.now()}_${rand}`;
};

const processCookieObject = (
  cookie: Record<string, string>,
  uri: string,
): Record<string, string> => {
  const ntesNuid = cookie._ntes_nuid || randomBytes(16).toString("hex");
  const os = OS_MAP[(cookie.os as keyof typeof OS_MAP) || "pc"] || OS_MAP.pc;

  const processed: Record<string, string> = {
    ...cookie,
    __remember_me: "true",
    ntes_kaola_ad: "1",
    _ntes_nuid: cookie._ntes_nuid || ntesNuid,
    _ntes_nnid: cookie._ntes_nnid || `${ntesNuid},${Date.now()}`,
    WNMCID: cookie.WNMCID || WNMCID,
    WEVNSM: cookie.WEVNSM || "1.0.0",
    osver: cookie.osver || os.osver,
    deviceId: cookie.deviceId || getDeviceId(),
    os: cookie.os || os.os,
    channel: cookie.channel || os.channel,
    appver: cookie.appver || os.appver,
  };

  if (uri.indexOf("login") === -1) {
    processed.NMTID = randomBytes(8).toString("hex");
  }

  if (!processed.MUSIC_U) {
    processed.MUSIC_A = processed.MUSIC_A || getAnonymousToken();
    if (!processed.MUSIC_A) delete processed.MUSIC_A;
  }

  return processed;
};

const chooseUserAgent = (
  crypto: keyof typeof UA_MAP,
  uaType: "pc" | "android" | "iphone" | "linux" = "pc",
): string => {
  const map = UA_MAP[crypto] as Record<string, string> | undefined;
  return (map && map[uaType]) || "";
};

export const createRequest = async (
  uri: string,
  data: Record<string, unknown>,
  options: RequestOptions,
): Promise<RequestResponse> => {
  const headers: Record<string, string> = {};
  const ip = options.realIP || options.ip || "";
  if (ip) {
    headers["X-Real-IP"] = ip;
    headers["X-Forwarded-For"] = ip;
  }

  let cookie: Record<string, string> =
    typeof options.cookie === "string" ? cookieToJson(options.cookie) : options.cookie || {};
  cookie = processCookieObject(cookie, uri);
  headers["Cookie"] = cookieObjToString(cookie);

  let crypto: CryptoMode | "" = options.crypto ?? "";
  if (crypto === "") crypto = "eapi";

  const csrfToken = csrfFrom(cookie);
  const useER = toBoolean(
    options.e_r !== undefined ? options.e_r : data.e_r !== undefined ? data.e_r : ENCRYPT_RESPONSE,
  );
  data.e_r = useER;

  let url = "";
  let encryptData: Record<string, string | number | boolean> | typeof data;

  switch (crypto) {
    case "weapi": {
      headers["Referer"] = options.domain || DOMAIN;
      headers["User-Agent"] = options.ua || chooseUserAgent("weapi");
      data.csrf_token = csrfToken;
      encryptData = encrypt.weapi(data);
      url = (options.domain || DOMAIN) + "/weapi/" + uri.slice(5);
      break;
    }
    case "linuxapi": {
      headers["User-Agent"] = options.ua || chooseUserAgent("linuxapi", "linux");
      encryptData = encrypt.linuxapi({
        method: "POST",
        url: (options.domain || DOMAIN) + uri,
        params: data,
      });
      url = (options.domain || DOMAIN) + "/api/linux/forward";
      break;
    }
    case "xeapi": {
      const publicKeyState = await ensureXeapiKey(cookie.deviceId);
      const xeapiOs = cookie.os === "android" ? cookie.os : "android";
      const xeapiAppver = cookie.os === "android" && cookie.appver ? cookie.appver : "9.1.65";
      const xeapiOsver = cookie.os === "android" && cookie.osver ? cookie.osver : "16";
      const xeapiBuildver = cookie.buildver || Date.now().toString().slice(0, 10);
      headers["User-Agent"] = options.ua || chooseUserAgent("api", "android");
      headers["X-Client-Enc-State"] = "ENCRYPTED";
      headers["x-aeapi"] = "true";
      headers["x-deviceid"] = cookie.deviceId;
      headers["x-os"] = xeapiOs;
      headers["x-osver"] = xeapiOsver;
      headers["x-appver"] = xeapiAppver;
      headers["x-sdeviceid"] = cookie.sDeviceId || cookie.deviceId;
      headers["x-buildver"] = xeapiBuildver;
      if (cookie.MUSIC_U) headers["x-music-u"] = cookie.MUSIC_U;
      headers["Cookie"] = cookieObjToString({
        ...cookie,
        os: xeapiOs,
        osver: xeapiOsver,
        appver: xeapiAppver,
        buildver: xeapiBuildver,
        sDeviceId: cookie.sDeviceId || cookie.deviceId,
      });
      const session = getXeapiSession();
      url = (options.domain || XEAPI_DOMAIN) + "/xeapi/" + uri.slice(5);
      encryptData = encrypt.xeapi(uri, data, {
        publicKeyState,
        sessionId: session.sessionId,
        sessionKey: session.sessionKey,
        os: xeapiOs,
      });
      break;
    }
    case "eapi":
    case "api": {
      const header: Record<string, string> = {
        osver: cookie.osver,
        deviceId: cookie.deviceId,
        os: cookie.os,
        appver: cookie.appver,
        versioncode: cookie.versioncode || "140",
        mobilename: cookie.mobilename || "",
        buildver: cookie.buildver || Date.now().toString().slice(0, 10),
        resolution: cookie.resolution || "1920x1080",
        __csrf: csrfToken,
        channel: cookie.channel,
        requestId: generateRequestId(),
      };
      if (cookie.MUSIC_U) header.MUSIC_U = cookie.MUSIC_U;
      if (cookie.MUSIC_A) header.MUSIC_A = cookie.MUSIC_A;
      headers["Cookie"] = cookieObjToString(header);
      headers["User-Agent"] =
        options.ua || (cookie.os === "osx" ? OSX_USER_AGENT : chooseUserAgent("api", "iphone"));

      if (crypto === "eapi") {
        (data as Record<string, unknown>).header = header;
        encryptData = encrypt.eapi(uri, data);
        url = (options.domain || API_DOMAIN) + "/eapi/" + uri.slice(5);
      } else {
        url = (options.domain || API_DOMAIN) + uri;
        encryptData = data;
      }
      break;
    }
    default:
      throw new Error(`Unknown crypto: ${crypto}`);
  }

  const body = new URLSearchParams(encryptData as Record<string, string>).toString();
  headers["Content-Type"] = "application/x-www-form-urlencoded";

  const answer: RequestResponse = { status: 500, body: {}, cookie: [] };
  const isXeapi = crypto === "xeapi";
  const needDecrypt = isXeapi || ((crypto === "eapi" || crypto === "weapi") && useER);

  let res: Response;
  try {
    res = await fetchWithProxy(url, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    answer.status = 502;
    answer.body = { code: 502, msg: err instanceof Error ? err.message : String(err) };
    throw new NeteaseRequestError(answer);
  }

  const setCookie =
    (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ??
    (res.headers.get("set-cookie") ? [res.headers.get("set-cookie") as string] : []);
  answer.cookie = setCookie.map((x) => x.replace(/\s*Domain=[^(;|$)]+;*/, ""));

  if (isXeapi) {
    const ssid = res.headers.get("x-encr-ssid");
    const sskey = res.headers.get("x-encr-sskey");
    if (ssid && sskey) updateXeapiSession(ssid, sskey);
  }

  let parsed: NeteaseBody;
  try {
    if (needDecrypt) {
      const buf = Buffer.from(await res.arrayBuffer());
      parsed = (
        isXeapi
          ? encrypt.xeapiResDecrypt(buf)
          : encrypt.eapiResDecrypt(buf.toString("hex").toUpperCase(), headers["x-aeapi"] === "true")
      ) as NeteaseBody;
    } else {
      const text = await res.text();
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { code: res.status, raw: text };
      }
    }
    answer.body = parsed;
    if (parsed?.code !== undefined) parsed.code = Number(parsed.code);
    answer.status = Number(parsed?.code || res.status);
    if (typeof parsed?.code === "number" && SPECIAL_STATUS_CODES.has(parsed.code)) {
      answer.status = 200;
    }
  } catch {
    answer.body = { code: res.status, msg: "parse failed" };
    answer.status = res.status;
  }

  answer.status = answer.status > 100 && answer.status < 600 ? answer.status : 400;

  if (answer.status === 200) return answer;
  throw new NeteaseRequestError(answer);
};

const toBoolean = (val: unknown): boolean => {
  if (typeof val === "boolean") return val;
  if (val === "") return false;
  return val === "true" || val === "1" || val === 1;
};
