
import type { PlatformProfile } from "@shared/types/platform";
import { qqmusicCall } from "@/apis/qqmusic";
import { providerClient } from "@/core/providerClient";
import type { QrLoginAdapter, QrLoginState } from "./platform";

interface QmUserDetailResponse {
  code?: number;
  loggedIn?: boolean;
  profile?: PlatformProfile;
}

interface QmQrKeyResponse {
  code?: number;
  key?: string;
  content?: string;
  type?: string;
}

interface QmQrCheckResponse {
  code?: number;
  status?: number;
  nickname?: string;
  avatarUrl?: string;
}

const createQmQrAdapter = (type: "qq" | "wx"): QrLoginAdapter => ({
  create: async () => {
    const res = await qqmusicCall<QmQrKeyResponse>("login_qr_key", { type });
    if (!res?.key || !res?.content) throw new Error("qm qr key missing");
    return { key: res.key, content: res.content };
  },
  check: async (key: string) => {
    const res = await qqmusicCall<QmQrCheckResponse>("login_qr_check", { key, type });
    const state: QrLoginState =
      res.status === 0
        ? "expired"
        : res.status === 2
          ? "scanned"
          : res.status === 4
            ? "success"
            : "waiting";
    return { state, nickname: res.nickname, avatarUrl: res.avatarUrl };
  },
});

export const qqmusicQrLoginAdapter: QrLoginAdapter = createQmQrAdapter("qq");

export const qqmusicWxQrLoginAdapter: QrLoginAdapter = createQmQrAdapter("wx");

export const fetchQQMusicLoginStatus = async (): Promise<PlatformProfile | null> => {
  try {
    const data = await qqmusicCall<QmUserDetailResponse>("user_detail");
    if (data?.code === 200 && data.loggedIn && data.profile) return data.profile;
    return null;
  } catch (err) {
    console.warn("[qqmusic] fetch login status failed:", err);
    return null;
  }
};

export const logoutQQMusic = async (): Promise<void> => {
  await providerClient.clearSession("qqmusic");
};

export const setQQMusicCookie = async (cookieString: string): Promise<boolean> => {
  const res = await providerClient.setCookie("qqmusic", cookieString);
  return res.ok;
};
