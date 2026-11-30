import { clearQobuzAuth, getQobuzAuth, getQobuzAuthStatus, setQobuzAuth } from "./auth";
import { callStreamingNative } from "@main/apis/streamingNative";
import { coreLog } from "@main/utils/logger";

export type QobuzParams = Record<string, unknown>;

const nativeAuth = (): Record<string, unknown> => {
  const auth = getQobuzAuth();
  if (!auth) return {};
  return {
    user_id: auth.userId,
    user_auth_token: auth.token,
  };
};

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

const stringValue = (value: unknown): string | undefined => {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
};

const persistQobuzSession = (
  response: Record<string, unknown>,
  fallback: QobuzParams = {},
): unknown => {
  const token =
    stringValue(response.user_auth_token) ??
    stringValue(fallback.user_auth_token) ??
    stringValue(fallback.userAuthToken);
  if (!token) throw new Error("Qobuz 登录响应缺少 user_auth_token");

  const user = asRecord(response.user);
  const userId =
    stringValue(response.user_id) ??
    stringValue(user.id) ??
    stringValue(fallback.user_id) ??
    stringValue(fallback.userId);
  const username =
    stringValue(response.display_name) ??
    stringValue(user.login) ??
    stringValue(user.display_name) ??
    userId;

  setQobuzAuth({ token, userId, username });
  return response;
};

const authLogin = async (params: QobuzParams): Promise<unknown> => {
  const response = asRecord(await callStreamingNative("qobuz", "auth_login", nativeAuth(), params));
  return persistQobuzSession(response, params);
};

const authStatus = async (): Promise<unknown> => {
  if (!getQobuzAuth()) return getQobuzAuthStatus();
  return callStreamingNative("qobuz", "auth_status", nativeAuth(), {});
};

const authOauthStart = async (params: QobuzParams): Promise<unknown> =>
  callStreamingNative("qobuz", "auth_oauth_start", {}, params);

const authOauthAwait = async (params: QobuzParams): Promise<unknown> => {
  const response = asRecord(await callStreamingNative("qobuz", "auth_oauth_await", {}, params));
  return persistQobuzSession(response);
};

const authLogout = async (): Promise<unknown> => {
  const auth = nativeAuth();
  clearQobuzAuth();
  void callStreamingNative("qobuz", "auth_logout", auth, {}).catch((error) => {
    coreLog.warn("[qobuz] 远端登出失败（本地凭据已清除，不影响登出）：", error);
  });
  return { status: "success", loggedIn: false };
};

export const callQobuz = async (name: string, params: QobuzParams = {}): Promise<unknown> => {
  if (name === "auth_login" || name === "login") return authLogin(params);
  if (name === "auth_oauth_start" || name === "oauth_start") return authOauthStart(params);
  if (name === "auth_oauth_await" || name === "oauth_await") return authOauthAwait(params);
  if (name === "auth_status" || name === "status" || name === "user_detail") {
    return authStatus();
  }
  if (name === "auth_logout" || name === "logout") return authLogout();

  const response = await callStreamingNative("qobuz", name, nativeAuth(), params);
  if (name === "track_getFileUrl" || name === "song_url") {
    const record = asRecord(response);
    const data = asRecord(record.data);
    return { ...data, raw: record.raw };
  }
  return response;
};
