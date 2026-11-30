
import type { ApiCallResponse } from "@shared/types/apis";
import { isExplicitNeteaseAuthFailure } from "@/apis/neteaseAuth";
import { providerClient } from "@/core/providerClient";

type AuthFailureListener = (error: NeteaseApiError) => void;

interface NeteaseCallOptions {
  notifyAuthFailure?: boolean;
}

let authFailureListener: AuthFailureListener | null = null;

export class NeteaseApiError extends Error {
  readonly status?: number;
  readonly body?: unknown;

  constructor(message: string, status?: number, body?: unknown) {
    super(message);
    this.name = "NeteaseApiError";
    this.status = status;
    this.body = body;
  }
}

export const neteaseRaw = async (
  name: string,
  params?: Record<string, unknown>,
  options?: NeteaseCallOptions,
): Promise<{ status: number; body: unknown }> => {
  const res: ApiCallResponse = await providerClient.call("netease", name, params);
  if (!res.ok) {
    const error = new NeteaseApiError(res.error, res.status, res.body);
    if (
      options?.notifyAuthFailure !== false &&
      name !== "login_status" &&
      isExplicitNeteaseAuthFailure(error)
    ) {
      authFailureListener?.(error);
    }
    throw error;
  }
  return { status: res.status ?? 200, body: res.body };
};

export const neteaseCall = async <T = any>(
  name: string,
  params?: Record<string, unknown>,
  options?: NeteaseCallOptions,
): Promise<T> => {
  const res = await neteaseRaw(name, params, options);
  return res.body as T;
};

type NeteaseProxy = Record<string, <T = any>(params?: Record<string, unknown>) => Promise<T>>;

export const netease: NeteaseProxy = new Proxy({} as NeteaseProxy, {
  get:
    (_t, name: string) =>
    <T = any>(params?: Record<string, unknown>) =>
      neteaseCall<T>(name, params),
});

export const clearNeteaseSession = (): Promise<void> => providerClient.clearSession("netease");

export const onNeteaseAuthFailure = (listener: AuthFailureListener): (() => void) => {
  authFailureListener = listener;
  return () => {
    if (authFailureListener === listener) authFailureListener = null;
  };
};
