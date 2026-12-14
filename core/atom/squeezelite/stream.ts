import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { materializeDirectInput } from "@main/atom/directInput";
import { parseSacdPlaybackSource } from "@main/atom/sacdInput";
import { getEngine } from "@main/services/engine";
import type { ResolvedPlaybackSource } from "@main/services/playbackSourceResolver";
import { playerLog } from "@main/utils/logger";
import type { AudioQuality, PlaybackQueueItem, PlayerOutputPath } from "@shared/types/player";
import type { MediaStreamHandle } from "@splayer/audio-engine";
import {
  buildStreamingWavHeader,
  slimPcmSampleSizeCode,
  slimSampleRateCode,
  type SlimStrmFormat,
} from "./protocol";
import type { SqueezeliteClient } from "./server";

const STREAM_CHUNK_BYTES = 64 * 1024;

type StreamBacking =
  | { mode: "native-stream"; handle: MediaStreamHandle; wavHeader?: Buffer }
  | { mode: "file"; filePath: string }
  | { mode: "http-proxy"; sourceUrl: string };

export interface SqueezeliteStreamParams {
  format: SlimStrmFormat;
  pcmSampleSize: "0" | "1" | "2" | "3" | "?";
  pcmSampleRate: string;
  pcmChannels: "1" | "2" | "?";
  pcmEndianness: "0" | "1" | "?";
  threshold: number;
}

export interface PreparedSqueezeliteStream {
  token: string;
  urlPath: string;
  serverPort: number;
  mime: string;
  strm: SqueezeliteStreamParams;
  durationMs: number;
  startOffsetMs: number;
  outputPath: Exclude<PlayerOutputPath, null | "processed-pcm">;
  quality?: AudioQuality;
  materializedPath?: string;
  close: () => Promise<void>;
}

interface RegisteredStreamEntry {
  token: string;
  mime: string;
  backing: StreamBacking;
  abortController?: AbortController;
  closed: boolean;
}

const activeStreams = new Map<string, RegisteredStreamEntry>();
let httpServer: http.Server | null = null;
let httpPort = 0;

const ensureHttpServer = (): Promise<number> => {
  if (httpServer && httpPort > 0) return Promise.resolve(httpPort);
  return new Promise((resolve, reject) => {
    const server = http.createServer(handleStreamRequest);
    const onError = (error: Error): void => {
      server.close();
      reject(error);
    };
    server.once("error", onError);
    server.listen(0, "0.0.0.0", () => {
      server.off("error", onError);
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Squeezelite stream listener 未取得 TCP 端口"));
        return;
      }
      httpServer = server;
      httpPort = address.port;
      server.unref();
      resolve(httpPort);
    });
  });
};

const stopHttpServerIfIdle = async (): Promise<void> => {
  if (activeStreams.size > 0 || !httpServer) return;
  const current = httpServer;
  httpServer = null;
  httpPort = 0;
  await new Promise<void>((resolve) => current.close(() => resolve()));
};

const writeBufferWithBackpressure = async (
  response: ServerResponse,
  chunk: Buffer,
): Promise<boolean> => {
  if (response.destroyed || response.writableEnded) return false;
  if (!response.write(chunk)) {
    await once(response, "drain");
  }
  return !response.destroyed && !response.writableEnded;
};

const serveNativeStream = async (
  request: IncomingMessage,
  response: ServerResponse,
  entry: RegisteredStreamEntry,
  handle: MediaStreamHandle,
  wavHeader?: Buffer,
): Promise<void> => {
  let aborted = false;
  const onClose = (): void => {
    aborted = true;
    handle.close();
  };
  request.on("close", onClose);
  response.on("close", onClose);
  try {
    if (wavHeader && !(await writeBufferWithBackpressure(response, wavHeader))) return;
    while (!aborted && !entry.closed) {
      const chunk = await handle.readChunk(STREAM_CHUNK_BYTES);
      if (!chunk || chunk.length === 0 || aborted || entry.closed) break;
      if (!(await writeBufferWithBackpressure(response, chunk))) break;
    }
    if (!response.destroyed && !response.writableEnded) response.end();
  } finally {
    request.off("close", onClose);
    response.off("close", onClose);
    handle.close();
  }
};

const serveFileStream = async (
  request: IncomingMessage,
  response: ServerResponse,
  filePath: string,
): Promise<void> => {
  const stream = fs.createReadStream(filePath);
  try {
    await pipeline(stream, response);
  } catch (error) {
    const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
    if (
      code === "ERR_STREAM_PREMATURE_CLOSE" ||
      request.aborted ||
      request.destroyed ||
      response.destroyed
    ) {
      return;
    }
    throw error;
  }
};

const serveHttpProxy = async (
  request: IncomingMessage,
  response: ServerResponse,
  entry: RegisteredStreamEntry,
  sourceUrl: string,
): Promise<void> => {
  const controller = new AbortController();
  entry.abortController = controller;
  const onAbort = (): void => controller.abort();
  request.on("close", onAbort);
  response.on("close", onAbort);
  try {
    const upstream = await fetch(sourceUrl, { signal: controller.signal });
    if (!upstream.ok || !upstream.body) {
      if (!response.headersSent) {
        response.statusCode = upstream.status || 502;
        response.end();
      }
      return;
    }
    const contentType = upstream.headers.get("content-type");
    if (contentType && !response.headersSent) {
      response.setHeader("Content-Type", contentType);
    }
    const contentLength = upstream.headers.get("content-length");
    if (contentLength && !response.headersSent) {
      response.setHeader("Content-Length", contentLength);
    }
    const readable = Readable.fromWeb(upstream.body as unknown as import("node:stream/web").ReadableStream);
    await pipeline(readable, response);
  } catch (error) {
    const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
    if (
      controller.signal.aborted ||
      code === "ERR_STREAM_PREMATURE_CLOSE" ||
      request.aborted ||
      response.destroyed
    ) {
      return;
    }
    throw error;
  } finally {
    request.off("close", onAbort);
    response.off("close", onAbort);
    if (entry.abortController === controller) entry.abortController = undefined;
  }
};

const handleStreamRequest = (request: IncomingMessage, response: ServerResponse): void => {
  void (async () => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.statusCode = 405;
      response.end();
      return;
    }
    const url = new URL(request.url ?? "/", "http://squeezelite.local");
    const match = /^\/stream\/([^/]+)$/.exec(url.pathname);
    const token = match ? decodeURIComponent(match[1]!) : "";
    const entry = token ? activeStreams.get(token) : undefined;
    if (!entry || entry.closed) {
      response.statusCode = 404;
      response.end();
      return;
    }

    response.setHeader("Content-Type", entry.mime);
    response.setHeader("Connection", "close");
    if (request.method === "HEAD") {
      response.statusCode = 200;
      response.end();
      return;
    }

    try {
      if (entry.backing.mode === "native-stream") {
        response.statusCode = 200;
        await serveNativeStream(
          request,
          response,
          entry,
          entry.backing.handle,
          entry.backing.wavHeader,
        );
      } else if (entry.backing.mode === "file") {
        response.statusCode = 200;
        await serveFileStream(request, response, entry.backing.filePath);
      } else {
        await serveHttpProxy(request, response, entry, entry.backing.sourceUrl);
      }
    } catch (error) {
      playerLog.debug(`[squeezelite] stream error (${token}): ${String(error)}`);
      if (!response.headersSent) {
        response.statusCode = 500;
        response.end(error instanceof Error ? error.message : String(error));
      } else if (!response.destroyed) {
        response.destroy();
      }
    }
  })();
};

export const squeezeliteCueTrackNumber = (item: PlaybackQueueItem): number | null => {
  if (!item.track.cuePath) return null;
  const value = item.track.track;
  return Number.isInteger(value) && (value ?? 0) > 0 ? value! : null;
};

export const isSqueezeliteDsdCueTrack = (item: PlaybackQueueItem): boolean => {
  const codec = item.track.quality?.codec?.toLowerCase() ?? "";
  const source = item.track.cueAudioPath?.toLowerCase() ?? "";
  return codec === "dsd_dsf" || codec === "dsd_dff" || /\.(?:dsf|dff|dsdiff)$/.test(source);
};

export const isSqueezeliteIntegerLosslessCueTrack = (item: PlaybackQueueItem): boolean => {
  const codec = item.track.quality?.codec?.toLowerCase() ?? "";
  return /^(?:flac|ape|alac|wavpack|tta|shorten|pcm_[su])/.test(codec);
};

const isDsdSource = (item: PlaybackQueueItem, resolvedSource: string): boolean => {
  if (item.track.cuePath) return isSqueezeliteDsdCueTrack(item);
  if (/\.iso(?:$|\|Track\d+\|)/i.test(resolvedSource)) return true;
  if (/\.(?:dsf|dff|dsdiff)(?:$|[?#])/i.test(resolvedSource)) return true;
  if (item.track.quality?.bitsPerSample === 1) return true;
  return /(?:^|[^a-z])(?:dsd|dst|dsf|dff)(?:[^a-z]|$)/i.test(item.track.quality?.codec ?? "");
};

export const assertSqueezeliteTrackSupported = (
  client: SqueezeliteClient,
  item: PlaybackQueueItem,
  resolved: ResolvedPlaybackSource,
): void => {
  const track = item.track;
  if (track.quality?.channels && track.quality.channels !== 2) {
    throw new Error("Squeezelite output currently supports stereo only");
  }
  if (track.cuePath && squeezeliteCueTrackNumber(item) === null) {
    throw new Error("Squeezelite CUE track number is unavailable");
  }
  if (
    track.cuePath &&
    !isSqueezeliteDsdCueTrack(item) &&
    !isSqueezeliteIntegerLosslessCueTrack(item)
  ) {
    throw new Error("Squeezelite CUE requires integer lossless PCM or native DSD source");
  }
  const sourceLooksSacd = /\.iso(?:$|\|Track\d+\|)/i.test(resolved.source);
  if (sourceLooksSacd && parseSacdPlaybackSource(resolved.source, track.track) === null) {
    throw new Error("Squeezelite SACD track identity is unavailable");
  }
  const dsd = isDsdSource(item, resolved.source);
  if (dsd) {
    if (!client.codecs.has("dsf")) {
      throw new Error(`Squeezelite 端点未启用 DSD 支持: ${client.name}`);
    }
    const dsdRate = track.quality?.sampleRate || 2_822_400;
    const requiredPcmClock = Math.round(dsdRate / 16);
    if (client.maxSampleRate > 0 && requiredPcmClock > client.maxSampleRate) {
      throw new Error(
        `Squeezelite 端点最高采样率 (${client.maxSampleRate} Hz) 不支持该 DSD 速率 (${dsdRate} Hz)`,
      );
    }
    return;
  }
  const pcmRate = track.quality?.sampleRate ?? 0;
  if (client.maxSampleRate > 0 && pcmRate > client.maxSampleRate) {
    throw new Error(
      `Squeezelite 端点最高采样率 (${client.maxSampleRate} Hz) 不支持 ${pcmRate} Hz`,
    );
  }
};

interface PassthroughDescriptor {
  format: SlimStrmFormat;
  mime: string;
  lossless: boolean;
}

const passthroughDescriptorFor = (
  client: SqueezeliteClient,
  sourcePath: string,
  codecHint?: string,
): PassthroughDescriptor | null => {
  const ext = (() => {
    try {
      if (/^https?:\/\//i.test(sourcePath)) {
        return path.extname(new URL(sourcePath).pathname).toLowerCase();
      }
    } catch {}
    return path.extname(sourcePath).toLowerCase();
  })();
  const codec = codecHint?.trim().toLowerCase() ?? "";

  if (ext === ".flac" || codec === "flac") {
    return client.codecs.has("flc")
      ? { format: "f", mime: "audio/flac", lossless: true }
      : null;
  }
  if (ext === ".wav" || codec.startsWith("pcm_")) {
    return client.codecs.has("pcm") || client.codecs.has("wav")
      ? { format: "p", mime: "audio/wav", lossless: true }
      : null;
  }
  if (ext === ".aif" || ext === ".aiff") {
    return client.codecs.has("aif") || client.codecs.has("pcm")
      ? { format: "p", mime: "audio/aiff", lossless: true }
      : null;
  }
  if (ext === ".mp3" || codec === "mp3") {
    return client.codecs.has("mp3")
      ? { format: "m", mime: "audio/mpeg", lossless: false }
      : null;
  }
  if (ext === ".aac" || codec === "aac") {
    return client.codecs.has("aac")
      ? { format: "a", mime: "audio/aac", lossless: false }
      : null;
  }
  if (ext === ".m4a" || ext === ".mp4") {
    if (codec === "alac" && (client.codecs.has("alc") || client.codecs.has("alac"))) {
      return { format: "l", mime: "audio/mp4", lossless: true };
    }
    if (codec === "aac" && client.codecs.has("aac")) {
      return { format: "a", mime: "audio/mp4", lossless: false };
    }
    return null;
  }
  if (ext === ".ogg" || codec === "vorbis") {
    return client.codecs.has("ogg")
      ? { format: "o", mime: "audio/ogg", lossless: false }
      : null;
  }
  if (ext === ".opus" || codec === "opus") {
    return client.codecs.has("ops")
      ? { format: "u", mime: "audio/ogg", lossless: false }
      : null;
  }
  if (ext === ".dsf" || codec === "dsd_dsf") {
    return client.codecs.has("dsf")
      ? { format: "d", mime: "audio/x-dsf", lossless: true }
      : null;
  }
  return null;
};

const pcmStreamParams = (
  sampleRate: number,
  channels: number,
  storageBits: number,
): { strm: SqueezeliteStreamParams; wavHeader?: Buffer; mime: string } => {
  const rateCode = slimSampleRateCode(sampleRate);
  if (rateCode) {
    return {
      mime: "application/octet-stream",
      strm: {
        format: "p",
        pcmSampleSize: slimPcmSampleSizeCode(storageBits),
        pcmSampleRate: rateCode,
        pcmChannels: channels === 1 ? "1" : "2",
        pcmEndianness: "1",
        threshold: 255,
      },
    };
  }
  return {
    mime: "audio/wav",
    wavHeader: buildStreamingWavHeader(sampleRate, channels, storageBits),
    strm: {
      format: "p",
      pcmSampleSize: "?",
      pcmSampleRate: "?",
      pcmChannels: "?",
      pcmEndianness: "?",
      threshold: 255,
    },
  };
};

const dsfStreamParams = (): SqueezeliteStreamParams => ({
  format: "d",
  pcmSampleSize: "0",
  pcmSampleRate: "?",
  pcmChannels: "?",
  pcmEndianness: "?",
  threshold: 255,
});

const selfDescribingStreamParams = (format: SlimStrmFormat): SqueezeliteStreamParams => ({
  format,
  pcmSampleSize: format === "d" ? "0" : "?",
  pcmSampleRate: "?",
  pcmChannels: "?",
  pcmEndianness: "?",
  threshold: 255,
});

const registerStream = async (
  mime: string,
  backing: StreamBacking,
): Promise<{ token: string; serverPort: number; close: () => Promise<void> }> => {
  const token = crypto.randomUUID();
  const entry: RegisteredStreamEntry = {
    token,
    mime,
    backing,
    closed: false,
  };
  activeStreams.set(token, entry);
  let serverPort: number;
  try {
    serverPort = await ensureHttpServer();
  } catch (error) {
    activeStreams.delete(token);
    if (backing.mode === "native-stream") backing.handle.close();
    throw error;
  }
  const close = async (): Promise<void> => {
    if (entry.closed) return;
    entry.closed = true;
    activeStreams.delete(token);
    entry.abortController?.abort();
    if (backing.mode === "native-stream") {
      backing.handle.close();
    }
    await stopHttpServerIfIdle();
  };
  return { token, serverPort, close };
};

const localPathFromSource = (source: string): string =>
  source.startsWith("file:") ? fileURLToPath(source) : source;

const buildNativeStreamQuality = (
  handle: MediaStreamHandle,
  fallback: AudioQuality | undefined,
): AudioQuality => {
  const meta = handle.meta;
  return {
    sampleRate: meta.sampleRate,
    channels: meta.channels,
    bitsPerSample: meta.kind === "dsf" ? 1 : meta.validBits,
    bitRate: fallback?.bitRate ?? 0,
    codec:
      meta.kind === "dsf"
        ? fallback?.codec || "dsd_dsf"
        : fallback?.codec || `pcm_s${meta.validBits}le`,
  };
};

export const prepareSqueezeliteStream = async (
  client: SqueezeliteClient,
  item: PlaybackQueueItem,
  resolved: ResolvedPlaybackSource,
  seekMs = 0,
): Promise<PreparedSqueezeliteStream> => {
  assertSqueezeliteTrackSupported(client, item, resolved);
  const track = item.track;
  const clampedSeekMs = Math.max(0, Math.round(seekMs));
  const sacd = parseSacdPlaybackSource(resolved.source, track.track);

  if (/\.iso(?:$|\|Track\d+\|)/i.test(resolved.source)) {
    if (!sacd) throw new Error("Squeezelite SACD track identity is unavailable");
    const handle = await getEngine().openSacdDsfStream(sacd.isoPath, sacd.trackNum, clampedSeekMs);
    try {
      const reg = await registerStream("audio/x-dsf", { mode: "native-stream", handle });
      return {
        token: reg.token,
        urlPath: `/stream/${encodeURIComponent(reg.token)}`,
        serverPort: reg.serverPort,
        mime: "audio/x-dsf",
        strm: dsfStreamParams(),
        durationMs: track.duration || handle.meta.durationMs,
        startOffsetMs: handle.meta.startOffsetMs,
        outputPath: "native-dsd",
        quality: buildNativeStreamQuality(handle, track.quality),
        close: reg.close,
      };
    } catch (error) {
      handle.close();
      throw error;
    }
  }

  if (track.cuePath) {
    const cueNum = squeezeliteCueTrackNumber(item);
    if (cueNum == null) throw new Error("Squeezelite CUE track number is unavailable");
    if (isSqueezeliteDsdCueTrack(item)) {
      const handle = await getEngine().openCueDsdDsfStream(track.cuePath, cueNum, clampedSeekMs);
      try {
        const reg = await registerStream("audio/x-dsf", { mode: "native-stream", handle });
        return {
          token: reg.token,
          urlPath: `/stream/${encodeURIComponent(reg.token)}`,
          serverPort: reg.serverPort,
          mime: "audio/x-dsf",
          strm: dsfStreamParams(),
          durationMs: track.duration || handle.meta.durationMs,
          startOffsetMs: handle.meta.startOffsetMs,
          outputPath: "native-dsd",
          quality: buildNativeStreamQuality(handle, track.quality),
          close: reg.close,
        };
      } catch (error) {
        handle.close();
        throw error;
      }
    }
    const handle = await getEngine().openCuePcmStream(track.cuePath, cueNum, clampedSeekMs, false);
    try {
      if (client.maxSampleRate > 0 && handle.meta.sampleRate > client.maxSampleRate) {
        throw new Error(
          `Squeezelite 端点最高采样率 (${client.maxSampleRate} Hz) 不支持 ${handle.meta.sampleRate} Hz`,
        );
      }
      const pcm = pcmStreamParams(
        handle.meta.sampleRate,
        handle.meta.channels,
        handle.meta.storageBits,
      );
      const reg = await registerStream(pcm.mime, {
        mode: "native-stream",
        handle,
        wavHeader: pcm.wavHeader,
      });
      return {
        token: reg.token,
        urlPath: `/stream/${encodeURIComponent(reg.token)}`,
        serverPort: reg.serverPort,
        mime: pcm.mime,
        strm: pcm.strm,
        durationMs: track.duration || handle.meta.durationMs,
        startOffsetMs: handle.meta.startOffsetMs,
        outputPath: "exact-pcm",
        quality: buildNativeStreamQuality(handle, track.quality),
        close: reg.close,
      };
    } catch (error) {
      handle.close();
      throw error;
    }
  }

  if (/^https?:\/\//i.test(resolved.source)) {
    const codecHint = resolved.format || track.quality?.codec;
    const passthrough =
      clampedSeekMs === 0 ? passthroughDescriptorFor(client, resolved.source, codecHint) : null;
    if (passthrough) {
      const reg = await registerStream(passthrough.mime, {
        mode: "http-proxy",
        sourceUrl: resolved.source,
      });
      return {
        token: reg.token,
        urlPath: `/stream/${encodeURIComponent(reg.token)}`,
        serverPort: reg.serverPort,
        mime: passthrough.mime,
        strm: selfDescribingStreamParams(passthrough.format),
        durationMs: track.duration || 0,
        startOffsetMs: 0,
        outputPath:
          passthrough.format === "d"
            ? "native-dsd"
            : passthrough.lossless
              ? "exact-pcm"
              : "decoded-pcm",
        quality: track.quality,
        close: reg.close,
      };
    }
    const materializedPath = await materializeDirectInput(resolved.source);
    const handle = await getEngine().openPcmStream(materializedPath, clampedSeekMs, true);
    try {
      if (client.maxSampleRate > 0 && handle.meta.sampleRate > client.maxSampleRate) {
        throw new Error(
          `Squeezelite 端点最高采样率 (${client.maxSampleRate} Hz) 不支持 ${handle.meta.sampleRate} Hz`,
        );
      }
      const pcm = pcmStreamParams(
        handle.meta.sampleRate,
        handle.meta.channels,
        handle.meta.storageBits,
      );
      const reg = await registerStream(pcm.mime, {
        mode: "native-stream",
        handle,
        wavHeader: pcm.wavHeader,
      });
      return {
        token: reg.token,
        urlPath: `/stream/${encodeURIComponent(reg.token)}`,
        serverPort: reg.serverPort,
        mime: pcm.mime,
        strm: pcm.strm,
        durationMs: track.duration || handle.meta.durationMs,
        startOffsetMs: handle.meta.startOffsetMs,
        outputPath: handle.meta.lossless ? "exact-pcm" : "decoded-pcm",
        quality: buildNativeStreamQuality(handle, track.quality),
        materializedPath,
        close: reg.close,
      };
    } catch (error) {
      handle.close();
      throw error;
    }
  }

  const filePath = localPathFromSource(resolved.source);
  if (isDsdSource(item, filePath)) {
    const isDsfFile = /\.dsf$/i.test(filePath);
    if (clampedSeekMs === 0 && isDsfFile && client.codecs.has("dsf")) {
      const reg = await registerStream("audio/x-dsf", { mode: "file", filePath });
      return {
        token: reg.token,
        urlPath: `/stream/${encodeURIComponent(reg.token)}`,
        serverPort: reg.serverPort,
        mime: "audio/x-dsf",
        strm: dsfStreamParams(),
        durationMs: track.duration || 0,
        startOffsetMs: 0,
        outputPath: "native-dsd",
        quality: track.quality,
        close: reg.close,
      };
    }
    const handle = await getEngine().openDsdDsfStream(filePath, clampedSeekMs);
    try {
      const reg = await registerStream("audio/x-dsf", { mode: "native-stream", handle });
      return {
        token: reg.token,
        urlPath: `/stream/${encodeURIComponent(reg.token)}`,
        serverPort: reg.serverPort,
        mime: "audio/x-dsf",
        strm: dsfStreamParams(),
        durationMs: track.duration || handle.meta.durationMs,
        startOffsetMs: handle.meta.startOffsetMs,
        outputPath: "native-dsd",
        quality: buildNativeStreamQuality(handle, track.quality),
        close: reg.close,
      };
    } catch (error) {
      handle.close();
      throw error;
    }
  }

  const passthrough =
    clampedSeekMs === 0
      ? passthroughDescriptorFor(client, filePath, track.quality?.codec)
      : null;
  if (passthrough) {
    let quality = track.quality;
    if (!quality) {
      try {
        const probed = await getEngine().probeMediaQuality(filePath);
        if (probed.codec && probed.sampleRate > 0 && probed.channels > 0) {
          quality = {
            codec: probed.codec,
            sampleRate: probed.sampleRate,
            channels: probed.channels,
            bitsPerSample: probed.bitsPerSample,
            bitRate: probed.bitRate,
          };
        }
      } catch {}
    }
    if (client.maxSampleRate > 0 && (quality?.sampleRate ?? 0) > client.maxSampleRate) {
      throw new Error(
        `Squeezelite 端点最高采样率 (${client.maxSampleRate} Hz) 不支持 ${quality?.sampleRate} Hz`,
      );
    }
    const reg = await registerStream(passthrough.mime, { mode: "file", filePath });
    return {
      token: reg.token,
      urlPath: `/stream/${encodeURIComponent(reg.token)}`,
      serverPort: reg.serverPort,
      mime: passthrough.mime,
      strm: selfDescribingStreamParams(passthrough.format),
      durationMs: track.duration || 0,
      startOffsetMs: 0,
      outputPath: passthrough.lossless ? "exact-pcm" : "decoded-pcm",
      quality,
      close: reg.close,
    };
  }

  const handle = await getEngine().openPcmStream(filePath, clampedSeekMs, true);
  try {
    if (client.maxSampleRate > 0 && handle.meta.sampleRate > client.maxSampleRate) {
      throw new Error(
        `Squeezelite 端点最高采样率 (${client.maxSampleRate} Hz) 不支持 ${handle.meta.sampleRate} Hz`,
      );
    }
    const pcm = pcmStreamParams(
      handle.meta.sampleRate,
      handle.meta.channels,
      handle.meta.storageBits,
    );
    const reg = await registerStream(pcm.mime, {
      mode: "native-stream",
      handle,
      wavHeader: pcm.wavHeader,
    });
    return {
      token: reg.token,
      urlPath: `/stream/${encodeURIComponent(reg.token)}`,
      serverPort: reg.serverPort,
      mime: pcm.mime,
      strm: pcm.strm,
      durationMs: track.duration || handle.meta.durationMs,
      startOffsetMs: handle.meta.startOffsetMs,
      outputPath: handle.meta.lossless ? "exact-pcm" : "decoded-pcm",
      quality: buildNativeStreamQuality(handle, track.quality),
      close: reg.close,
    };
  } catch (error) {
    handle.close();
    throw error;
  }
};

export const shutdownSqueezeliteStreams = async (): Promise<void> => {
  const entries = [...activeStreams.values()];
  activeStreams.clear();
  for (const entry of entries) {
    entry.closed = true;
    entry.abortController?.abort();
    if (entry.backing.mode === "native-stream") {
      entry.backing.handle.close();
    }
  }
  await stopHttpServerIfIdle();
};
