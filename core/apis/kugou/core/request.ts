
import { KG_GATEWAY_URL, getKgAppid, getKgClientver } from "./config";
import { cleanKgResponse, getDeviceMid, signatureAndroidParams } from "./crypto";
import { getSessionCookies } from "@main/database/sessions";

interface FetchOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export interface KGRawBody {
  status?: number;
  error_code?: number;
  errcode?: number;
  err_code?: number;
  data?: unknown;
  info?: unknown;
  [key: string]: unknown;
}

export const kgRequest = async <T = unknown>(
  url: string,
  options: FetchOptions = {},
): Promise<T> => {
  const res = await fetch(url, {
    method: "GET",
    headers: options.headers,
    signal: options.signal ?? AbortSignal.timeout(8000),
  });
  if (res.status !== 200) throw new Error(`KG HTTP ${res.status}`);

  const rawText = await res.text();
  const cleaned = cleanKgResponse(rawText);
  const body = JSON.parse(cleaned) as KGRawBody;

  const code = body.error_code ?? body.errcode ?? body.err_code ?? 0;
  if (code !== 0 && code !== 200) throw new Error(`KG API error_code=${code}`);

  return body as T;
};

export interface GatewayRequestOptions {
  method?: "GET" | "POST";
  baseURL?: string;
  params?: Record<string, unknown>;
  data?: unknown;
  headers?: Record<string, string>;
  notSignature?: boolean;
  timeoutMs?: number;
}

export const kgGatewayRequest = async <T = KGRawBody>(
  path: string,
  options: GatewayRequestOptions = {},
): Promise<T> => {
  const {
    method = "GET",
    baseURL = KG_GATEWAY_URL,
    params = {},
    data,
    headers = {},
    notSignature = false,
    timeoutMs = 8000,
  } = options;

  const clienttime = Math.floor(Date.now() / 1000);
  const mid = getDeviceMid();
  const session = getSessionCookies("kugou");
  const dfid = session.dfid || "-";
  const uuid = "-";

  const defaultParams: Record<string, unknown> = {
    dfid,
    mid,
    uuid,
    appid: getKgAppid(),
    clientver: getKgClientver(),
    clienttime,
    ...(session.token ? { token: session.token } : {}),
    ...(session.userid ? { userid: session.userid } : {}),
  };

  const mergedParams = { ...defaultParams, ...params };

  const serializedData =
    data !== undefined
      ? typeof data === "string" || Buffer.isBuffer(data)
        ? data
        : JSON.stringify(data)
      : "";

  if (!mergedParams.signature && !notSignature) {
    mergedParams.signature = signatureAndroidParams(mergedParams, serializedData);
  }

  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(mergedParams)) {
    if (value !== undefined && value !== null) {
      searchParams.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
    }
  }

  const queryStr = searchParams.toString();
  const fullUrl = `${baseURL}${path}${queryStr ? `?${queryStr}` : ""}`;

  const defaultHeaders: Record<string, string> = {
    "User-Agent": "Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi",
    dfid,
    clienttime: String(clienttime),
    mid,
    "kg-rc": "1",
    "kg-thash": "5d816a0",
    "kg-rec": "1",
    "kg-rf": "B9EDA08A64250DEFFBCADDEE00F8F25F",
  };

  if (method === "POST" && !headers["Content-Type"]) {
    defaultHeaders["Content-Type"] = "application/json";
  }

  const res = await fetch(fullUrl, {
    method,
    headers: { ...defaultHeaders, ...headers },
    body: method === "POST" ? (serializedData as BodyInit) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) throw new Error(`KG Gateway HTTP ${res.status}`);

  const rawText = await res.text();
  const cleaned = cleanKgResponse(rawText);
  const body = JSON.parse(cleaned) as KGRawBody;

  const code = body.error_code ?? body.errcode ?? body.err_code ?? 0;
  if (code !== 0 && code !== 200) {
    throw new Error(
      `KG Gateway API error: code=${code}, msg=${body.msg || body.error || "unknown"}`,
    );
  }

  return body as T;
};
