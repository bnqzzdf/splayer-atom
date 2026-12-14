import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDiscoveryResponse,
  buildStreamingWavHeader,
  encodeServerFrame,
  encodeSetdNameQueryFrame,
  encodeStrmFrame,
  encodeUnityAudgFrame,
  encodeVersFrame,
  parseClientFrames,
  parseHeloPayload,
  parseSetdPayload,
  parseStatPayload,
  slimPcmSampleSizeCode,
  slimSampleRateCode,
} from "./protocol";

const makeClientFrame = (opcode: string, payload: Buffer): Buffer => {
  const header = Buffer.allocUnsafe(8);
  header.write(opcode, 0, 4, "ascii");
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
};

test("parseClientFrames parses complete frames and preserves trailing partial bytes", () => {
  const f1 = makeClientFrame("SETD", Buffer.from([0, ...Buffer.from("Hi")]));
  const f2 = makeClientFrame("BYE!", Buffer.alloc(0));
  const combined = Buffer.concat([f1, f2, Buffer.from("STAT\x00\x00")]);
  const parsed = parseClientFrames(combined);
  assert.equal(parsed.frames.length, 2);
  assert.equal(parsed.frames[0]?.opcode, "SETD");
  assert.equal(parsed.frames[1]?.opcode, "BYE!");
  assert.equal(parsed.rest.length, 6);
});

test("parseHeloPayload extracts mac, id, MaxSampleRate, and codec list", () => {
  const header = Buffer.alloc(36);
  header.writeUInt8(12, 0);
  header.writeUInt8(1, 1);
  Buffer.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]).copy(header, 2);
  const caps = Buffer.from(
    "Model=squeezelite,ModelName=SqueezeLite,Firmware=v2.0,MaxSampleRate=384000,flc,pcm,dsf,dff\0",
    "utf8",
  );
  const parsed = parseHeloPayload(Buffer.concat([header, caps]));
  assert.ok(parsed);
  assert.equal(parsed.mac, "aa:bb:cc:dd:ee:ff");
  assert.equal(parsed.id, "squeezelite:aa:bb:cc:dd:ee:ff");
  assert.equal(parsed.modelName, "SqueezeLite");
  assert.equal(parsed.firmware, "v2.0");
  assert.equal(parsed.maxSampleRate, 384000);
  assert.equal(parsed.codecs.has("flc"), true);
  assert.equal(parsed.codecs.has("dsf"), true);
});

test("parseStatPayload decodes event code, elapsedMilliseconds, and errorCode", () => {
  const payload = Buffer.alloc(53);
  payload.write("STMn", 0, 4, "ascii");
  payload.writeUInt32BE(12_345, 43);
  payload.writeUInt32BE(99, 47);
  payload.writeUInt16BE(42, 51);
  const stat = parseStatPayload(payload);
  assert.ok(stat);
  assert.equal(stat.eventCode, "STMn");
  assert.equal(stat.elapsedMilliseconds, 12_345);
  assert.equal(stat.serverTimestamp, 99);
  assert.equal(stat.errorCode, 42);
});

test("parseSetdPayload extracts setting id and UTF-8 value", () => {
  const setd = parseSetdPayload(Buffer.from([0x00, ...Buffer.from("Living Room\0")]));
  assert.ok(setd);
  assert.equal(setd.id, 0);
  assert.equal(setd.value.toString("utf8").replace(/\0+$/, ""), "Living Room");
});

test("encodeStrmFrame, encodeUnityAudgFrame, and helpers encode SlimProto wire format", () => {
  assert.equal(slimSampleRateCode(96000), "9");
  assert.equal(slimSampleRateCode(768000), null);
  assert.equal(slimPcmSampleSizeCode(24), "2");

  const strm = encodeStrmFrame({
    command: "s",
    autostart: "1",
    format: "p",
    pcmSampleSize: "2",
    pcmSampleRate: "9",
    pcmChannels: "2",
    pcmEndianness: "1",
    threshold: 255,
    serverPort: 18080,
    serverIp: 0,
    requestPath: "/stream/tok-1",
  });
  assert.equal(strm.subarray(2, 6).toString("ascii"), "strm");
  assert.equal(strm.readUInt16BE(0), strm.length - 2);
  const payload = strm.subarray(6);
  assert.equal(payload.subarray(0, 7).toString("ascii"), "s1p2921");
  assert.equal(payload.readUInt8(7), 255);
  assert.equal(payload.readUInt16BE(18), 18080);
  assert.equal(payload.readUInt32BE(20), 0);
  assert.equal(payload.subarray(24).toString("ascii"), "GET /stream/tok-1 HTTP/1.0\r\n\r\n");

  const audg = encodeUnityAudgFrame();
  assert.equal(audg.subarray(2, 6).toString("ascii"), "audg");
  assert.equal(audg.readUInt8(14), 0);
  assert.equal(audg.readUInt32BE(16), 0x0001_0000);
  assert.equal(audg.readUInt32BE(20), 0x0001_0000);

  assert.equal(encodeSetdNameQueryFrame().subarray(2, 6).toString("ascii"), "setd");
  assert.equal(encodeVersFrame("8.5.0").subarray(6).toString("ascii"), "8.5.0");
  assert.equal(encodeServerFrame("test", Buffer.from([1])).readUInt16BE(0), 5);
});

test("buildDiscoveryResponse and buildStreamingWavHeader produce expected headers", () => {
  const respE = buildDiscoveryResponse(Buffer.from([0x65]), "Atom");
  assert.ok(respE);
  assert.equal(respE[0], 0x45);
  assert.equal(respE.subarray(1, 5).toString("ascii"), "NAME");
  assert.equal(respE[5], 4);
  assert.equal(respE.subarray(6).toString("ascii"), "Atom");

  const respD = buildDiscoveryResponse(Buffer.from([0x64]));
  assert.ok(respD);
  assert.equal(respD.length, 18);
  assert.equal(respD[0], 0x44);

  const wav = buildStreamingWavHeader(768000, 2, 32);
  assert.equal(wav.length, 44);
  assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(wav.readUInt32LE(4), 0xffff_ffff);
  assert.equal(wav.readUInt32LE(24), 768000);
  assert.equal(wav.readUInt16LE(34), 32);
  assert.equal(wav.readUInt32LE(40), 0xffff_ffff);
});
