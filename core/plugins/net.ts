
import { runtimeFetch } from "@main/atom/runtime/fetch";
import type { HostRequestOptions, HostRequestResult } from "@shared/types/plugin";
import {
  REQUEST_DEFAULT_TIMEOUT,
  REQUEST_MAX_TIMEOUT,
  INSTALL_URL_MAX_SIZE,
  INSTALL_URL_TIMEOUT,
  PluginErrorCodes,
} from "@shared/defaults/plugin-api";

export const fetchScript = async (url: string): Promise<string> => {
  const parsed = new URL(url);
  const isLoopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    throw new Error(`protocol not allowed: ${parsed.protocol}`);
  }
  const resp = await runtimeFetch(url, {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(INSTALL_URL_TIMEOUT),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const lenHeader = resp.headers.get("content-length");
  if (lenHeader && Number(lenHeader) > INSTALL_URL_MAX_SIZE) {
    throw new Error("PLUGIN_INSTALL_URL_TOO_LARGE");
  }
  const buf = await resp.arrayBuffer();
  if (buf.byteLength > INSTALL_URL_MAX_SIZE) {
    throw new Error("PLUGIN_INSTALL_URL_TOO_LARGE");
  }
  return new TextDecoder("utf-8").decode(buf);
};

export const hostRequest = async (
  url: string,
  opts: HostRequestOptions = {},
): Promise<HostRequestResult> => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw Object.assign(new Error(`invalid url: ${url}`), {
      code: PluginErrorCodes.URL_NOT_ALLOWED,
    });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw Object.assign(new Error(`protocol not allowed: ${parsed.protocol}`), {
      code: PluginErrorCodes.URL_NOT_ALLOWED,
    });
  }

  const timeoutMs = Math.min(
    Math.max(opts.timeout ?? REQUEST_DEFAULT_TIMEOUT, 1_000),
    REQUEST_MAX_TIMEOUT,
  );
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  let body: BodyInit | undefined;
  if (opts.body != null) {
    if (typeof opts.body === "string") body = opts.body;
    else if (opts.body instanceof ArrayBuffer) body = opts.body;
    else {
      const u8 = opts.body as Uint8Array;
      body = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    }
  }

  try {
    const resp = await runtimeFetch(url, {
      method: opts.method ?? "GET",
      headers: opts.headers ?? {},
      body,
      signal: ctrl.signal,
    });

    const headers: Record<string, string> = {};
    resp.headers.forEach((value, key) => {
      headers[key] = value;
    });

    let responseBody: unknown;
    const type = opts.responseType ?? "text";
    if (type === "arraybuffer") {
      responseBody = new Uint8Array(await resp.arrayBuffer());
    } else if (type === "json") {
      const text = await resp.text();
      try {
        responseBody = JSON.parse(text);
      } catch {
        responseBody = text;
      }
    } else {
      responseBody = await resp.text();
    }

    return { status: resp.status, headers, body: responseBody };
  } catch (err) {
    if ((err as Error).name === "AbortError") {
      throw Object.assign(new Error("request timeout"), {
        code: PluginErrorCodes.REQUEST_TIMEOUT,
      });
    }
    throw Object.assign(
      new Error(`network error: ${err instanceof Error ? err.message : String(err)}`),
      { code: PluginErrorCodes.NETWORK_ERROR },
    );
  } finally {
    clearTimeout(timer);
  }
};
