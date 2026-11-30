
import type { ApiCallResponse } from "@shared/types/apis";
import { providerClient } from "@/core/providerClient";

export const qqmusicCall = async <T = unknown>(
  name: string,
  params?: Record<string, unknown>,
): Promise<T> => {
  const res: ApiCallResponse = await providerClient.call("qqmusic", name, params);
  if (!res.ok) throw new Error(res.error);
  return (res.data ?? res.body) as T;
};

type QQMusicProxy = Record<string, <T = unknown>(params?: Record<string, unknown>) => Promise<T>>;

export const qqmusic: QQMusicProxy = new Proxy({} as QQMusicProxy, {
  get:
    (_t, name: string) =>
    <T = unknown>(params?: Record<string, unknown>) =>
      qqmusicCall<T>(name, params),
});
