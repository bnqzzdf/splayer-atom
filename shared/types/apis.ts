
export type ApiPlatform = "netease" | "qqmusic" | "kugou" | "qobuz" | "tidal";

export const MANAGED_PROVIDER_PLATFORMS = [
  "netease",
  "qqmusic",
  "kugou",
  "qobuz",
  "tidal",
] as const;
export type ManagedProviderPlatform = (typeof MANAGED_PROVIDER_PLATFORMS)[number];

export const isManagedProviderPlatform = (value: unknown): value is ManagedProviderPlatform =>
  typeof value === "string" &&
  MANAGED_PROVIDER_PLATFORMS.includes(value as ManagedProviderPlatform);

export interface ProviderSessionState {
  authenticated: boolean;
  userId?: string;
  username?: string;
  countryCode?: string;
  expiresAt?: number;
  refreshable?: boolean;
}

export type ProviderSessionsSnapshot = Record<ManagedProviderPlatform, ProviderSessionState>;

export type ApiCallResponse =
  | { ok: true; status?: number; body?: unknown; data?: unknown }
  | { ok: false; error: string; status?: number; body?: unknown };
