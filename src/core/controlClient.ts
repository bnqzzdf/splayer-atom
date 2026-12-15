import { assertCoreProtocolCompatible } from "@shared/constants/coreProtocol";
import type {
  CoreDiagnosticsSnapshot,
  CoreInfo,
  CoreLogLevel,
  CoreLogLevelSnapshot,
} from "@shared/types/core";
import type { IpcResponse } from "@shared/types/player";

const location = typeof window !== "undefined" ? window.location : null;
const host = location?.hostname || "127.0.0.1";
const dev = import.meta.env?.DEV === true;

export const coreApiOrigin = location
  ? dev
    ? `${location.protocol}//${host}:14558`
    : location.origin
  : "";

const rawRequest = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(`${coreApiOrigin}/api${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = (await response.json().catch(() => null)) as T | { error?: string } | null;
  if (!response.ok) {
    const message = data && typeof data === "object" && "error" in data ? data.error : null;
    throw new Error(message || `HTTP ${response.status}`);
  }
  return data as T;
};

let coreInfoPromise: Promise<CoreInfo> | null = null;

export const getCoreInfo = (): Promise<CoreInfo> => {
  coreInfoPromise ??= rawRequest<CoreInfo>("/info").catch((error) => {
    coreInfoPromise = null;
    throw error;
  });
  return coreInfoPromise;
};

export const refreshCoreInfo = (): Promise<CoreInfo> => {
  const req = rawRequest<CoreInfo>("/info").catch((error) => {
    if (coreInfoPromise === req) coreInfoPromise = null;
    throw error;
  });
  coreInfoPromise = req;
  return req;
};

export const ensureCoreProtocolCompatible = async (): Promise<CoreInfo> => {
  const info = await getCoreInfo();
  assertCoreProtocolCompatible(info);
  return info;
};

export const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
  if (path !== "/info") await ensureCoreProtocolCompatible();
  return rawRequest<T>(path, init);
};

export const coreResult = async <T>(path: string, init?: RequestInit): Promise<IpcResponse<T>> => {
  try {
    return { success: true, data: await request<T>(path, init) };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
};

export const coreCommand = async (path: string, body?: unknown): Promise<IpcResponse> => {
  try {
    await request(path, {
      method: "POST",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
};

export const getCoreLogLevel = (): Promise<CoreLogLevelSnapshot> =>
  request<CoreLogLevelSnapshot>("/system/log-level");

export const setCoreLogLevel = (level: CoreLogLevel): Promise<CoreLogLevelSnapshot> =>
  request<CoreLogLevelSnapshot>("/system/log-level", {
    method: "POST",
    body: JSON.stringify({ level }),
  });

export const getCoreDiagnostics = (): Promise<CoreDiagnosticsSnapshot> =>
  request<CoreDiagnosticsSnapshot>("/system/diagnostics");
