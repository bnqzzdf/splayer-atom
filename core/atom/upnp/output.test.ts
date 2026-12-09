import assert from "node:assert/strict";
import dgram from "node:dgram";
import { EventEmitter, once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  advanceUpnpEndTracker,
  canStageUpnpNext,
  cancelUpnpNext,
  createUpnpEndTracker,
  isNearUpnpEnd,
  loadUpnpFile,
  prepareUpnpOutput,
  releaseUpnpOutput,
  selectUpnpOutput,
  setUpnpOutputObserver,
  stageUpnpNext,
  stopUpnpOutput,
  type UpnpOutputObservation,
} from "./output";

test("UPnP end tracker detects natural end when renderer stays PLAYING and stalls near end", () => {
  const durationMs = 438_000;
  let tracker = createUpnpEndTracker();

  const run = (state: "playing" | "paused" | "stopped" | "loading", positionMs: number) => {
    const res = advanceUpnpEndTracker(tracker, {
      state,
      positionMs,
      durationMs,
      positionAvailable: true,
    });
    tracker = res.tracker;
    return res.isFinished;
  };

  assert.equal(run("playing", 120_000), false);
  assert.equal(run("playing", 435_000), false);
  assert.equal(run("playing", 438_000), false);
  assert.equal(run("playing", 438_000), false);
  assert.equal(run("playing", 438_000), true);
});

test("UPnP end tracker detects natural end when RelTime resets to 0 after reaching near end", () => {
  const durationMs = 300_000;
  let tracker = createUpnpEndTracker();

  const run = (positionMs: number) => {
    const res = advanceUpnpEndTracker(tracker, {
      state: "playing",
      positionMs,
      durationMs,
      positionAvailable: true,
    });
    tracker = res.tracker;
    return res.isFinished;
  };

  assert.equal(run(10_000), false);
  assert.equal(run(299_000), false);
  assert.equal(run(0), true);
});

test("UPnP end tracker does not false-trigger on paused, mid-track stall, or initial stale near-end", () => {
  const durationMs = 300_000;
  let tracker = createUpnpEndTracker();

  const run = (
    state: "playing" | "paused" | "stopped" | "loading",
    positionMs: number,
    positionAvailable = true,
  ) => {
    const res = advanceUpnpEndTracker(tracker, {
      state,
      positionMs,
      durationMs,
      positionAvailable,
    });
    tracker = res.tracker;
    return res.isFinished;
  };

  assert.equal(run("playing", 299_000), false);
  assert.equal(run("playing", 0), false);

  assert.equal(run("playing", 100_000), false);
  assert.equal(run("playing", 100_000), false);
  assert.equal(run("playing", 100_000), false);

  assert.equal(run("playing", 298_000), false);
  assert.equal(run("paused", 298_000), false);
  assert.equal(run("paused", 298_000), false);
  assert.equal(run("playing", 298_000), false);
  assert.equal(run("playing", 298_000), false);
  assert.equal(run("playing", 298_000), true);

  tracker = createUpnpEndTracker();
  assert.equal(run("playing", 299_000, false), false);
  assert.equal(run("playing", 299_000, false), false);
  assert.equal(run("playing", 299_000, false), false);
});

test("UPnP end tracker still supports standard STOPPED near end", () => {
  const durationMs = 200_000;
  let tracker = createUpnpEndTracker();
  let res = advanceUpnpEndTracker(tracker, {
    state: "playing",
    positionMs: 198_000,
    durationMs,
    positionAvailable: true,
  });
  tracker = res.tracker;
  assert.equal(res.isFinished, false);

  res = advanceUpnpEndTracker(tracker, {
    state: "stopped",
    positionMs: 0,
    durationMs,
    positionAvailable: true,
  });
  assert.equal(res.isFinished, false);

  tracker = createUpnpEndTracker();
  tracker = advanceUpnpEndTracker(tracker, {
    state: "playing",
    positionMs: 100_000,
    durationMs,
    positionAvailable: true,
  }).tracker;
  tracker = advanceUpnpEndTracker(tracker, {
    state: "playing",
    positionMs: 199_000,
    durationMs,
    positionAvailable: true,
  }).tracker;
  res = advanceUpnpEndTracker(tracker, {
    state: "stopped",
    positionMs: 0,
    durationMs,
    positionAvailable: true,
  });
  assert.equal(res.isFinished, true);
  assert.equal(isNearUpnpEnd(197_000, 200_000), true);
  assert.equal(isNearUpnpEnd(190_000, 200_000), false);
});

test("UPnP end tracker does not false-trigger while a short track buffers at 0", () => {
  const durationMs = 1500;
  let tracker = createUpnpEndTracker();

  const run = (state: "playing" | "stopped", positionMs: number) => {
    const res = advanceUpnpEndTracker(tracker, {
      state,
      positionMs,
      durationMs,
      positionAvailable: true,
    });
    tracker = res.tracker;
    return res.isFinished;
  };

  assert.equal(isNearUpnpEnd(0, durationMs), false);
  assert.equal(run("playing", 0), false);
  assert.equal(run("playing", 0), false);
  assert.equal(run("playing", 0), false);
  assert.equal(run("stopped", 0), false);

  assert.equal(run("playing", 1000), false);
  assert.equal(run("playing", 1500), false);
  assert.equal(run("playing", 1500), false);
  assert.equal(run("playing", 1500), true);
});

test("UPnP registers and promotes the next resource without a second Play", async (context) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "splayer-atom-upnp-gapless-"));
  const filePath = path.join(dir, "track.flac");
  const bytes = Buffer.from("fLaC test bytes");
  await writeFile(filePath, bytes);
  const media = { filePath, mime: "audio/flac", durationMs: 10000, deleteOnRelease: false };
  const id = "upnp:uuid:gapless-fixture";
  const serviceType = "urn:schemas-upnp-org:service:AVTransport:1";
  const writes: string[] = [];
  let state = "STOPPED";
  let position = "0:00:00";
  let currentUri = "";
  let nextUri = "";
  let includeTrackUri = true;
  let stageResponse: "ok" | "disconnect" | "reject" = "ok";
  const server = http.createServer(async (request, response) => {
    if (request.url === "/device.xml") {
      response.end(`<root><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>
        <friendlyName>Gapless fixture</friendlyName><UDN>uuid:gapless-fixture</UDN>
        <serviceList><service><serviceType>${serviceType}</serviceType><controlURL>/avt</controlURL>
        <SCPDURL>/scpd.xml</SCPDURL></service></serviceList></device></root>`);
      return;
    }
    if (request.url === "/scpd.xml") {
      response.end(
        "<scpd><actionList><action><name>SetNextAVTransportURI</name></action></actionList></scpd>",
      );
      return;
    }

    let body = "";
    for await (const chunk of request) body += chunk.toString();
    const action = /#(\w+)/.exec(String(request.headers.soapaction))?.[1];
    let fields = "";
    switch (action) {
      case "SetAVTransportURI":
        currentUri = /<CurrentURI>([^<]*)<\/CurrentURI>/.exec(body)?.[1] ?? "";
        writes.push(action);
        break;
      case "SetNextAVTransportURI":
        writes.push(action);
        if (stageResponse === "reject") {
          response.writeHead(500);
          response.end();
          return;
        }
        nextUri = /<NextURI>([^<]*)<\/NextURI>/.exec(body)?.[1] ?? "";
        if (stageResponse === "disconnect") {
          response.destroy();
          return;
        }
        break;
      case "Play":
        state = "PLAYING";
        writes.push(action);
        break;
      case "Stop":
        state = "STOPPED";
        writes.push(action);
        break;
      case "GetTransportInfo":
        fields = `<CurrentTransportState>${state}</CurrentTransportState>`;
        break;
      case "GetPositionInfo":
        fields = `<TrackDuration>0:00:10</TrackDuration><RelTime>${position}</RelTime>`;
        if (includeTrackUri) fields += `<TrackURI>${currentUri}</TrackURI>`;
        break;
      case "GetMediaInfo":
        fields = `<CurrentURI>${currentUri}</CurrentURI><NextURI>${nextUri}</NextURI>`;
        break;
    }
    response.end(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>
      <u:${action}Response xmlns:u="${serviceType}">${fields}</u:${action}Response>
      </s:Body></s:Envelope>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const createSocket = dgram.createSocket;
  let discovery = true;
  context.mock.method(dgram, "createSocket", () => {
    const socket = createSocket("udp4");
    if (discovery) {
      discovery = false;
      context.mock.method(socket, "send", () => {
        socket.emit(
          "message",
          Buffer.from(
            `HTTP/1.1 200 OK\r\nLOCATION: http://127.0.0.1:${address.port}/device.xml\r\n\r\n`,
          ),
        );
      });
    }
    return socket;
  });
  const events = new EventEmitter();
  const boundaries: number[] = [];
  setUpnpOutputObserver((observation) => {
    if (observation.boundary !== undefined) boundaries.push(observation.boundary);
    events.emit("observation", observation);
  });
  const observe = async (matches: (observation: UpnpOutputObservation) => boolean) => {
    const signal = AbortSignal.timeout(3500);
    for (;;) {
      const [observation] = await once(events, "observation", { signal });
      if (matches(observation)) return observation as UpnpOutputObservation;
    }
  };
  const stage = (token: number) => stageUpnpNext(token, media, "Next", () => true);

  try {
    await prepareUpnpOutput(id);
    selectUpnpOutput(id);
    await loadUpnpFile({ ...media, title: "Current" });
    assert.equal(await canStageUpnpNext(), true);
    const previousUri = currentUri;
    await stage(1);
    assert.notEqual(nextUri, previousUri);
    assert.deepEqual(Buffer.from(await (await fetch(nextUri)).arrayBuffer()), bytes);
    assert.deepEqual(Buffer.from(await (await fetch(previousUri)).arrayBuffer()), bytes);

    const cancelledUri = nextUri;
    await cancelUpnpNext(1);
    assert.equal(nextUri, "");
    assert.equal((await fetch(cancelledUri)).status, 404);

    stageResponse = "disconnect";
    await assert.rejects(stage(2));
    assert.deepEqual(Buffer.from(await (await fetch(nextUri)).arrayBuffer()), bytes);
    stageResponse = "ok";
    currentUri = nextUri;
    nextUri = "";
    position = "0:00:01";
    const first = await observe((observation) => observation.boundary === 2);
    assert.deepEqual(first.status, {
      state: "playing",
      position: 1000,
      duration: 10000,
      isFinished: false,
    });
    assert.equal((await fetch(previousUri)).status, 404);

    await stage(3);
    assert.notEqual(nextUri, currentUri);
    currentUri = nextUri;
    nextUri = "";
    position = "0:00:00";
    includeTrackUri = false;
    await observe((observation) => observation.boundary === 3);
    assert.deepEqual(boundaries, [2, 3]);
    assert.deepEqual(writes, [
      "SetAVTransportURI",
      "Play",
      "SetNextAVTransportURI",
      "SetNextAVTransportURI",
      "SetNextAVTransportURI",
      "SetNextAVTransportURI",
    ]);

    stageResponse = "reject";
    await assert.rejects(stage(4));
    position = "0:00:09";
    await observe((observation) => observation.status.position === 9000);
    state = "STOPPED";
    await observe((observation) => observation.status.isFinished);
    assert.deepEqual(boundaries, [2, 3]);
  } finally {
    setUpnpOutputObserver(null);
    await stopUpnpOutput();
    await releaseUpnpOutput();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
