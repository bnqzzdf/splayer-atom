import assert from "node:assert/strict";
import dgram from "node:dgram";
import net from "node:net";
import test from "node:test";
import {
  getSqueezeliteClient,
  getSqueezeliteServerSnapshot,
  listSqueezeliteDevices,
  setSqueezeliteClientEventListener,
  shutdownSqueezeliteServer,
  syncSqueezeliteServerConfig,
} from "./server";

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

const buildSetdNameFrame = (name: string): Buffer => {
  const payload = Buffer.concat([Buffer.from([0]), Buffer.from(name, "utf8")]);
  const header = Buffer.allocUnsafe(8);
  header.write("SETD", 0, 4, "ascii");
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
};

const parseServerFrames = (buf: Buffer): Array<{ opcode: string; payload: Buffer }> => {
  const out: Array<{ opcode: string; payload: Buffer }> = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const len = buf.readUInt16BE(offset);
    if (offset + 2 + len > buf.length) break;
    const opcode = buf.subarray(offset + 2, offset + 6).toString("ascii");
    const payload = Buffer.from(buf.subarray(offset + 6, offset + 2 + len));
    out.push({ opcode, payload });
    offset += 2 + len;
  }
  return out;
};

test("SlimProto server handles UDP discovery, TCP HELO/SETD registration, and disconnect", async (t) => {
  const events: string[] = [];
  setSqueezeliteClientEventListener((event) => {
    events.push(`${event.type}:${event.type === "disconnected" ? event.clientId : event.client.id}`);
  });
  t.after(async () => {
    setSqueezeliteClientEventListener(null);
    await shutdownSqueezeliteServer();
  });

  await syncSqueezeliteServerConfig(true, 0, { allowEphemeralPort: true });
  const snap = getSqueezeliteServerSnapshot();
  assert.equal(snap.listening, true);
  assert.ok(snap.actualPort > 0);

  const discoveryReply = await new Promise<Buffer>((resolve, reject) => {
    const udp = dgram.createSocket("udp4");
    const timer = setTimeout(() => {
      udp.close();
      reject(new Error("UDP discovery timeout"));
    }, 2000);
    udp.once("message", (msg) => {
      clearTimeout(timer);
      udp.close();
      resolve(msg);
    });
    udp.send(Buffer.from("e"), snap.actualPort, "127.0.0.1");
  });
  assert.equal(discoveryReply[0], 0x45);
  assert.equal(discoveryReply.subarray(1, 5).toString("ascii"), "NAME");

  const socket = net.createConnection({ host: "127.0.0.1", port: snap.actualPort });
  const received: Array<{ opcode: string; payload: Buffer }> = [];
  let rx = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    rx = Buffer.concat([rx, chunk]);
    for (const frame of parseServerFrames(rx)) {
      received.push(frame);
    }
  });
  await new Promise<void>((resolve) => socket.once("connect", () => resolve()));

  socket.write(
    buildHeloFrame(
      [0x00, 0x11, 0x22, 0x33, 0x44, 0x55],
      "ModelName=SqueezeLite,MaxSampleRate=384000,flc,pcm,dsf",
    ),
  );
  socket.write(buildSetdNameFrame("Study DAC"));

  await new Promise((resolve) => setTimeout(resolve, 60));
  const devices = listSqueezeliteDevices();
  assert.equal(devices.length, 1);
  assert.equal(devices[0]?.id, "squeezelite:00:11:22:33:44:55");
  assert.equal(devices[0]?.name, "Study DAC");
  assert.ok(getSqueezeliteClient("squeezelite:00:11:22:33:44:55"));
  assert.ok(received.some((f) => f.opcode === "vers"));
  assert.ok(received.some((f) => f.opcode === "setd"));
  assert.ok(received.some((f) => f.opcode === "audg"));

  socket.destroy();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(listSqueezeliteDevices().length, 0);
  assert.ok(events.includes("disconnected:squeezelite:00:11:22:33:44:55"));
});

test("SlimProto server degrades gracefully on occupied port without throwing", async (t) => {
  const blocker = net.createServer();
  await new Promise<void>((resolve) => blocker.listen(0, "0.0.0.0", () => resolve()));
  const occupiedPort = (blocker.address() as net.AddressInfo).port;
  t.after(async () => {
    await shutdownSqueezeliteServer();
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
  });

  await syncSqueezeliteServerConfig(true, occupiedPort);
  const snap = getSqueezeliteServerSnapshot();
  assert.equal(snap.listening, false);
  assert.ok(snap.lastError);
});
