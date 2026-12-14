import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { PlaybackQueueItem } from "@shared/types/player";
import {
  getSqueezeliteOutputStatus,
  loadSqueezeliteTrack,
  pauseSqueezeliteOutput,
  playSqueezeliteOutput,
  prepareSqueezeliteOutput,
  prepareSqueezelitePlaybackMedia,
  releaseSqueezeliteOutput,
  selectSqueezeliteOutput,
  setSqueezeliteOutputObserver,
  stageSqueezeliteNext,
  stopSqueezeliteOutput,
  type SqueezeliteOutputObservation,
} from "./output";
import {
  getSqueezeliteClient,
  getSqueezeliteServerSnapshot,
  shutdownSqueezeliteServer,
  syncSqueezeliteServerConfig,
} from "./server";
import { assertSqueezeliteTrackSupported, passthroughDescriptorFor } from "./stream";

const buildHeloFrame = (mac: readonly number[], caps: string): Buffer => {
  const header = Buffer.alloc(36);
  header.writeUInt8(12, 0);
  header.writeUInt8(1, 1);
  Buffer.from(mac).copy(header, 2);
  const payload = Buffer.concat([header, Buffer.from(caps, "utf8")]);
  const frameHeader = Buffer.allocUnsafe(8);
  frameHeader.write("HELO", 0, 4, "ascii");
  frameHeader.writeUInt32BE(payload.length, 4);
  return Buffer.concat([frameHeader, payload]);
};

const buildStatFrame = (eventCode: string, elapsedMs: number, errorCode = 0): Buffer => {
  const payload = Buffer.alloc(53);
  payload.write(eventCode, 0, 4, "ascii");
  payload.writeUInt32BE(Math.floor(elapsedMs / 1000), 37);
  payload.writeUInt32BE(elapsedMs, 43);
  payload.writeUInt16BE(errorCode, 51);
  const frameHeader = Buffer.allocUnsafe(8);
  frameHeader.write("STAT", 0, 4, "ascii");
  frameHeader.writeUInt32BE(payload.length, 4);
  return Buffer.concat([frameHeader, payload]);
};

const consumeServerFrames = (
  buf: Buffer,
): { frames: Array<{ opcode: string; payload: Buffer }>; rest: Buffer } => {
  const frames: Array<{ opcode: string; payload: Buffer }> = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const len = buf.readUInt16BE(offset);
    if (offset + 2 + len > buf.length) break;
    const opcode = buf.subarray(offset + 2, offset + 6).toString("ascii");
    const payload = Buffer.from(buf.subarray(offset + 6, offset + 2 + len));
    frames.push({ opcode, payload });
    offset += 2 + len;
  }
  return { frames, rest: Buffer.from(buf.subarray(offset)) };
};

const makeTinyWav = (filePath: string, sampleRate = 44100): Buffer => {
  const data = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);
  const buf = Buffer.alloc(44 + data.length);
  buf.write("RIFF", 0, 4, "ascii");
  buf.writeUInt32LE(36 + data.length, 4);
  buf.write("WAVEfmt ", 8, 8, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, 4, "ascii");
  buf.writeUInt32LE(data.length, 40);
  data.copy(buf, 44);
  fs.writeFileSync(filePath, buf);
  return buf;
};

const waitFor = async (predicate: () => boolean, timeoutMs = 2000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

test("assertSqueezeliteTrackSupported enforces stereo, DSD caps, DSD clock rate, and CUE constraints", async (t) => {
  t.after(async () => {
    await shutdownSqueezeliteServer();
  });
  await syncSqueezeliteServerConfig(true, 0, { allowEphemeralPort: true });
  const port = getSqueezeliteServerSnapshot().actualPort;

  const sockNoDsd = net.createConnection({ host: "127.0.0.1", port });
  const sockDsd = net.createConnection({ host: "127.0.0.1", port });
  t.after(() => {
    sockNoDsd.destroy();
    sockDsd.destroy();
  });
  await Promise.all([
    new Promise<void>((r) => sockNoDsd.once("connect", () => r())),
    new Promise<void>((r) => sockDsd.once("connect", () => r())),
  ]);
  sockNoDsd.write(
    buildHeloFrame([0x10, 0x00, 0x00, 0x00, 0x00, 0x01], "MaxSampleRate=96000,flc,pcm"),
  );
  sockDsd.write(
    buildHeloFrame([0x10, 0x00, 0x00, 0x00, 0x00, 0x02], "MaxSampleRate=384000,flc,pcm,dsf,dff"),
  );

  await waitFor(
    () =>
      getSqueezeliteClient("squeezelite:10:00:00:00:00:01") !== null &&
      getSqueezeliteClient("squeezelite:10:00:00:00:00:02") !== null,
  );

  const clientNoDsd = getSqueezeliteClient("squeezelite:10:00:00:00:00:01")!;
  const clientDsd = getSqueezeliteClient("squeezelite:10:00:00:00:00:02")!;

  const dsdItem: PlaybackQueueItem = {
    track: {
      id: "sacd-1",
      source: "local",
      title: "SACD Track 1",
      artists: [],
      track: 1,
      duration: 180_000,
      path: "/music/disc.iso|Track01|180.000|0|0",
      quality: { codec: "sacd_dst", sampleRate: 2_822_400, bitsPerSample: 1, channels: 2, bitRate: 0 },
    },
  };
  assert.throws(
    () =>
      assertSqueezeliteTrackSupported(clientNoDsd, dsdItem, {
        source: "/music/disc.iso|Track01|180.000|0|0",
        provider: "local",
      }),
    /未启用 DSD/,
  );
  assert.doesNotThrow(() =>
    assertSqueezeliteTrackSupported(clientDsd, dsdItem, {
      source: "/music/disc.iso|Track01|180.000|0|0",
      provider: "local",
    }),
  );

  const dsd256Item: PlaybackQueueItem = {
    track: {
      ...dsdItem.track,
      id: "dsd256",
      path: "/music/hi.dsf",
      quality: { codec: "dsd_dsf", sampleRate: 11_289_600, bitsPerSample: 1, channels: 2, bitRate: 0 },
    },
  };
  assert.throws(
    () =>
      assertSqueezeliteTrackSupported(clientDsd, dsd256Item, {
        source: "/music/hi.dsf",
        provider: "local",
      }),
    /最高采样率/,
  );

  const surroundItem: PlaybackQueueItem = {
    track: {
      id: "mch",
      source: "local",
      title: "Surround",
      artists: [],
      duration: 1000,
      path: "/music/mch.flac",
      quality: { codec: "flac", sampleRate: 48000, bitsPerSample: 24, channels: 6, bitRate: 0 },
    },
  };
  assert.throws(
    () =>
      assertSqueezeliteTrackSupported(clientDsd, surroundItem, {
        source: "/music/mch.flac",
        provider: "local",
      }),
    /stereo only/,
  );
});

test("Squeezelite output drives load, stream fetch, pause/resume, gapless STMd->STMs, STMu, and STMn", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "splayer-sqz-test-"));
  const wav1Path = path.join(dir, "one.wav");
  const wav2Path = path.join(dir, "two.wav");
  const wav1Bytes = makeTinyWav(wav1Path, 44100);
  const wav2Bytes = makeTinyWav(wav2Path, 48000);

  const observations: SqueezeliteOutputObservation[] = [];
  setSqueezeliteOutputObserver((obs) => observations.push(obs));

  let socket: net.Socket | null = null;
  t.after(async () => {
    setSqueezeliteOutputObserver(null);
    socket?.destroy();
    await stopSqueezeliteOutput().catch(() => {});
    await releaseSqueezeliteOutput().catch(() => {});
    await shutdownSqueezeliteServer();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await syncSqueezeliteServerConfig(true, 0, { allowEphemeralPort: true });
  const port = getSqueezeliteServerSnapshot().actualPort;
  socket = net.createConnection({ host: "127.0.0.1", port });
  const frames: Array<{ opcode: string; payload: Buffer }> = [];
  let rx: Buffer = Buffer.alloc(0);
  socket.on("data", (chunk: Buffer) => {
    rx = Buffer.concat([rx, chunk]);
    const parsed = consumeServerFrames(rx);
    rx = parsed.rest;
    frames.push(...parsed.frames);
  });
  await new Promise<void>((r) => socket!.once("connect", () => r()));
  socket.write(
    buildHeloFrame([0xaa, 0x00, 0x00, 0x00, 0x00, 0x01], "ModelName=SqueezeLite,MaxSampleRate=384000,pcm,flc,dsf"),
  );
  const deviceId = "squeezelite:aa:00:00:00:00:01";
  await waitFor(() => getSqueezeliteClient(deviceId) !== null);

  selectSqueezeliteOutput(deviceId);
  await prepareSqueezeliteOutput(deviceId);

  const item1: PlaybackQueueItem = {
    track: {
      id: "t1",
      source: "local",
      title: "Track One",
      artists: [],
      duration: 10_000,
      path: wav1Path,
      quality: { codec: "pcm_s16le", sampleRate: 44100, bitsPerSample: 16, channels: 2, bitRate: 0 },
    },
  };
  const item2: PlaybackQueueItem = {
    track: {
      id: "t2",
      source: "local",
      title: "Track Two",
      artists: [],
      duration: 12_000,
      path: wav2Path,
      quality: { codec: "pcm_s16le", sampleRate: 48000, bitsPerSample: 16, channels: 2, bitRate: 0 },
    },
  };

  await loadSqueezeliteTrack({
    item: item1,
    resolved: { source: wav1Path, provider: "local" },
    autoPlay: true,
  });

  const strmStarts = () =>
    frames.filter((f) => f.opcode === "strm" && f.payload.subarray(0, 1).toString("ascii") === "s");
  await waitFor(() => strmStarts().length === 1);
  const firstStrm = strmStarts()[0]!.payload;
  const firstHttpPort = firstStrm.readUInt16BE(18);
  const firstReqLine = firstStrm.subarray(24).toString("ascii").split("\r\n")[0]!;
  const firstReqPath = firstReqLine.split(" ")[1]!;
  const firstFetched = Buffer.from(
    await (await fetch(`http://127.0.0.1:${firstHttpPort}${firstReqPath}`)).arrayBuffer(),
  );
  assert.deepEqual(firstFetched, wav1Bytes);

  socket.write(buildStatFrame("STMs", 0));
  socket.write(buildStatFrame("STMt", 3400));
  await waitFor(() => getSqueezeliteOutputStatus().position === 3400);

  await pauseSqueezeliteOutput();
  socket.write(buildStatFrame("STMp", 3450));
  await waitFor(() => getSqueezeliteOutputStatus().state === "paused");

  await playSqueezeliteOutput();
  socket.write(buildStatFrame("STMr", 3500));
  await waitFor(() => getSqueezeliteOutputStatus().state === "playing");

  const nextStream = await prepareSqueezelitePlaybackMedia(item2, {
    source: wav2Path,
    provider: "local",
  });
  await stageSqueezeliteNext(7, item2, { source: wav2Path, provider: "local" }, nextStream, () => true);

  socket.write(buildStatFrame("STMd", 9500));
  await waitFor(() => strmStarts().length === 2);
  const secondStrm = strmStarts()[1]!.payload;
  const secondHttpPort = secondStrm.readUInt16BE(18);
  const secondReqPath = secondStrm.subarray(24).toString("ascii").split("\r\n")[0]!.split(" ")[1]!;
  const secondFetched = Buffer.from(
    await (await fetch(`http://127.0.0.1:${secondHttpPort}${secondReqPath}`)).arrayBuffer(),
  );
  assert.deepEqual(secondFetched, wav2Bytes);

  socket.write(buildStatFrame("STMs", 10));
  await waitFor(() => observations.some((o) => o.boundary === 7));
  assert.equal(getSqueezeliteOutputStatus().duration, 12_000);
  assert.equal(getSqueezeliteOutputStatus().state, "playing");

  socket.write(buildStatFrame("STMu", 12_000));
  await waitFor(() => getSqueezeliteOutputStatus().isFinished === true);
  assert.equal(getSqueezeliteOutputStatus().state, "stopped");

  await loadSqueezeliteTrack({
    item: item1,
    resolved: { source: wav1Path, provider: "local" },
    autoPlay: true,
  });
  await waitFor(() => strmStarts().length === 3);
  socket.write(buildStatFrame("STMn", 0, 1));
  await waitFor(() => getSqueezeliteOutputStatus().state === "stopped");
  assert.equal(getSqueezeliteOutputStatus().isFinished, false);
});

test("passthroughDescriptorFor disables M4A/MP4/ALAC container passthrough while preserving native passthrough formats", () => {
  const client = {
    id: "squeezelite:bb:00:00:00:00:01",
    mac: "bb:00:00:00:00:01",
    name: "Test Endpoint",
    modelName: "Squeezelite",
    maxSampleRate: 384000,
    codecs: new Set(["alc", "alac", "aac", "flc", "pcm", "wav", "dsf"]),
    socket: {} as net.Socket,
    connectedAt: 0,
    lastSeenAt: 0,
    sendFrame: () => {},
    close: () => {},
  };

  assert.equal(passthroughDescriptorFor(client, "/music/track.m4a", "alac"), null);
  assert.equal(passthroughDescriptorFor(client, "/music/track.mp4", "alac"), null);
  assert.equal(passthroughDescriptorFor(client, "/music/track.m4a", "aac"), null);
  assert.equal(passthroughDescriptorFor(client, "http://example.test/song", "alac"), null);

  assert.equal(passthroughDescriptorFor(client, "/music/track.flac", "flac")?.format, "f");
  assert.equal(passthroughDescriptorFor(client, "/music/track.wav", "pcm_s24le")?.format, "p");
  assert.equal(passthroughDescriptorFor(client, "/music/track.aac", "aac")?.format, "a");
  assert.equal(passthroughDescriptorFor(client, "/music/track.dsf", "dsd_dsf")?.format, "d");
});
