import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import type { PlaybackQueueItem, Track, TrackDetail } from "@shared/types/player";
import type { AlbumMaterialItem, TrackClassicalMeta } from "@shared/types/library";
import { buildHeadlessRoutes } from "../atom/headless/routes";
import { wsHandlers } from "../server/ws";
import * as nowPlaying from "./nowPlaying";
import {
  cancelAutoClose,
  clearQueue,
  getPlaybackSession,
  moveQueueGroup,
  next,
  nextWork,
  partitionQueueWorkBlocks,
  playWork,
  prevWork,
  queueItemWorkBlockKey,
  removeQueueGroup,
  replaceQueue,
  resolveNaturalEndTargetIndex,
  resolvePreloadTargetIndex,
  setAutoClose,
  setRepeat,
  setShuffle,
  shouldAutoCloseStopAtTrackEnd,
  shouldBlockPreloadForAutoClose,
  shuffleQueuePreservingWorks,
} from "./playbackSession";
import { buildPlayerSignalPath, projectNativeOutputStatus } from "./playerOutputStatus";

const makeTrack = (overrides: Partial<Track> & { id: string; title: string }): Track => ({
  source: "local",
  artists: [],
  duration: 300_000,
  ...overrides,
});

const makeSymphony = (
  prefix: string,
  workId: string,
  workTitle: string,
  albumId: string,
  disc = 1,
  count = 4,
): Track[] =>
  Array.from({ length: count }, (_, idx) =>
    makeTrack({
      id: `${prefix}-m${idx + 1}`,
      title: `${workTitle} - Mvt ${idx + 1}`,
      composer: "Ludwig van Beethoven",
      workId,
      workTitle,
      movementTitle: `Movement ${idx + 1}`,
      movementNumber: idx + 1,
      movementTotal: count,
      disc,
      track: idx + 1,
      album: { id: albumId, name: `Album ${albumId}` },
      duration: 240_000 + idx * 30_000,
    }),
  );

describe("Work-preserving shuffle", () => {
  it("keeps movements ordered inside contiguous work blocks and keeps active block at front", () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5, Op. 67", "alb1");
    const sym7 = makeSymphony("s7", "beethoven::op92", "Symphony No. 7, Op. 92", "alb1");
    const encore = makeTrack({ id: "encore-1", title: "Bagatelle", album: { id: "alb1", name: "Album alb1" } });
    const items: PlaybackQueueItem[] = [...sym5, ...sym7, encore].map((track) => ({ track }));

    const blocks = partitionQueueWorkBlocks(items);
    assert.equal(blocks.length, 3);
    assert.deepEqual(
      blocks.map((b) => [b.start, b.end]),
      [
        [0, 3],
        [4, 7],
        [8, 8],
      ],
    );

    const shuffled = shuffleQueuePreservingWorks(items, 5, () => 0);
    assert.equal(shuffled.index, 1);
    assert.equal(shuffled.activeBlockEnd, 3);
    assert.deepEqual(
      shuffled.queue.slice(0, 4).map((item) => item.track.id),
      ["s7-m1", "s7-m2", "s7-m3", "s7-m4"],
    );
    assert.deepEqual(
      shuffled.queue.slice(4).map((item) => item.track.id),
      ["encore-1", "s5-m1", "s5-m2", "s5-m3", "s5-m4"],
    );
  });

  it("does not merge identical workId across different discs unless sharing groupId", () => {
    const disc1 = makeSymphony("d1", "bach::bwv988", "Goldberg Variations", "alb1", 1, 2);
    const disc2 = makeSymphony("d2", "bach::bwv988", "Goldberg Variations", "alb1", 2, 2);
    const blocks = partitionQueueWorkBlocks([...disc1, ...disc2].map((track) => ({ track })));
    assert.equal(blocks.length, 2);

    const grouped = [...disc1, ...disc2].map((track) => ({ track, groupId: "work:shared:1" }));
    assert.equal(partitionQueueWorkBlocks(grouped).length, 1);
  });

  it("shuffles non-classical standalone tracks normally", () => {
    const tracks = Array.from({ length: 5 }, (_, i) => makeTrack({ id: `pop-${i}`, title: `Song ${i}` }));
    const items: PlaybackQueueItem[] = tracks.map((track) => ({ track }));
    const result = shuffleQueuePreservingWorks(items, 2, () => 0);
    assert.equal(result.index, 0);
    assert.equal(result.activeBlockEnd, 0);
    assert.equal(result.queue[0].track.id, "pop-2");
    assert.deepEqual(
      result.queue.slice(1).map((item) => item.track.id),
      ["pop-1", "pop-3", "pop-4", "pop-0"],
    );
  });
});

describe("playWork atomic queue actions", () => {
  beforeEach(async () => {
    setShuffle("off");
    await clearQueue(false);
    nowPlaying.clear();
  });

  it("supports replace with startIndex, fresh groupId, and keeps movement order even when shuffle is on", async () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5, Op. 67", "alb1");
    setShuffle("on");
    const session = await playWork({
      tracks: sym5,
      workId: "beethoven::op67",
      workTitle: "Symphony No. 5, Op. 67",
      startIndex: 2,
      action: "replace",
      autoPlay: false,
      loadCurrent: false,
      context: { provider: "local", originId: "beethoven::op67", originType: "work", originName: "Symphony No. 5" },
    });

    assert.equal(session.index, 2);
    assert.equal(session.queue.length, 4);
    assert.deepEqual(
      session.queue.map((item) => item.track.id),
      ["s5-m1", "s5-m2", "s5-m3", "s5-m4"],
    );
    const groupIds = new Set(session.queue.map((item) => item.groupId));
    assert.equal(groupIds.size, 1);
    assert.ok(session.queue[0].groupId?.startsWith("work:beethoven::op67:"));
    assert.equal(session.queue[0].groupTitle, "Symphony No. 5, Op. 67");
    assert.equal(session.queue[0].workId, "beethoven::op67");
    assert.equal(session.queue[0].context?.originType, "work");
  });

  it("play-next inserts after the active work block without dropping overlapping tracks", async () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5, Op. 67", "alb1", 1, 3);
    const sym7 = makeSymphony("s7", "beethoven::op92", "Symphony No. 7, Op. 92", "alb1", 1, 2);
    const tail = makeTrack({ id: "tail-1", title: "Overture" });

    await replaceQueue([...sym5, tail].map((track) => ({ track })), 1, false, false);

    const afterNext = await playWork({
      tracks: sym7,
      workId: "beethoven::op92",
      workTitle: "Symphony No. 7, Op. 92",
      action: "play-next",
    });

    assert.equal(afterNext.index, 1);
    assert.deepEqual(
      afterNext.queue.map((item) => item.track.id),
      ["s5-m1", "s5-m2", "s5-m3", "s7-m1", "s7-m2", "tail-1"],
    );

    const afterDuplicate = await playWork({
      tracks: sym5,
      workId: "beethoven::op67",
      workTitle: "Symphony No. 5, Op. 67",
      action: "play-next",
    });
    assert.deepEqual(
      afterDuplicate.queue.map((item) => item.track.id),
      ["s5-m1", "s5-m2", "s5-m3", "s5-m1", "s5-m2", "s5-m3", "s7-m1", "s7-m2", "tail-1"],
    );
    assert.notEqual(afterDuplicate.queue[0].groupId, afterDuplicate.queue[3].groupId);
  });

  it("append adds the full ordered work block at queue end without deduplication", async () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5, Op. 67", "alb1", 1, 2);
    await playWork({
      tracks: sym5,
      workId: "beethoven::op67",
      workTitle: "Symphony No. 5, Op. 67",
      action: "replace",
      loadCurrent: false,
    });
    const session = await playWork({
      tracks: sym5,
      workId: "beethoven::op67",
      workTitle: "Symphony No. 5, Op. 67",
      action: "append",
    });
    assert.equal(session.queue.length, 4);
    assert.deepEqual(
      session.queue.map((item) => item.track.id),
      ["s5-m1", "s5-m2", "s5-m1", "s5-m2"],
    );
    assert.notEqual(session.queue[0].groupId, session.queue[2].groupId);
  });

  it("restores exact group index when turning shuffle off with duplicated work in queue", async () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5, Op. 67", "alb1", 1, 2);
    await playWork({
      tracks: sym5,
      workId: "beethoven::op67",
      action: "replace",
      startIndex: 0,
      loadCurrent: false,
    });
    await playWork({
      tracks: sym5,
      workId: "beethoven::op67",
      action: "append",
    });
    const before = getPlaybackSession();
    const firstGroupId = before.queue[0].groupId;
    setShuffle("on");
    const restored = setShuffle("off");
    assert.equal(restored.queue[restored.index].groupId, firstGroupId);
    assert.equal(restored.index, 0);
  });
});

describe("Source Direct signalPath projection", () => {
  it("projects Diretta exact-pcm as bitPerfect with CUE metadata", () => {
    const track = makeTrack({
      id: "cue-1",
      title: "Allegro",
      cuePath: "/music/disc.cue",
      cueAudioPath: "/music/disc.flac",
      cueStartFrame75: 0,
      cueEndFrame75: 15000,
      quality: { codec: "FLAC", sampleRate: 96000, bitsPerSample: 24, channels: 2, bitRate: 3000 },
    });
    const signalPath = buildPlayerSignalPath({
      deviceId: "diretta:target-1",
      path: "exact-pcm",
      track,
    });
    assert.deepEqual(signalPath, {
      transport: "diretta",
      bitPerfect: true,
      path: "exact-pcm",
      inputCodec: "FLAC",
      inputSampleRate: 96000,
      inputBitsPerSample: 24,
      inputChannels: 2,
      isCue: true,
    });
  });

  it("projects Diretta native-dsd SACD ISO preserving logical 1-bit DSD quality", () => {
    const track = makeTrack({
      id: "sacd-1",
      title: "Kyrie",
      path: "/music/mass.iso|Track01|320.000|0|0",
      quality: { codec: "SACD DST", sampleRate: 2822400, bitsPerSample: 1, channels: 2, bitRate: 5644 },
    });
    const detail: TrackDetail = {
      quality: { codec: "DSD", sampleRate: 352800, bitsPerSample: 8, channels: 2, bitRate: 0 },
      externalLyrics: [],
    };
    const signalPath = buildPlayerSignalPath({
      deviceId: "diretta:dac",
      path: "native-dsd",
      track,
      detail,
    });
    assert.deepEqual(signalPath, {
      transport: "diretta",
      bitPerfect: true,
      path: "native-dsd",
      inputCodec: "SACD DST",
      inputSampleRate: 2822400,
      inputBitsPerSample: 1,
      inputChannels: 2,
      isSacd: true,
    });
  });

  it("projects Diretta decoded-pcm, ALSA processed, and UPnP as non-bitPerfect", () => {
    const lossyTrack = makeTrack({
      id: "mp3-1",
      title: "Track",
      quality: { codec: "MP3", sampleRate: 44100, bitsPerSample: 0, channels: 2, bitRate: 320 },
    });
    const decoded = buildPlayerSignalPath({
      deviceId: "diretta:dac",
      path: "decoded-pcm",
      track: lossyTrack,
    });
    assert.equal(decoded?.transport, "diretta");
    assert.equal(decoded?.bitPerfect, false);
    assert.equal(decoded?.inputBitsPerSample, undefined);

    const fakePlayer = {
      getSelectedDeviceName: () => "alsa:hw:CARD=USB,DEV=0",
      getAlsaPlaybackMode: () => "processed",
      getStatus: () => ({
        state: "playing",
        position: 0,
        duration: 100,
        volume: 0.8,
        isFinished: false,
        outputPath: "processed-pcm",
      }),
    };
    const status = projectNativeOutputStatus(fakePlayer as never, {
      track: lossyTrack,
      detail: null,
    });
    assert.equal(status.sampleProcessingAvailable, true);
    assert.equal(status.signalPath?.transport, "alsa-processed");
    assert.equal(status.signalPath?.bitPerfect, false);
    assert.equal(status.signalPath?.path, "processed-pcm");

    const upnp = buildPlayerSignalPath({
      deviceId: "upnp:renderer-1",
      path: null,
      track: lossyTrack,
    });
    assert.equal(upnp?.transport, "upnp");
    assert.equal(upnp?.bitPerfect, false);
    assert.equal(upnp?.path, null);
  });

  it("returns undefined signalPath when no device is selected", () => {
    assert.equal(buildPlayerSignalPath({ deviceId: null, path: null }), undefined);
  });
});

describe("Now Playing work context & HTTP routes", () => {
  beforeEach(async () => {
    setShuffle("off");
    await clearQueue(false);
    nowPlaying.clear();
  });

  it("builds full NowPlayingWorkContext with sibling movements, credits, and materials", () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5 in C minor, Op. 67", "alb1");
    const queueItems: PlaybackQueueItem[] = sym5.map((track) => ({
      track,
      groupId: "work:beethoven::op67:1",
      groupTitle: "Symphony No. 5 in C minor, Op. 67",
      workId: "beethoven::op67",
    }));
    const materials: AlbumMaterialItem[] = [
      {
        id: "mat-1",
        albumId: "alb1",
        path: "/music/beethoven/booklet.pdf",
        name: "booklet.pdf",
        kind: "booklet_pdf",
        tier: "primary",
        size: 1024,
        mtime: 1000,
      },
    ];
    const classicalMeta: TrackClassicalMeta = {
      trackId: "s5-m2",
      composers: ["Ludwig van Beethoven"],
      conductors: ["Carlos Kleiber"],
      ensembles: ["Wiener Philharmoniker"],
      performers: ["Carlos Kleiber", "Wiener Philharmoniker", "Anne-Sophie Mutter"],
      genres: ["Classical"],
      workId: "beethoven::op67",
      workTitle: "Symphony No. 5 in C minor, Op. 67",
      movementTitle: "II. Andante con moto",
      movementNumber: 2,
      movementTotal: 4,
      discSubtitle: "CD 1: Symphonies Nos. 5 & 7",
      label: "Deutsche Grammophon",
      catalogNumber: "447 400-2",
      recordingDate: "1975",
      materials,
    };

    const ctx = nowPlaying.buildNowPlayingWorkContext({
      track: sym5[1],
      queue: queueItems,
      index: 1,
      classicalMeta,
    });

    assert.ok(ctx);
    assert.equal(ctx.workId, "beethoven::op67");
    assert.equal(ctx.workTitle, "Symphony No. 5 in C minor, Op. 67");
    assert.equal(ctx.composer, "Ludwig van Beethoven");
    assert.equal(ctx.catalogNumber, "Op. 67");
    assert.equal(ctx.albumCatalogNumber, "447 400-2");
    assert.equal(ctx.label, "Deutsche Grammophon");
    assert.equal(ctx.recordingDate, "1975");
    assert.equal(ctx.discSubtitle, "CD 1: Symphonies Nos. 5 & 7");
    assert.equal(ctx.movementIndex, 2);
    assert.equal(ctx.movementTotal, 4);
    assert.deepEqual(ctx.conductors, ["Carlos Kleiber"]);
    assert.deepEqual(ctx.ensembles, ["Wiener Philharmoniker"]);
    assert.deepEqual(ctx.soloists, ["Anne-Sophie Mutter"]);
    assert.equal(ctx.movements.length, 4);
    assert.deepEqual(
      ctx.movements.map((m) => [m.queueIndex, m.trackId]),
      [
        [0, "s5-m1"],
        [1, "s5-m2"],
        [2, "s5-m3"],
        [3, "s5-m4"],
      ],
    );
    assert.deepEqual(ctx.materials, materials);

    const noTitleTrack = { ...sym5[1], workTitle: undefined };
    const enrichedCtx = nowPlaying.buildNowPlayingWorkContext({
      track: noTitleTrack,
      queue: queueItems,
      index: 1,
      classicalMeta: { ...classicalMeta, workTitle: undefined },
      workInfo: {
        workId: "beethoven::op67",
        title: "Symphony No. 5 in C minor, Op. 67",
        composerId: "ppl:beethoven",
        catalogNumber: "Op. 67",
        recordingCount: 4,
      },
    });
    assert.ok(enrichedCtx);
    assert.equal(enrichedCtx.composerId, "ppl:beethoven");
    assert.equal(enrichedCtx.workRecordingCount, 4);
    assert.equal(enrichedCtx.workTitle, "Symphony No. 5 in C minor, Op. 67");

    const missingWorkCtx = nowPlaying.buildNowPlayingWorkContext({
      track: sym5[1],
      queue: queueItems,
      index: 1,
      classicalMeta,
      workInfo: null,
    });
    assert.equal(missingWorkCtx?.workRecordingCount, 0);
  });

  it("exposes POST /session/play-work and GET /now-playing/work-context via headless routes", async () => {
    const app = buildHeadlessRoutes();

    const emptyCtxRes = await app.request("/now-playing/work-context");
    assert.equal(emptyCtxRes.status, 200);
    assert.equal(await emptyCtxRes.json(), null);

    const invalidRes = await app.request("/session/play-work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tracks: [], action: "replace" }),
    });
    assert.equal(invalidRes.status, 400);

    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5, Op. 67", "alb1", 1, 3);
    const playRes = await app.request("/session/play-work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tracks: sym5,
        workId: "beethoven::op67",
        workTitle: "Symphony No. 5, Op. 67",
        startIndex: 1,
        action: "replace",
        autoPlay: false,
        loadCurrent: false,
      }),
    });
    assert.equal(playRes.status, 200);
    const session = (await playRes.json()) as { index: number; queue: PlaybackQueueItem[] };
    assert.equal(session.index, 1);
    assert.equal(session.queue.length, 3);

    nowPlaying.update(sym5[1], null);
    const ctxRes = await app.request("/now-playing/work-context");
    assert.equal(ctxRes.status, 200);
    const ctx = (await ctxRes.json()) as {
      workId: string;
      movementIndex: number;
      movementTotal: number;
      movements: Array<{ trackId: string; queueIndex: number }>;
    };
    assert.equal(ctx.workId, "beethoven::op67");
    assert.equal(ctx.movementIndex, 2);
    assert.equal(ctx.movementTotal, 3);
    assert.equal(ctx.movements.length, 3);
  });
});

describe("Phase 2: Repeat work mode and gapless preload", () => {
  beforeEach(async () => {
    setShuffle("off");
    setRepeat("off");
    cancelAutoClose();
    await clearQueue(false);
    nowPlaying.clear();
  });

  it("loops active work block on natural end and preloads block start from final movement", () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5, Op. 67", "alb1", 1, 4);
    const sym7 = makeSymphony("s7", "beethoven::op92", "Symphony No. 7, Op. 92", "alb1", 1, 3);
    const items: PlaybackQueueItem[] = [...sym5, ...sym7].map((track) => ({ track }));

    assert.equal(resolveNaturalEndTargetIndex(items, 0, "work"), 1);
    assert.equal(resolveNaturalEndTargetIndex(items, 3, "work"), 0);
    assert.equal(resolveNaturalEndTargetIndex(items, 6, "work"), 4);

    assert.equal(resolvePreloadTargetIndex(items, 0, "work", "off"), 1);
    assert.equal(resolvePreloadTargetIndex(items, 3, "work", "off"), 0);
    assert.equal(resolvePreloadTargetIndex(items, 3, "work", "on"), 0);
    assert.equal(resolvePreloadTargetIndex(items, 6, "work", "off"), 4);
  });

  it("handles standalone single-track blocks under repeat work mode", () => {
    const single = makeTrack({ id: "solo-1", title: "Nocturne" });
    const items: PlaybackQueueItem[] = [{ track: single }];

    assert.equal(resolveNaturalEndTargetIndex(items, 0, "work"), 0);
    assert.equal(resolvePreloadTargetIndex(items, 0, "work", "off", undefined, false), null);
    assert.equal(resolvePreloadTargetIndex(items, 0, "work", "off", undefined, true), 0);
  });

  it("advances past block end on manual next() even when repeat is work", async () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5, Op. 67", "alb1", 1, 2);
    const sym7 = makeSymphony("s7", "beethoven::op92", "Symphony No. 7, Op. 92", "alb1", 1, 2);
    await replaceQueue([...sym5, ...sym7].map((track) => ({ track })), 1, false, false);
    setRepeat("work");

    const advanced = await next(false);
    assert.equal(advanced, true);
    assert.equal(getPlaybackSession().index, 2);
  });

  it("accepts repeat mode work via POST /session/repeat", async () => {
    const app = buildHeadlessRoutes();
    const okRes = await app.request("/session/repeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "work" }),
    });
    assert.equal(okRes.status, 200);
    const session = (await okRes.json()) as { repeat: string };
    assert.equal(session.repeat, "work");

    const badRes = await app.request("/session/repeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "invalid" }),
    });
    assert.equal(badRes.status, 400);
  });
});

describe("Phase 2: nextWork / prevWork commands, HTTP routes, and WS ops", () => {
  beforeEach(async () => {
    setShuffle("off");
    setRepeat("off");
    cancelAutoClose();
    await clearQueue(false);
    nowPlaying.clear();
  });

  it("skips cleanly between contiguous work blocks and respects repeat modes", async () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5", "alb1", 1, 3);
    const sym7 = makeSymphony("s7", "beethoven::op92", "Symphony No. 7", "alb1", 1, 2);
    const encore = makeTrack({ id: "encore-1", title: "Bagatelle" });
    await replaceQueue([...sym5, ...sym7, encore].map((track) => ({ track })), 1, false, false);

    assert.equal(await nextWork(false), true);
    assert.equal(getPlaybackSession().index, 3);

    assert.equal(await nextWork(false), true);
    assert.equal(getPlaybackSession().index, 5);

    assert.equal(await nextWork(false), false);
    assert.equal(getPlaybackSession().index, 5);

    setRepeat("list");
    assert.equal(await nextWork(false), true);
    assert.equal(getPlaybackSession().index, 0);

    setRepeat("work");
    await replaceQueue([...sym5, ...sym7].map((track) => ({ track })), 4, false, false);
    assert.equal(await nextWork(false), true);
    assert.equal(getPlaybackSession().index, 3);
  });

  it("prevWork restarts current work mid-work, then jumps to previous work start or wraps on list repeat", async () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5", "alb1", 1, 3);
    const sym7 = makeSymphony("s7", "beethoven::op92", "Symphony No. 7", "alb1", 1, 2);
    await replaceQueue([...sym5, ...sym7].map((track) => ({ track })), 4, false, false);

    assert.equal(await prevWork(false), true);
    assert.equal(getPlaybackSession().index, 3);

    assert.equal(await prevWork(false), true);
    assert.equal(getPlaybackSession().index, 0);

    assert.equal(await prevWork(false), false);
    assert.equal(getPlaybackSession().index, 0);

    setRepeat("list");
    assert.equal(await prevWork(false), true);
    assert.equal(getPlaybackSession().index, 3);
  });

  it("exposes POST /session/next-work, POST /session/prev-work, and WS nextWork/prevWork ops", async () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5", "alb1", 1, 2);
    const sym7 = makeSymphony("s7", "beethoven::op92", "Symphony No. 7", "alb1", 1, 2);
    await replaceQueue([...sym5, ...sym7].map((track) => ({ track })), 0, false, false);

    const app = buildHeadlessRoutes();
    const nextRes = await app.request("/session/next-work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ loadCurrent: false }),
    });
    assert.equal(nextRes.status, 200);
    assert.equal(((await nextRes.json()) as { index: number }).index, 2);

    const prevRes = await app.request("/session/prev-work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ loadCurrent: false }),
    });
    assert.equal(prevRes.status, 200);
    assert.equal(((await prevRes.json()) as { index: number }).index, 0);

    await clearQueue(false);
    const sent: string[] = [];
    const fakeWs = { send: (payload: string) => sent.push(payload) };
    await wsHandlers.onMessage({ data: JSON.stringify({ op: "nextWork" }) } as MessageEvent, fakeWs as never);
    await wsHandlers.onMessage({ data: JSON.stringify({ op: "prevWork" }) } as MessageEvent, fakeWs as never);
    assert.deepEqual(
      sent.map((msg) => JSON.parse(msg)),
      [
        { kind: "ack", op: "nextWork" },
        { kind: "ack", op: "prevWork" },
      ],
    );
  });
});

describe("Phase 2: Sleep timer waitMode work", () => {
  beforeEach(async () => {
    setShuffle("off");
    setRepeat("off");
    cancelAutoClose();
    await clearQueue(false);
  });

  it("allows mid-work movement transitions and stops cleanly at final movement", async () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5", "alb1", 1, 4);
    const sym7 = makeSymphony("s7", "beethoven::op92", "Symphony No. 7", "alb1", 1, 2);
    const items: PlaybackQueueItem[] = [...sym5, ...sym7].map((track) => ({ track }));

    const pendingWorkStop = { pendingStopOnEnd: true, waitSongEnd: true, waitMode: "work" as const };
    assert.equal(shouldAutoCloseStopAtTrackEnd(pendingWorkStop, items, 0), false);
    assert.equal(shouldAutoCloseStopAtTrackEnd(pendingWorkStop, items, 2), false);
    assert.equal(shouldAutoCloseStopAtTrackEnd(pendingWorkStop, items, 3), true);

    const armedWorkStop = { enabled: true, waitSongEnd: true, waitMode: "work" as const };
    assert.equal(shouldBlockPreloadForAutoClose(armedWorkStop, items, 1), false);
    assert.equal(shouldBlockPreloadForAutoClose(armedWorkStop, items, 3), true);

    const armedTrackStop = { enabled: true, waitSongEnd: true, waitMode: "track" as const };
    assert.equal(shouldBlockPreloadForAutoClose(armedTrackStop, items, 1), true);

    const legacyTrack = setAutoClose(15, true);
    assert.equal(legacyTrack.autoClose?.waitMode, "track");
    assert.equal(legacyTrack.autoClose?.waitSongEnd, true);

    const workMode = setAutoClose(20, false, "work");
    assert.equal(workMode.autoClose?.waitMode, "work");
    assert.equal(workMode.autoClose?.waitSongEnd, true);

    const app = buildHeadlessRoutes();
    const res = await app.request("/session/auto-close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ durationMin: 10, waitMode: "work" }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { autoClose?: { waitMode?: string; waitSongEnd?: boolean } };
    assert.equal(body.autoClose?.waitMode, "work");
    assert.equal(body.autoClose?.waitSongEnd, true);

    const invalid = await app.request("/session/auto-close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ durationMin: 10, waitMode: "album" }),
    });
    assert.equal(invalid.status, 400);
    cancelAutoClose();
  });
});

describe("Phase 2: Atomic queue group reorder and remove", () => {
  beforeEach(async () => {
    setShuffle("off");
    setRepeat("off");
    cancelAutoClose();
    await clearQueue(false);
  });

  it("moves work blocks up and down without splitting neighbor works and preserves active index", async () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5", "alb1", 1, 3);
    const sym7 = makeSymphony("s7", "beethoven::op92", "Symphony No. 7", "alb1", 1, 2);
    const sym9 = makeSymphony("s9", "beethoven::op125", "Symphony No. 9", "alb1", 1, 3);

    await playWork({ tracks: sym5, workId: "beethoven::op67", startIndex: 1, action: "replace", loadCurrent: false });
    await playWork({ tracks: sym7, workId: "beethoven::op92", action: "append" });
    const initial = await playWork({ tracks: sym9, workId: "beethoven::op125", action: "append" });

    const group5 = initial.queue[0].groupId!;
    const group9 = initial.queue[5].groupId!;
    assert.equal(initial.index, 1);

    const movedUp = moveQueueGroup(group9, 0);
    assert.ok(movedUp);
    assert.deepEqual(
      movedUp.queue.map((item) => item.track.id),
      ["s9-m1", "s9-m2", "s9-m3", "s5-m1", "s5-m2", "s5-m3", "s7-m1", "s7-m2"],
    );
    assert.equal(movedUp.index, 4);
    assert.equal(movedUp.queue[movedUp.index].track.id, "s5-m2");

    const movedDown = moveQueueGroup(group5, 7);
    assert.ok(movedDown);
    assert.deepEqual(
      movedDown.queue.map((item) => item.track.id),
      ["s9-m1", "s9-m2", "s9-m3", "s7-m1", "s7-m2", "s5-m1", "s5-m2", "s5-m3"],
    );
    assert.equal(movedDown.index, 6);
    assert.equal(movedDown.queue[movedDown.index].track.id, "s5-m2");
  });

  it("supports fallback block key matching for albums queued via replaceQueue and removes groups cleanly", async () => {
    const sym5 = makeSymphony("s5", "beethoven::op67", "Symphony No. 5", "alb1", 1, 3);
    const sym7 = makeSymphony("s7", "beethoven::op92", "Symphony No. 7", "alb1", 1, 2);
    const initial = await replaceQueue([...sym5, ...sym7].map((track) => ({ track })), 4, false, false);

    const sym5Key = queueItemWorkBlockKey(initial.queue[0])!;
    assert.ok(sym5Key.startsWith("work:"));

    const app = buildHeadlessRoutes();
    const moveRes = await app.request("/session/queue/move-group", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ groupId: sym5Key, toIndex: 5 }),
    });
    assert.equal(moveRes.status, 200);
    const moved = (await moveRes.json()) as { index: number; queue: PlaybackQueueItem[] };
    assert.deepEqual(
      moved.queue.map((item) => item.track.id),
      ["s7-m1", "s7-m2", "s5-m1", "s5-m2", "s5-m3"],
    );
    assert.equal(moved.index, 1);

    const delRes = await app.request(
      `/session/queue/group/${encodeURIComponent(sym5Key)}?loadCurrent=0`,
      { method: "DELETE" },
    );
    assert.equal(delRes.status, 200);
    const afterDel = (await delRes.json()) as { index: number; queue: PlaybackQueueItem[] };
    assert.deepEqual(
      afterDel.queue.map((item) => item.track.id),
      ["s7-m1", "s7-m2"],
    );
    assert.equal(afterDel.index, 1);

    const missing = await app.request("/session/queue/group/nonexistent?loadCurrent=0", {
      method: "DELETE",
    });
    assert.equal(missing.status, 404);

    const sym7Key = queueItemWorkBlockKey(afterDel.queue[0])!;
    const emptied = await removeQueueGroup(sym7Key, false);
    assert.ok(emptied);
    assert.equal(emptied.queue.length, 0);
    assert.equal(emptied.index, -1);
  });
});
