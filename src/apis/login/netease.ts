
import type { UserProfile } from "@/types/user";
import { clearNeteaseSession, netease as neteaseApi } from "@/apis/netease";
import type { QrLoginAdapter, QrLoginState } from "./platform";

interface LoginStatusBody {
  code?: number | string;
  data?: {
    profile?: Partial<UserProfile> & { userId?: number };
    account?: { id?: number };
  };
  profile?: Partial<UserProfile> & { userId?: number };
  account?: { id?: number };
}

export const qrKey = async (): Promise<string> => {
  const body = (await neteaseApi.login_qr_key({ timestamp: Date.now() })) as any;
  const unikey = body?.data?.unikey || body?.unikey;
  if (!unikey) throw new Error("qr key missing");
  return unikey;
};

export type QrStatusCode = 800 | 801 | 802 | 803;

export interface QrCheckResult {
  code: QrStatusCode;
  cookie?: string;
  nickname?: string;
  avatarUrl?: string;
}

export const qrCheck = async (key: string): Promise<QrCheckResult> => {
  const body = await neteaseApi.login_qr_check({ key, timestamp: Date.now() });
  const code = (body?.code ?? 801) as QrStatusCode;
  return {
    code,
    cookie: body?.cookie,
    nickname: body?.nickname,
    avatarUrl: body?.avatarUrl,
  };
};

export const qrContent = (key: string): string => `https://music.163.com/login?codekey=${key}`;

export const neteaseQrLoginAdapter: QrLoginAdapter = {
  create: async () => {
    const key = await qrKey();
    return { key, content: qrContent(key) };
  },
  check: async (key) => {
    const result = await qrCheck(key);
    const state: QrLoginState =
      result.code === 800
        ? "expired"
        : result.code === 802
          ? "scanned"
          : result.code === 803
            ? "success"
            : "waiting";
    return { state, nickname: result.nickname, avatarUrl: result.avatarUrl };
  },
};

export const fetchLoginStatus = async (): Promise<UserProfile | null> => {
  const body = await neteaseApi.login_status<LoginStatusBody>({ timestamp: Date.now() });
  if (body?.code !== undefined && Number(body.code) !== 200) return null;
  const account = body?.data?.account ?? body?.account;
  const profile = body?.data?.profile ?? body?.profile;

  if (
    !account ||
    (account as { anonimous?: boolean }).anonimous ||
    !profile ||
    !profile.userId ||
    !profile.nickname
  ) {
    return null;
  }

  return {
    userId: profile.userId,
    nickname: profile.nickname,
    avatarUrl: profile.avatarUrl,
    backgroundUrl: profile.backgroundUrl,
    signature: profile.signature,
    vipType: profile.vipType,
    gender: profile.gender,
    province: profile.province,
    city: profile.city,
  };
};

export const refreshLogin = async (): Promise<boolean> => {
  const body = await neteaseApi.login_refresh<{ cookie?: unknown }>({ timestamp: Date.now() });
  return typeof body?.cookie === "string" && /(?:^|;)\s*MUSIC_U=/.test(body.cookie);
};

export const logoutNetease = async (): Promise<void> => {
  await neteaseApi.logout();
};

export const logoutNeteaseAccount = async (): Promise<void> => {
  try {
    await logoutNetease();
  } catch (error) {
    console.warn("[login] netease server logout failed", error);
  }
  await clearNeteaseSession();
};
