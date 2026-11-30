export type Platform = "netease" | "qqmusic" | "kugou" | "qobuz" | "tidal";

export const PLATFORM_SHORT_NAME: Record<Platform, string> = {
  netease: "NCM",
  qqmusic: "QM",
  kugou: "KG",
  qobuz: "Qobuz",
  tidal: "TIDAL",
};

export const ALL_PLATFORMS: Platform[] = ["netease", "qqmusic", "kugou", "qobuz", "tidal"];

const PLATFORM_SET = new Set<string>(ALL_PLATFORMS);

export const isPlatform = (source: string | undefined): source is Platform =>
  source !== undefined && PLATFORM_SET.has(source);

export interface PlatformProfile {
  userId: string;
  nickname: string;
  avatarUrl: string;
  isVip: boolean;
  vipLevel?: number;
}
