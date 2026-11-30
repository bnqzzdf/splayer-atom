
import type { ApiCallResponse } from "@shared/types/apis";
import { providerClient } from "@/core/providerClient";

export const qobuzCall = async <T = any>(
  name: string,
  params?: Record<string, unknown>,
): Promise<T> => {
  const res: ApiCallResponse = await providerClient.call("qobuz", name, params);
  if (!res.ok) throw new Error(res.error);
  return (res.body ?? res.data) as T;
};

export const login = (userId: string, userAuthToken: string) =>
  qobuzCall<{ status: string; user?: { id: string; login: string } }>("auth_login", {
    ...(userId.trim() ? { user_id: userId.trim() } : {}),
    user_auth_token: userAuthToken,
  });

export const logout = () => qobuzCall("auth_logout");

export const authStatus = () =>
  qobuzCall<{ status: string; loggedIn: boolean; username?: string; userId?: string }>(
    "auth_status",
  );

export type QobuzOauthStartResponse = {
  status: string;
  url: string;
  port: number;
  redirectUri: string;
  state: string;
  expiresIn: number;
  bindAddr?: string;
};

export const oauthStart = (redirectHost?: string) =>
  qobuzCall<QobuzOauthStartResponse>(
    "auth_oauth_start",
    redirectHost ? { redirectHost } : undefined,
  );

export const oauthAwait = () =>
  qobuzCall<{ status: string; user_id?: string; display_name?: string }>("auth_oauth_await");

export const discoverIndex = (params?: { genre_id?: string; limit?: number; offset?: number }) =>
  qobuzCall<{ containers?: Record<string, unknown> }>("discover_index", params);

export const genreList = (params?: { locale?: string }) =>
  qobuzCall<{ genres?: { items?: unknown[]; total?: number } }>("genre_list", params);

export const discoverSection = (
  section: string,
  params?: { genre_id?: string; limit?: number; offset?: number },
) =>
  qobuzCall<{ items?: unknown[]; has_more?: boolean }>("discover_section", {
    section,
    ...params,
  });
