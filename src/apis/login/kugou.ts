
import type { PlatformProfile } from "@shared/types/platform";
import { kugouCall } from "@/apis/kugou";
import { providerClient } from "@/core/providerClient";
import type { QrLoginAdapter, QrLoginState } from "./platform";

interface KgUserDetailResponse {
  code?: number;
  loggedIn?: boolean;
  profile?: PlatformProfile;
}

interface KgQrKeyResponse {
  code?: number;
  key?: string;
  content?: string;
}

interface KgQrCheckResponse {
  code?: number;
  status?: number;
  nickname?: string;
  avatarUrl?: string;
}

export const kugouQrLoginAdapter: QrLoginAdapter = {
  create: async () => {
    const res = await kugouCall<KgQrKeyResponse>("login_qr_key");
    if (!res?.key || !res?.content) throw new Error("kg qr key missing");
    return { key: res.key, content: res.content };
  },
  check: async (key: string) => {
    const res = await kugouCall<KgQrCheckResponse>("login_qr_check", { key });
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
};

export const fetchKugouLoginStatus = async (): Promise<PlatformProfile | null> => {
  try {
    const data = await kugouCall<KgUserDetailResponse>("user_detail");
    if (data?.code === 200 && data.loggedIn && data.profile) return data.profile;
    return null;
  } catch (err) {
    console.warn("[kugou] fetch login status failed:", err);
    return null;
  }
};

export const logoutKugou = async (): Promise<void> => {
  await providerClient.clearSession("kugou");
};

export const setKugouCookie = async (cookieString: string): Promise<boolean> => {
  const res = await providerClient.setCookie("kugou", cookieString);
  return res.ok;
};
