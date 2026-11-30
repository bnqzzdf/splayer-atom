
import crypto from "node:crypto";
import zlib from "node:zlib";
import type {
  HostApi,
  MusicUrlReq,
  MusicUrlRes,
  MusicUrlUnavailableReason,
  PluginAction,
  PluginQuality,
  PluginUpdateInfo,
  SourceCapability,
} from "@shared/types/plugin";

const LX_TO_HOST_QUALITY: Record<string, PluginQuality> = {
  "128k": "lq",
  "128": "lq",
  standard: "lq",
  "192k": "sq",
  "192": "sq",
  "320k": "hq",
  "320": "hq",
  high: "hq",
  hq: "hq",
  flac: "lossless",
  ape: "lossless",
  wav: "lossless",
  lossless: "lossless",
  sq: "lossless",
  flac24bit: "hi-res",
  hires: "hi-res",
  "hi-res": "hi-res",
};

const HOST_TO_LX_QUALITY: Record<PluginQuality, string> = {
  lq: "128k",
  sq: "192k",
  hq: "320k",
  lossless: "flac",
  "hi-res": "flac24bit",
};

const mapLxQualityToHost = (q: string): PluginQuality | null =>
  LX_TO_HOST_QUALITY[String(q).toLowerCase()] ?? null;

const mapHostQualityToLx = (q: PluginQuality): string => HOST_TO_LX_QUALITY[q] ?? "320k";

const normalizeUnavailableReason = (value: unknown): MusicUrlUnavailableReason | null => {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (!key) return null;
  if (["vip", "vip_required", "member", "member_only", "need_vip"].includes(key)) return "vip";
  if (["purchase", "buy", "paid", "album", "need_purchase"].includes(key)) return "purchase";
  if (["trial", "free_trial", "trial_only", "try"].includes(key)) return "trial";
  if (["unavailable", "no_copyright", "copyright", "offline", "not_available"].includes(key)) {
    return "unavailable";
  }
  return null;
};

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const EVENT_NAMES = {
  request: "request",
  inited: "inited",
  updateAlert: "updateAlert",
} as const;

const eventNames: readonly string[] = Object.values(EVENT_NAMES);

type LxRequestCallback = (
  err: Error | null,
  resp?: {
    statusCode: number;
    statusMessage?: string;
    headers: Record<string, string>;
    bytes?: number;
    raw?: Buffer;
    body?: unknown;
  },
  body?: unknown,
) => void;

type LxRequestHandler = (req: {
  source: string;
  action: string;
  info: Record<string, unknown>;
}) => unknown | Promise<unknown>;

export interface LxCurrentScriptInfo {
  name: string;
  description: string;
  version: string;
  author: string;
  homepage: string;
  rawScript: string;
}

const toBuffer = (val: unknown): Buffer => {
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof Uint8Array || val instanceof ArrayBuffer)
    return Buffer.from(val as ArrayBuffer);
  if (Array.isArray(val)) return Buffer.from(val as number[]);
  if (typeof val === "string") return Buffer.from(val, "utf-8");
  return Buffer.alloc(0);
};

const buildLxUtils = (): object => ({
  crypto: {
    aesEncrypt: (
      buffer: Buffer | Uint8Array | number[],
      mode: string,
      key: Buffer | Uint8Array | number[],
      iv?: Buffer | Uint8Array | number[],
    ): Buffer => {
      const buf = toBuffer(buffer);
      const keyBuf = toBuffer(key);
      const ivBuf = iv ? toBuffer(iv) : null;
      const cipher = crypto.createCipheriv(mode, keyBuf, ivBuf);
      return Buffer.concat([cipher.update(buf), cipher.final()]);
    },
    rsaEncrypt: (buffer: Buffer | Uint8Array | number[], key: string): Buffer => {
      const buf = toBuffer(buffer);
      const padded = buf.length < 128 ? Buffer.concat([Buffer.alloc(128 - buf.length), buf]) : buf;
      return crypto.publicEncrypt({ key, padding: crypto.constants.RSA_NO_PADDING }, padded);
    },
    randomBytes: (size: number): Buffer => crypto.randomBytes(size),
    md5: (str: string | Uint8Array | number[]): string =>
      crypto
        .createHash("md5")
        .update(typeof str === "string" ? str : toBuffer(str))
        .digest("hex"),
  },
  buffer: {
    from: (
      data: ArrayBuffer | SharedArrayBuffer | string | Uint8Array | number[],
      encoding?: BufferEncoding,
    ): Buffer =>
      typeof data === "string" ? Buffer.from(data, encoding) : Buffer.from(data as ArrayBuffer),
    bufToString: (
      buf: Buffer | Uint8Array | string | number[],
      format: BufferEncoding = "utf-8",
    ): string => {
      if (typeof buf === "string") return Buffer.from(buf, "binary").toString(format);
      return toBuffer(buf).toString(format);
    },
  },
  zlib: {
    inflate: (buf: Buffer | Uint8Array | number[]): Promise<Buffer> =>
      new Promise((resolve, reject) => {
        zlib.inflate(toBuffer(buf), (err, data) => {
          if (err) reject(new Error(err.message));
          else resolve(data);
        });
      }),
    deflate: (data: Buffer | Uint8Array | string | number[]): Promise<Buffer> =>
      new Promise((resolve, reject) => {
        zlib.deflate(toBuffer(data), (err, buf) => {
          if (err) reject(new Error(err.message));
          else resolve(buf);
        });
      }),
  },
});

export interface LxMusicInfo {
  id: string;
  songmid: string;
  songId: string;
  name: string;
  singer: string;
  source: string;
  interval: string | null;
  img: string | null;
  lrc: string | null;
  otherSource: unknown;
  types: string[];
  _types: Record<string, unknown>;
  typeUrl: Record<string, unknown>;
  hash: string;
  strMediaMid: string;
  copyrightId: string;
  albumId: string;
  albumName: string;
  meta: {
    songId: string;
    albumName: string;
    albumId: string;
    picUrl: string | null;
    hash: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

const normalizeLxMusicInfo = (
  raw: MusicUrlReq["musicInfo"] | undefined,
  source: string,
): LxMusicInfo => {
  const info = raw ?? { songmid: "" };
  const meta =
    typeof info.meta === "object" && info.meta !== null
      ? (info.meta as Record<string, unknown>)
      : {};
  const id = String(info.id ?? info.songmid ?? info.songId ?? meta.songId ?? "");
  const name = String(info.name ?? info.title ?? "");
  const singer = String(info.singer ?? info.artist ?? "");
  const albumName = String(info.albumName ?? meta.albumName ?? "");
  const albumId = String(info.albumId ?? meta.albumId ?? "");
  const interval = typeof info.interval === "string" ? info.interval : null;
  const img = (info.img ?? info.pic ?? meta.picUrl ?? null) as string | null;
  const rawHash = info.hash ?? meta.hash;
  const hash =
    typeof rawHash === "string" && rawHash.length > 0
      ? rawHash
      : id.length === 32 && /^[0-9a-fA-F]{32}$/.test(id)
        ? id
        : "";

  return {
    ...info,
    name,
    singer,
    source,
    songmid: id,
    id,
    songId: id,
    albumId,
    albumName,
    interval,
    img,
    lrc: (info.lrc as string | null | undefined) ?? null,
    otherSource: info.otherSource ?? null,
    types: Array.isArray(info.types) ? (info.types as string[]) : [],
    _types:
      typeof info._types === "object" && info._types !== null
        ? (info._types as Record<string, unknown>)
        : {},
    typeUrl: {},
    hash,
    strMediaMid: typeof info.strMediaMid === "string" ? info.strMediaMid : id,
    copyrightId: typeof info.copyrightId === "string" ? info.copyrightId : "",
    meta: {
      songId: id,
      albumName,
      albumId,
      picUrl: img,
      hash,
      ...meta,
    },
  };
};

export const installLxShim = (
  sandboxGlobal: Record<string, unknown>,
  splayer: HostApi,
  handlers: Map<PluginAction, (req: unknown) => Promise<unknown>>,
  onSources: (sources: Record<string, SourceCapability>) => void,
  onUpdateAvailable: (info: PluginUpdateInfo) => void,
  scriptInfo?: LxCurrentScriptInfo,
): void => {
  let requestHandler: LxRequestHandler | null = null;
  let inited = false;
  let updateAlerted = false;

  const lxApi = {
    EVENT_NAMES,
    version: "2.0.0",
    env: "desktop",

    request(
      url: string,
      opts: Record<string, unknown> | undefined,
      callback: LxRequestCallback,
    ): () => void {
      const o = opts ?? {};
      const method = ((o.method as string) ?? "GET").toUpperCase() as "GET" | "POST";
      const timeout = typeof o.timeout === "number" ? (o.timeout as number) : undefined;
      const headers: Record<string, string> = {};
      const rawHeaders = (o.headers as Record<string, unknown> | undefined) ?? {};
      for (const [k, v] of Object.entries(rawHeaders)) {
        if (typeof v === "string") headers[k] = v;
        else if (v != null) headers[k] = String(v);
      }
      const rawBody = o.body;
      const rawForm = (o.form ?? o.formData) as Record<string, unknown> | undefined;
      let body: string | Uint8Array | ArrayBuffer | undefined;
      let formContentType: string | undefined;
      if (rawBody != null) {
        if (typeof rawBody === "string") body = rawBody;
        else if (rawBody instanceof Uint8Array || rawBody instanceof ArrayBuffer) body = rawBody;
        else if (typeof rawBody === "object") {
          try {
            body = JSON.stringify(rawBody);
          } catch {
            body = undefined;
          }
        }
      } else if (rawForm && typeof rawForm === "object") {
        const usp = new URLSearchParams();
        for (const [field, value] of Object.entries(rawForm)) {
          if (value == null) continue;
          usp.append(field, String(value));
        }
        body = usp.toString();
        formContentType = "application/x-www-form-urlencoded";
      }
      const hasUserAgent = Object.keys(headers).some((k) => k.toLowerCase() === "user-agent");
      if (!hasUserAgent) {
        headers["User-Agent"] = DEFAULT_USER_AGENT;
      }

      const finalHeaders: Record<string, string> = formContentType
        ? { "content-type": formContentType, ...headers }
        : headers;
      let aborted = false;

      const safeCallback: LxRequestCallback = (err, resp, body) => {
        if (aborted) return;
        try {
          callback(err, resp, body);
        } catch (cbErr) {
          splayer.log.error("[lx-shim] request callback threw:", (cbErr as Error)?.message);
        }
      };

      splayer
        .request(url, {
          method,
          headers: finalHeaders,
          body,
          timeout,
          responseType: "text",
        })
        .then((resp) => {
          if (aborted) return;
          const rawText = typeof resp.body === "string" ? (resp.body as string) : "";
          let parsedBody: unknown = rawText;
          try {
            parsedBody = JSON.parse(rawText);
          } catch {
          }
          const raw = Buffer.from(rawText, "utf-8");
          safeCallback(
            null,
            {
              statusCode: resp.status,
              statusMessage: resp.status === 200 ? "OK" : "",
              headers: resp.headers,
              bytes: raw.byteLength,
              raw,
              body: parsedBody,
            },
            parsedBody,
          );
        })
        .catch((err: Error) => {
          if (aborted) return;
          safeCallback(err, undefined, null);
        });

      return () => {
        aborted = true;
      };
    },

    on(eventName: string, handler: LxRequestHandler): Promise<void> {
      if (!eventNames.includes(eventName)) {
        return Promise.reject(new Error("The event is not supported: " + eventName));
      }
      if (eventName === EVENT_NAMES.request) {
        requestHandler = handler;
        return Promise.resolve();
      }
      return Promise.reject(new Error("The event is not supported: " + eventName));
    },

    send(eventName: string, data: Record<string, unknown>): Promise<void> {
      return new Promise((resolve, reject) => {
        if (!eventNames.includes(eventName)) {
          reject(new Error("The event is not supported: " + eventName));
          return;
        }
        switch (eventName) {
          case EVENT_NAMES.inited: {
            if (inited) {
              reject(new Error("Script is inited"));
              return;
            }
            inited = true;
            const rawSources =
              (data?.sources as Record<
                string,
                {
                  name?: string;
                  actions?: string[];
                  qualitys?: string[];
                  qualities?: string[];
                  [key: string]: unknown;
                }
              >) ?? {};
            const normalized: Record<string, SourceCapability> = {};
            for (const [key, cap] of Object.entries(rawSources)) {
              const rawQualities = cap.qualitys ?? cap.qualities ?? [];
              const mapped = new Set<PluginQuality>();
              for (const q of rawQualities) {
                const host = mapLxQualityToHost(q);
                if (host) mapped.add(host);
              }
              const actions = (cap.actions ?? []).filter(
                (action): action is PluginAction => action === "musicUrl",
              );
              if (actions.length === 0) continue;
              normalized[key] = {
                name: cap.name ?? key,
                actions,
                qualities: Array.from(mapped),
              };
            }
            onSources(normalized);
            resolve();
            return;
          }
          case EVENT_NAMES.updateAlert: {
            if (updateAlerted) {
              reject(new Error("The update alert can only be called once."));
              return;
            }
            updateAlerted = true;
            onUpdateAvailable({
              log: typeof data?.log === "string" ? (data.log as string) : undefined,
              updateUrl:
                typeof data?.updateUrl === "string" ? (data.updateUrl as string) : undefined,
              version: typeof data?.version === "string" ? (data.version as string) : undefined,
              updatedAt: Date.now(),
            });
            resolve();
            return;
          }
          default:
            reject(new Error("Unknown event name: " + eventName));
        }
      });
    },

    utils: buildLxUtils(),

    currentScriptInfo: scriptInfo ?? {
      name: "",
      description: "",
      version: "",
      author: "",
      homepage: "",
      rawScript: "",
    },
  };

  sandboxGlobal.lx = lxApi;
  sandboxGlobal.window = { lx: lxApi };

  const registerAction = (action: PluginAction): void => {
    handlers.set(action, async (req: unknown) => {
      if (!requestHandler) {
        splayer.log.warn("[lx-shim] no request handler registered for action", action);
        throw Object.assign(new Error("lx plugin has not registered request handler"), {
          code: "PLUGIN_NOT_READY",
        });
      }
      const reqObj = req as MusicUrlReq;
      const source = reqObj.source ?? "";
      const hostQuality = reqObj.quality;
      const lxType = hostQuality ? mapHostQualityToLx(hostQuality) : undefined;
      const info = {
        type: lxType,
        musicInfo: normalizeLxMusicInfo(reqObj.musicInfo, source),
      };
      const raw = await Promise.resolve(requestHandler({ source, action, info }));
      if (typeof raw === "string") return { url: raw } as MusicUrlRes;
      if (raw && typeof raw === "object") {
        const record = raw as Record<string, unknown>;
        const url = record.url;
        if (typeof url === "string") {
          const reason = normalizeUnavailableReason(record.reason);
          const trial = typeof record.trial === "boolean" ? record.trial : undefined;
          return {
            url,
            ...(reason ? { reason } : {}),
            ...(trial === undefined ? {} : { trial }),
          } as MusicUrlRes;
        }
      }
      throw Object.assign(new Error("lx plugin returned invalid musicUrl result"), {
        code: "PLUGIN_INVALID_RESULT",
      });
    });
  };

  (["musicUrl"] as PluginAction[]).forEach(registerAction);
};
