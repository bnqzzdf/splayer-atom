
import type { ApiCallResponse } from "@shared/types/apis";
import { providerClient } from "@/core/providerClient";

export const kugouCall = async <T = unknown>(
  name: string,
  params?: Record<string, unknown>,
): Promise<T> => {
  const res: ApiCallResponse = await providerClient.call("kugou", name, params);
  if (!res.ok) throw new Error(res.error);
  return (res.data ?? res.body) as T;
};

type KugouProxy = Record<string, <T = unknown>(params?: Record<string, unknown>) => Promise<T>>;

export const kugou: KugouProxy = new Proxy({} as KugouProxy, {
  get:
    (_t, name: string) =>
    <T = unknown>(params?: Record<string, unknown>) =>
      kugouCall<T>(name, params),
});
