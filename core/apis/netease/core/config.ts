
export const IV = "0102030405060708";
export const PRESET_KEY = "0CoJUm6Qyw8W8jud";
export const LINUX_API_KEY = "rFgB&h#%2?^eDg:Q";
export const EAPI_KEY = "e82ckenh8dichen8";
export const BASE62 = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
export const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB
-----END PUBLIC KEY-----`;

export const DOMAIN = "https://music.163.com";
export const API_DOMAIN = "https://interface.music.163.com";
export const XEAPI_DOMAIN = "https://interface3.music.163.com";
export const CLIENT_LOG_DOMAIN = "https://clientlog.music.163.com";
export const CLIENT_LOG3_DOMAIN = "https://clientlog3.music.163.com";
export const ENCRYPT_RESPONSE = false;

export const SPECIAL_STATUS_CODES: ReadonlySet<number> = new Set([
  201, 302, 400, 502, 800, 801, 802, 803,
]);

export const OS_MAP = {
  pc: {
    os: "pc",
    appver: "3.1.17.204416",
    osver: "Microsoft-Windows-10-Professional-build-19045-64bit",
    channel: "netease",
  },
  linux: {
    os: "linux",
    appver: "1.2.1.0428",
    osver: "Deepin 20.9",
    channel: "netease",
  },
  android: {
    os: "android",
    appver: "8.20.20.231215173437",
    osver: "14",
    channel: "xiaomi",
  },
  iphone: {
    os: "iPhone OS",
    appver: "9.0.90",
    osver: "16.2",
    channel: "distribution",
  },
  osx: {
    os: "osx",
    appver: "3.1.10.5100",
    osver: "15.5",
    channel: "netease",
  },
} as const;

export const UA_MAP = {
  weapi: {
    pc: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0",
  },
  linuxapi: {
    linux:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/60.0.3112.90 Safari/537.36",
  },
  api: {
    pc: "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/3.0.18.203152",
    android:
      "NeteaseMusic/9.1.65.240927161425(9001065);Dalvik/2.1.0 (Linux; U; Android 14; 23013RK75C Build/UKQ1.230804.001)",
    iphone: "NeteaseMusic 9.0.90/5038 (iPhone; iOS 16.2; zh_CN)",
  },
} as const;

export type CryptoMode = "weapi" | "linuxapi" | "eapi" | "api" | "xeapi";
