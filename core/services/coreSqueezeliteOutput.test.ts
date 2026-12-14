import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { defaultSystemConfig } from "../../shared/defaults/settings";
import { isSqueezeliteOutput } from "../../shared/utils/outputDevice";
import { buildCoreDiagnosticsSnapshot } from "../atom/runtime/diagnostics";
import { buildPlayerSignalPath } from "./playerOutputStatus";

const read = (relPath: string): string => readFileSync(resolve(process.cwd(), relPath), "utf8");

test("Squeezelite defaults to disabled on port 3483 and matches device prefix", () => {
  assert.equal(defaultSystemConfig.player.squeezeliteEnabled, false);
  assert.equal(defaultSystemConfig.player.squeezelitePort, 3483);
  assert.equal(isSqueezeliteOutput("squeezelite:aa:bb:cc:dd:ee:ff"), true);
  assert.equal(isSqueezeliteOutput("upnp:uuid:123"), false);
  assert.equal(isSqueezeliteOutput("diretta:1"), false);
});

test("Squeezelite signal path reports squeezelite transport and bit-perfect state", () => {
  const dsdPath = buildPlayerSignalPath({
    deviceId: "squeezelite:aa:bb:cc:dd:ee:ff",
    path: "native-dsd",
    track: {
      id: "sacd-1",
      source: "local",
      title: "SACD",
      artists: [],
      duration: 180_000,
      path: "/music/disc.iso|Track01|180.000|0|0",
      quality: {
        codec: "sacd_dst",
        sampleRate: 2_822_400,
        bitsPerSample: 1,
        channels: 2,
        bitRate: 0,
      },
    },
  });
  assert.deepEqual(dsdPath, {
    transport: "squeezelite",
    bitPerfect: true,
    path: "native-dsd",
    inputCodec: "sacd_dst",
    inputSampleRate: 2_822_400,
    inputBitsPerSample: 1,
    inputChannels: 2,
    isSacd: true,
  });

  const decodedPath = buildPlayerSignalPath({
    deviceId: "squeezelite:aa:bb:cc:dd:ee:ff",
    path: "decoded-pcm",
  });
  assert.equal(decodedPath?.transport, "squeezelite");
  assert.equal(decodedPath?.bitPerfect, false);
});

test("Squeezelite stays zero-disk, locks sample processing, and leaves AudioPlayer untouched", () => {
  const nativePlayer = read("native/audio-engine/src/bindings/player.rs");
  const nativeCore = read("native/audio-engine-core/src/lib.rs");
  const stream = read("core/atom/squeezelite/stream.ts");
  const session = read("core/services/playbackSession.ts");
  const preloader = read("core/services/playbackPreloader.ts");
  const routes = read("core/atom/headless/routes.ts");
  const coreSettings = read("core/services/coreSettings.ts");
  const directMode = read("src/core/player/directMode.ts");
  const outputDevices = read("src/core/outputDevices.ts");
  const outputSelector = read("src/web/OutputDeviceSelector.vue");
  const playerSettings = read("src/settings/categories/player.ts");
  const signalPathPopover = read("src/components/player/SignalPathPopover.vue");

  assert.doesNotMatch(nativePlayer, /squeezelite/i);
  assert.doesNotMatch(nativeCore, /squeezelite/i);
  assert.doesNotMatch(stream, /\b(?:fs|fsp)\.(?:rm|rmSync|unlink|unlinkSync|writeFile)\b/);
  assert.match(stream, /openSacdDsfStream/);
  assert.match(stream, /openCuePcmStream/);
  assert.match(stream, /openCueDsdDsfStream/);

  assert.match(session, /isSqueezeliteSelected/);
  assert.match(session, /loadSqueezeliteResolvedTrack/);
  assert.match(preloader, /prepareSqueezelitePlaybackMedia/);
  assert.match(preloader, /stageSqueezeliteNext/);
  assert.match(routes, /scanSqueezeliteOutputDevices\(\)/);
  assert.match(coreSettings, /syncSqueezeliteServerFromSettings\(\)/);

  assert.match(directMode, /isSqueezeliteOutput/);
  assert.match(outputDevices, /startsWith\("squeezelite:"\)/);
  assert.match(outputSelector, /kind: "squeezelite"/);
  assert.match(playerSettings, /key: "squeezeliteEnabled"/);
  assert.match(playerSettings, /key: "squeezelitePort"/);
  assert.match(signalPathPopover, /case "squeezelite":/);
});

test("buildCoreDiagnosticsSnapshot includes Squeezelite server and client summary when present", () => {
  const snapshot = buildCoreDiagnosticsSnapshot({
    generatedAt: "2026-12-14T00:00:00.000Z",
    uptimeSec: 10,
    logLevel: { level: "info", defaultLevel: "info", overridden: false },
    coreInfo: {
      name: "SPlayer Atom",
      version: "2026.12.14",
      commit: "abc",
      sourceDirty: false,
      platform: "linux",
      arch: "x64",
      node: "24.22.2",
      nodeRange: ">=22.19.0",
      nodeReference: "24.22.2",
      protocol: { version: 1 },
      capabilities: {
        library: true,
        playback: true,
        download: true,
        diretta: false,
        remoteOutput: false,
        netease: true,
        qqmusic: true,
        kugou: true,
        qobuz: true,
        tidal: true,
      },
    },
    buildDetails: { buildDate: null, nodeBundled: false, bunBundled: false, packaged: false },
    osRelease: "6.6.0",
    memory: { rssBytes: 1, heapUsedBytes: 1, heapTotalBytes: 1 },
    selectedDeviceId: "squeezelite:aa:bb:cc:dd:ee:ff",
    alsaPlaybackMode: "direct",
    playbackStatus: {
      state: "playing",
      position: 5000,
      duration: 60000,
      volume: 1,
      speed: 1,
      isFinished: false,
      output: {
        deviceId: "squeezelite:aa:bb:cc:dd:ee:ff",
        path: "native-dsd",
        sampleProcessingAvailable: false,
      },
    },
    playbackSession: {
      active: true,
      mode: "queue",
      queue: [],
      originalQueue: null,
      index: -1,
      current: null,
      repeat: "list",
      shuffle: "off",
    },
    localDevices: [],
    cachedUpnpRenderers: [],
    selectedUpnpDeviceId: null,
    upnpStatus: { state: "stopped", position: 0, duration: 0, isFinished: false },
    squeezelite: {
      enabled: true,
      port: 3483,
      listening: true,
      lastError: null,
      selectedDeviceId: "squeezelite:aa:bb:cc:dd:ee:ff",
      connectedClients: [
        {
          id: "squeezelite:aa:bb:cc:dd:ee:ff",
          name: "Living Room",
          modelName: "SqueezeLite",
          maxSampleRate: 384000,
          codecs: ["flc", "pcm", "dsf"],
        },
      ],
      status: { state: "playing", positionMs: 5000, durationMs: 60000, isFinished: false },
    },
    databaseOpen: true,
    schemaVersion: 7,
    libraryStats: null,
    cacheStats: [],
    providerSessions: {
      netease: { authenticated: false },
      qqmusic: { authenticated: false },
      kugou: { authenticated: false },
      qobuz: { authenticated: false },
      tidal: { authenticated: false },
    },
    streamingConfig: {
      servers: [],
      activeServerId: null,
      connectionStatus: { connected: false },
    },
    plugins: [],
    listenbrainz: {
      enabled: false,
      sendNowPlaying: false,
      linked: false,
      account: null,
      state: "disabled",
      pending: 0,
      dead: 0,
      lastError: null,
      processActive: false,
    },
    recentLogs: [],
  });
  assert.equal(snapshot.output.squeezelite?.enabled, true);
  assert.equal(snapshot.output.squeezelite?.listening, true);
  assert.equal(snapshot.output.squeezelite?.connectedClients[0]?.name, "Living Room");
});
