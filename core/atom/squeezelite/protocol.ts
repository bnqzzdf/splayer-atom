export interface SlimClientFrame {
  opcode: string;
  payload: Buffer;
}

export interface ParsedHelo {
  deviceId: number;
  revision: number;
  mac: string;
  id: string;
  modelName: string;
  firmware?: string;
  maxSampleRate: number;
  codecs: Set<string>;
  defaultName: string;
}

export interface ParsedStat {
  eventCode: string;
  streamBufferSize: number;
  streamBufferFullness: number;
  bytesReceived: bigint;
  jiffies: number;
  outputBufferSize: number;
  outputBufferFullness: number;
  elapsedSeconds: number;
  elapsedMilliseconds: number;
  serverTimestamp: number;
  errorCode: number;
}

export type SlimStrmCommand = "s" | "p" | "u" | "q" | "t" | "f";
export type SlimStrmAutostart = "0" | "1" | "2" | "3";
export type SlimStrmFormat = "p" | "f" | "m" | "a" | "o" | "u" | "l" | "d" | "?";

export interface SlimStrmOptions {
  command: SlimStrmCommand;
  autostart?: SlimStrmAutostart;
  format?: SlimStrmFormat;
  pcmSampleSize?: "0" | "1" | "2" | "3" | "?";
  pcmSampleRate?: string;
  pcmChannels?: "1" | "2" | "?";
  pcmEndianness?: "0" | "1" | "?";
  threshold?: number;
  spdifEnable?: number;
  transPeriod?: number;
  transType?: string;
  flags?: number;
  outputThreshold?: number;
  replayGain?: number;
  serverPort?: number;
  serverIp?: number;
  requestPath?: string;
}

const SLIM_SAMPLE_RATE_CODES = new Map<number, string>([
  [8000, "5"],
  [11025, "0"],
  [12000, "6"],
  [16000, "7"],
  [22050, "1"],
  [24000, "8"],
  [32000, "2"],
  [44100, "3"],
  [48000, "4"],
  [88200, ":"],
  [96000, "9"],
  [176400, ";"],
  [192000, "<"],
  [352800, "="],
  [384000, ">"],
]);

export const slimSampleRateCode = (sampleRate: number): string | null =>
  SLIM_SAMPLE_RATE_CODES.get(sampleRate) ?? null;

export const slimPcmSampleSizeCode = (storageBits: number): "0" | "1" | "2" | "3" | "?" => {
  switch (storageBits) {
    case 8:
      return "0";
    case 16:
      return "1";
    case 24:
      return "2";
    case 32:
      return "3";
    default:
      return "?";
  }
};

export const parseClientFrames = (
  buffer: Buffer,
): { frames: SlimClientFrame[]; rest: Buffer } => {
  const frames: SlimClientFrame[] = [];
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset + 4);
    if (offset + 8 + length > buffer.length) break;
    const opcode = buffer.subarray(offset, offset + 4).toString("ascii");
    const payload = Buffer.from(buffer.subarray(offset + 8, offset + 8 + length));
    frames.push({ opcode, payload });
    offset += 8 + length;
  }
  return {
    frames,
    rest: offset === 0 ? buffer : Buffer.from(buffer.subarray(offset)),
  };
};

export const encodeServerFrame = (opcode: string, payload: Buffer): Buffer => {
  const op = Buffer.from(opcode.slice(0, 4).padEnd(4, " "), "ascii");
  const out = Buffer.allocUnsafe(6 + payload.length);
  out.writeUInt16BE(4 + payload.length, 0);
  op.copy(out, 2);
  payload.copy(out, 6);
  return out;
};

export const formatMacAddress = (macBytes: Buffer): string =>
  Array.from(macBytes.subarray(0, 6))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join(":");

export const parseHeloPayload = (payload: Buffer): ParsedHelo | null => {
  if (payload.length < 8) return null;
  const deviceId = payload.readUInt8(0);
  const revision = payload.readUInt8(1);
  const mac = formatMacAddress(payload.subarray(2, 8));
  const id = `squeezelite:${mac}`;
  const rawCaps =
    payload.length > 36
      ? payload
          .subarray(36)
          .toString("utf8")
          .replace(/\0+$/, "")
          .trim()
      : "";
  const kv = new Map<string, string>();
  const codecs = new Set<string>();
  if (rawCaps) {
    for (const token of rawCaps.split(",")) {
      const part = token.trim();
      if (!part) continue;
      const eq = part.indexOf("=");
      if (eq > 0) {
        kv.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
      } else {
        codecs.add(part.toLowerCase());
      }
    }
  }
  const modelName = kv.get("ModelName") || kv.get("Model") || "Squeezelite";
  const firmware = kv.get("Firmware") || undefined;
  const parsedRate = Number(kv.get("MaxSampleRate") || 0);
  const maxSampleRate = Number.isFinite(parsedRate) && parsedRate > 0 ? parsedRate : 0;
  const defaultName = kv.get("Name") || `${modelName} (${mac.slice(-5)})`;
  return {
    deviceId,
    revision,
    mac,
    id,
    modelName,
    firmware,
    maxSampleRate,
    codecs,
    defaultName,
  };
};

export const parseStatPayload = (payload: Buffer): ParsedStat | null => {
  if (payload.length < 51) return null;
  const eventCode = payload.subarray(0, 4).toString("ascii");
  return {
    eventCode,
    streamBufferSize: payload.readUInt32BE(7),
    streamBufferFullness: payload.readUInt32BE(11),
    bytesReceived: payload.readBigUInt64BE(15),
    jiffies: payload.readUInt32BE(25),
    outputBufferSize: payload.readUInt32BE(29),
    outputBufferFullness: payload.readUInt32BE(33),
    elapsedSeconds: payload.readUInt32BE(37),
    elapsedMilliseconds: payload.readUInt32BE(43),
    serverTimestamp: payload.readUInt32BE(47),
    errorCode: payload.length >= 53 ? payload.readUInt16BE(51) : 0,
  };
};

export const parseSetdPayload = (payload: Buffer): { id: number; value: Buffer } | null => {
  if (payload.length < 1) return null;
  return {
    id: payload.readUInt8(0),
    value: Buffer.from(payload.subarray(1)),
  };
};

export const encodeStrmFrame = (options: SlimStrmOptions): Buffer => {
  const req = options.requestPath
    ? Buffer.from(`GET ${options.requestPath} HTTP/1.0\r\n\r\n`, "ascii")
    : Buffer.alloc(0);
  const payload = Buffer.alloc(24 + req.length);
  payload.write(options.command, 0, 1, "ascii");
  payload.write(options.autostart ?? "0", 1, 1, "ascii");
  payload.write(options.format ?? "?", 2, 1, "ascii");
  payload.write(options.pcmSampleSize ?? "?", 3, 1, "ascii");
  payload.write(options.pcmSampleRate ?? "?", 4, 1, "ascii");
  payload.write(options.pcmChannels ?? "?", 5, 1, "ascii");
  payload.write(options.pcmEndianness ?? "?", 6, 1, "ascii");
  payload.writeUInt8(Math.max(0, Math.min(255, options.threshold ?? 0)), 7);
  payload.writeUInt8(options.spdifEnable ?? 0, 8);
  payload.writeUInt8(options.transPeriod ?? 0, 9);
  payload.write(options.transType ?? "0", 10, 1, "ascii");
  payload.writeUInt8(options.flags ?? 0, 11);
  payload.writeUInt8(options.outputThreshold ?? 0, 12);
  payload.writeUInt8(0, 13);
  payload.writeUInt32BE((options.replayGain ?? 0) >>> 0, 14);
  payload.writeUInt16BE(options.serverPort ?? 0, 18);
  payload.writeUInt32BE((options.serverIp ?? 0) >>> 0, 20);
  if (req.length > 0) req.copy(payload, 24);
  return encodeServerFrame("strm", payload);
};

export const encodeUnityAudgFrame = (): Buffer => {
  const payload = Buffer.alloc(18);
  payload.writeUInt32BE(128, 0);
  payload.writeUInt32BE(128, 4);
  payload.writeUInt8(0, 8);
  payload.writeUInt8(255, 9);
  payload.writeUInt32BE(0x0001_0000, 10);
  payload.writeUInt32BE(0x0001_0000, 14);
  return encodeServerFrame("audg", payload);
};

export const encodeSetdNameQueryFrame = (): Buffer =>
  encodeServerFrame("setd", Buffer.from([0x00]));

export const encodeVersFrame = (version = "8.5.0"): Buffer =>
  encodeServerFrame("vers", Buffer.from(version, "ascii"));

export const buildDiscoveryResponse = (
  packet: Buffer,
  serverName = "SPlayer Atom",
): Buffer | null => {
  if (packet.length === 0) return null;
  if (packet[0] === 0x65) {
    const nameBytes = Buffer.from(serverName, "utf8").subarray(0, 250);
    const out = Buffer.allocUnsafe(6 + nameBytes.length);
    out.writeUInt8(0x45, 0);
    out.write("NAME", 1, 4, "ascii");
    out.writeUInt8(nameBytes.length, 5);
    nameBytes.copy(out, 6);
    return out;
  }
  if (packet[0] === 0x64) {
    const out = Buffer.alloc(18);
    out.writeUInt8(0x44, 0);
    return out;
  }
  return null;
};

export const buildStreamingWavHeader = (
  sampleRate: number,
  channels: number,
  storageBits: number,
): Buffer => {
  const blockAlign = channels * (storageBits / 8);
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.allocUnsafe(44);
  header.write("RIFF", 0, 4, "ascii");
  header.writeUInt32LE(0xffff_ffff, 4);
  header.write("WAVEfmt ", 8, 8, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(storageBits, 34);
  header.write("data", 36, 4, "ascii");
  header.writeUInt32LE(0xffff_ffff, 40);
  return header;
};
