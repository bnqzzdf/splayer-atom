
import type { ApiCallResponse } from "@shared/types/apis";
import { providerClient } from "@/core/providerClient";

export const tidalCall = async <T = any>(
  name: string,
  params?: Record<string, unknown>,
): Promise<T> => {
  const res: ApiCallResponse = await providerClient.call("tidal", name, params);
  if (!res.ok) throw new Error(res.error);
  return (res.body ?? res.data) as T;
};


export interface TidalDeviceAuthorizationResponse {
  status: string;
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  interval: number;
  expiresIn: number;
}

export const authDeviceAuthorization = (clientId?: string, clientSecret?: string) =>
  tidalCall<TidalDeviceAuthorizationResponse>("auth_device_authorization", {
    client_id: clientId,
    client_secret: clientSecret,
  });

export interface TidalTokenPollResponse {
  status: "success" | "pending" | "expired" | "denied" | "timeout" | "error";
  username?: string;
  countryCode?: string;
  expiresAt?: number;
  message?: string;
}

export const authTokenPoll = (deviceCode: string, clientId?: string, clientSecret?: string) =>
  tidalCall<TidalTokenPollResponse>("auth_token_poll", {
    device_code: deviceCode,
    client_id: clientId,
    client_secret: clientSecret,
  });

export const logout = () => tidalCall("auth_logout");

export const authStatus = () =>
  tidalCall<{
    status: string;
    loggedIn: boolean;
    userId?: string;
    username?: string;
    countryCode?: string;
    clientId?: string;
    expiresAt?: number;
  }>("auth_status");

export interface TidalAuthorizeResponse {
  status: string;
  url: string;
  state: string;
  redirectUri: string;
}

export const authAuthorize = (redirectBase?: string, clientId?: string) =>
  tidalCall<TidalAuthorizeResponse>("auth_authorize", {
    redirect_base: redirectBase,
    client_id: clientId,
  });

export const authExchange = (code: string, state?: string) =>
  tidalCall("auth_exchange", { code, state });


export const pagesHome = (params?: { device_type?: string; locale?: string }) =>
  tidalCall<{ title?: string; rows?: unknown[] }>("pages_home", params);

export const pagesGet = (
  pageId: string,
  params?: { locale?: string; limit?: number; offset?: number; device_type?: string },
) => tidalCall("pages_get", { page_id: pageId, ...params });

export const genres = (params?: { locale?: string }) => tidalCall<unknown[]>("genres", params);
