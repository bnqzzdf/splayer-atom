import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createI18n } from "vue-i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlaybackQueueItem, Track } from "@shared/types/player";
import type { NowPlayingWorkContext } from "@shared/types/nowPlaying";
import messages from "@/i18n/locales/zh-CN.json";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { queueEntries } from "@/stores/queue";
import {
  buildQueueDisplayRows,
  computeBlockMoveTargetIndex,
} from "@/composables/useQueuePanel";
import { navigateToResource } from "@/utils/navigate";
import SignalPathPopover from "./SignalPathPopover.vue";
import TrackInfo from "./TrackInfo.vue";
import PlayerData from "./FullPlayer/PlayerData.vue";
import ClassicalContextPanel from "./FullPlayer/ClassicalContextPanel.vue";
import PlayerControls from "./PlayerControls.vue";
import QueuePopover from "@/components/list/QueuePopover.vue";
import AutoCloseDialog from "@/components/modals/AutoCloseDialog.vue";
import SMarquee from "@/components/ui/SMarquee.vue";

const playerMocks = vi.hoisted(() => ({
  playAtIndex: vi.fn().mockResolvedValue(undefined),
  prevWork: vi.fn().mockResolvedValue(undefined),
  nextWork: vi.fn().mockResolvedValue(undefined),
  prevTrack: vi.fn().mockResolvedValue(undefined),
  nextTrack: vi.fn().mockResolvedValue(undefined),
  togglePlay: vi.fn(),
  cycleRepeatMode: vi.fn(),
  toggleShuffleMode: vi.fn(),
  moveQueueItem: vi.fn().mockResolvedValue(undefined),
  moveQueueGroup: vi.fn().mockResolvedValue(undefined),
  removeQueueGroup: vi.fn().mockResolvedValue(undefined),
  removeFromQueue: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn().mockResolvedValue(undefined),
}));

const routerMocks = vi.hoisted(() => ({
  push: vi.fn(),
}));

const autoCloseMocks = vi.hoisted(() => ({
  start: vi.fn(),
  cancel: vi.fn(),
  resolveWaitMode: vi.fn((snapshot?: { waitMode?: string; waitSongEnd?: boolean }) =>
    snapshot?.waitMode ?? (snapshot?.waitSongEnd ? "track" : "none"),
  ),
}));

vi.mock("@/router", () => ({ default: routerMocks }));
vi.mock("vue-router", async () => {
  const actual = await vi.importActual<typeof import("vue-router")>("vue-router");
  return { ...actual, useRouter: () => routerMocks };
});
vi.mock("@/services/lyric/loader", () => ({ watchLyricPreference: vi.fn() }));
vi.mock("@/stores/theme", () => ({ useThemeStore: () => ({ coverColor: null }) }));
vi.mock("@/core/player", () => ({ ...playerMocks, __v_isRef: false }));
vi.mock("@/services/autoClose", () => autoCloseMocks);

const createTestI18n = () =>
  createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": messages } });

const classicalTrack: Track = {
  id: "local:sym9-mvt1",
  source: "local",
  path: "/music/Beethoven/Sym9/01.dsf",
  title: "I. Allegro ma non troppo, un poco maestoso",
  composer: "Ludwig van Beethoven",
  workId: "work:beethoven-op125",
  workTitle: "Symphony No. 9 in D minor, Op. 125",
  movementTitle: "I. Allegro ma non troppo, un poco maestoso",
  movementNumber: 1,
  movementTotal: 4,
  conductor: "Herbert von Karajan",
  ensemble: "Berliner Philharmoniker",
  label: "Deutsche Grammophon",
  catalogNumber: "Op. 125",
  recordingDate: "1962-11",
  discSubtitle: "Disc 5 · Symphony No. 9",
  artists: [{ name: "Herbert von Karajan" }, { name: "Berliner Philharmoniker" }],
  album: { id: "album:karajan63", name: "Beethoven: 9 Symphonies (1963)" },
  duration: 942_000,
  quality: {
    codec: "dsf",
    sampleRate: 5_644_800,
    bitsPerSample: 1,
    bitRate: 11_289_600,
    channels: 2,
  },
};

const sampleWorkContext: NowPlayingWorkContext = {
  workId: "work:beethoven-op125",
  workTitle: "Symphony No. 9 in D minor, Op. 125",
  composerId: "composer:beethoven",
  composer: "Ludwig van Beethoven",
  catalogNumber: "Op. 125",
  workRecordingCount: 3,
  movementIndex: 1,
  movementTotal: 4,
  conductors: ["Herbert von Karajan"],
  ensembles: ["Berliner Philharmoniker"],
  soloists: ["Gundula Janowitz"],
  recordingDate: "1962-11",
  label: "Deutsche Grammophon",
  albumCatalogNumber: "429 036-2",
  discSubtitle: "Disc 5 · Symphony No. 9",
  movements: [
    {
      trackId: "local:sym9-mvt1",
      queueIndex: 0,
      title: "I. Allegro ma non troppo",
      movementTitle: "I. Allegro ma non troppo",
      movementNumber: 1,
      duration: 942_000,
    },
    {
      trackId: "local:sym9-mvt2",
      queueIndex: 1,
      title: "II. Molto vivace",
      movementTitle: "II. Molto vivace",
      movementNumber: 2,
      duration: 612_000,
    },
  ],
  materials: [
    {
      id: "mat:booklet",
      albumId: "album:karajan63",
      path: "/music/Beethoven/Sym9/Booklet.pdf",
      name: "Booklet.pdf",
      kind: "booklet_pdf",
      tier: "primary",
      size: 4_200_000,
      mtime: 1,
    },
    {
      id: "mat:gif",
      albumId: "album:karajan63",
      path: "/music/Beethoven/Sym9/animated.gif",
      name: "animated.gif",
      kind: "scan_image",
      tier: "primary",
      size: 64_000,
      mtime: 1,
    },
    {
      id: "mat:jpg",
      albumId: "album:karajan63",
      path: "/music/Beethoven/Sym9/front.jpg",
      name: "front.jpg",
      kind: "scan_image",
      tier: "primary",
      size: 120_000,
      mtime: 1,
    },
    {
      id: "mat:log",
      albumId: "album:karajan63",
      path: "/music/Beethoven/Sym9/rip.log",
      name: "rip.log",
      kind: "rip_log",
      tier: "secondary",
      size: 8_192,
      mtime: 1,
    },
  ],
};

afterEach(() => {
  Object.values(playerMocks).forEach((fn) => fn.mockClear());
  autoCloseMocks.start.mockClear();
  autoCloseMocks.cancel.mockClear();
  queueEntries.value = [];
  vi.unstubAllGlobals();
});

describe("SignalPathPopover", () => {
  it("renders Diretta Native DSD128 signal path telemetry", () => {
    const pinia = createPinia();
    const media = useMediaStore(pinia);
    const status = useStatusStore(pinia);
    media.track = classicalTrack;
    status.outputDevices = [
      { id: "diretta:target-1", name: "Holo May DAC", isDefault: false },
    ];
    status.selectedOutputDevice = "diretta:target-1";
    status.output = {
      deviceId: "diretta:target-1",
      path: "native-dsd",
      sampleProcessingAvailable: false,
      signalPath: {
        transport: "diretta",
        bitPerfect: true,
        path: "native-dsd",
        inputCodec: "dsf",
        inputSampleRate: 5_644_800,
        inputBitsPerSample: 1,
        inputChannels: 2,
      },
    };

    const wrapper = mount(SignalPathPopover, {
      props: { cover: true },
      global: {
        plugins: [pinia, createTestI18n()],
        stubs: {
          SPopover: {
            template: "<div><slot name='trigger' /><div class='popover-body'><slot /></div></div>",
          },
          IconSpLossless: true,
        },
      },
    });

    expect(wrapper.text()).toContain("Diretta · Native DSD128");
    expect(wrapper.text()).toContain("Bit-Perfect");
    expect(wrapper.text()).toContain("DSF");
    expect(wrapper.text()).toContain("Diretta Source Direct");
    expect(wrapper.text()).toContain("Holo May DAC");
    wrapper.unmount();
  });

  it("falls back cleanly to file quality when signalPath is absent", () => {
    const pinia = createPinia();
    const media = useMediaStore(pinia);
    media.track = {
      id: "online:1",
      source: "qobuz",
      title: "Goldberg Variations",
      artists: [{ name: "Glenn Gould" }],
      duration: 180_000,
      quality: {
        codec: "flac",
        sampleRate: 96_000,
        bitsPerSample: 24,
        bitRate: 2_800_000,
        channels: 2,
      },
    };

    const wrapper = mount(SignalPathPopover, {
      global: {
        plugins: [pinia, createTestI18n()],
        stubs: {
          SPopover: {
            template: "<div><slot name='trigger' /><div class='popover-body'><slot /></div></div>",
          },
          IconSpLossless: true,
        },
      },
    });

    expect(wrapper.text()).toContain("Hi-Res");
    expect(wrapper.text()).toContain("24 bit · 96 kHz");
    wrapper.unmount();
  });
});

describe("ClassicalContextPanel", () => {
  it("lists movements with 1-click jump, displays credits, and tiers materials", async () => {
    const pinia = createPinia();
    const status = useStatusStore(pinia);
    status.playIndex = 0;

    const wrapper = mount(ClassicalContextPanel, {
      props: {
        track: classicalTrack,
        workContext: sampleWorkContext,
        trackInfoReady: true,
      },
      global: {
        plugins: [pinia, createTestI18n()],
        stubs: {
          MaterialViewerDialog: {
            props: ["open", "materials", "initialMaterialId"],
            template: "<div data-testid='material-viewer' :data-open='open' />",
          },
          SButton: { template: "<button @click='$emit(\"click\")'><slot /></button>" },
          SLoading: true,
        },
      },
    });

    expect(wrapper.text()).toContain("Symphony No. 9 in D minor, Op. 125");
    expect(wrapper.text()).toContain("II. Molto vivace");
    const movementButtons = wrapper.findAll("ul button");
    await movementButtons[1]!.trigger("click");
    expect(playerMocks.playAtIndex).toHaveBeenCalledWith(1);

    const tabButtons = wrapper.findAll("button");
    const creditsTab = tabButtons.find((btn) => btn.text().includes("演职员与录音"));
    await creditsTab!.trigger("click");
    expect(wrapper.text()).toContain("Herbert von Karajan");
    expect(wrapper.text()).toContain("Berliner Philharmoniker");
    expect(wrapper.text()).toContain("Gundula Janowitz");
    expect(wrapper.text()).toContain("Deutsche Grammophon");
    expect(wrapper.text()).toContain("429 036-2");
    expect(wrapper.text()).toContain("/music/Beethoven/Sym9/01.dsf");

    const materialsTab = tabButtons.find((btn) => btn.text().includes("册页与资料"));
    await materialsTab!.trigger("click");
    expect(wrapper.text()).toContain("Booklet.pdf");
    expect(wrapper.text()).not.toContain("rip.log");
    const imgs = wrapper.findAll("img");
    expect(imgs.find((img) => img.attributes("alt") === "animated.gif")?.attributes("src")).toContain(
      "/api/library/folders/material?path=",
    );
    expect(imgs.find((img) => img.attributes("alt") === "front.jpg")?.attributes("src")).toContain(
      "/api/library/folders/material/thumbnail?path=",
    );
    const secondaryToggle = wrapper
      .findAll("button")
      .find((btn) => btn.text().includes("附加文本 / 日志"));
    await secondaryToggle!.trigger("click");
    expect(wrapper.text()).toContain("rip.log");

    wrapper.unmount();
  });
});

describe("SMarquee visibility pause", () => {
  it("pauses CSS animation when document is hidden", async () => {
    const visibilityGetter = vi.spyOn(document, "visibilityState", "get");
    visibilityGetter.mockReturnValue("visible");
    const wrapper = mount(SMarquee, { slots: { default: "Beethoven Symphony No. 9" } });
    expect(wrapper.attributes("style")).toContain("--marquee-play-state: running");

    visibilityGetter.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await wrapper.vm.$nextTick();
    expect(wrapper.attributes("style")).toContain("--marquee-play-state: paused");

    visibilityGetter.mockRestore();
    wrapper.unmount();
  });
});

describe("Classical Core clients", () => {
  it("calls POST /api/session/play-work and GET /api/now-playing/work-context", async () => {
    vi.resetModules();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ protocol: { version: 1 } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ queue: [], index: 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(sampleWorkContext), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const { sessionClient } = await import("@/core/sessionClient");
    const { nowPlayingClient } = await import("@/core/nowPlayingClient");

    const sessionRes = await sessionClient.playWork({
      tracks: [classicalTrack],
      workId: classicalTrack.workId,
      workTitle: classicalTrack.workTitle,
      startIndex: 0,
      action: "replace",
      autoPlay: true,
    });
    expect(sessionRes.success).toBe(true);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("http://localhost:14558/api/session/play-work");
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: "POST" });

    const ctx = await nowPlayingClient.getWorkContext();
    expect(ctx?.workId).toBe("work:beethoven-op125");
    expect(ctx?.movements).toHaveLength(2);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      "http://localhost:14558/api/now-playing/work-context",
    );
  });

  it("calls Phase 2 session endpoints for nextWork, prevWork, moveQueueGroup, removeQueueGroup, and autoClose waitMode", async () => {
    vi.resetModules();
    const okJson = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okJson({ protocol: { version: 1 } }))
      .mockResolvedValueOnce(okJson({ queue: [], index: 0 }))
      .mockResolvedValueOnce(okJson({ queue: [], index: 0 }))
      .mockResolvedValueOnce(okJson({ queue: [], index: 0 }))
      .mockResolvedValueOnce(okJson({ queue: [], index: 0 }))
      .mockResolvedValueOnce(okJson({ queue: [], index: 0 }));
    vi.stubGlobal("fetch", fetchMock);

    const { sessionClient } = await import("@/core/sessionClient");
    await sessionClient.nextWork();
    await sessionClient.prevWork();
    await sessionClient.moveQueueGroup("work:g1", 3);
    await sessionClient.removeQueueGroup("work:g1");
    await sessionClient.setSessionAutoClose(30, true, "work");

    expect(fetchMock.mock.calls[1]?.[0]).toBe("http://localhost:14558/api/session/next-work");
    expect(fetchMock.mock.calls[2]?.[0]).toBe("http://localhost:14558/api/session/prev-work");
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      "http://localhost:14558/api/session/queue/move-group",
    );
    expect(fetchMock.mock.calls[3]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ groupId: "work:g1", toIndex: 3 }),
    });
    expect(fetchMock.mock.calls[4]?.[0]).toBe(
      "http://localhost:14558/api/session/queue/group/work%3Ag1",
    );
    expect(fetchMock.mock.calls[4]?.[1]).toMatchObject({ method: "DELETE" });
    expect(fetchMock.mock.calls[5]?.[0]).toBe("http://localhost:14558/api/session/auto-close");
    expect(fetchMock.mock.calls[5]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ durationMin: 30, waitSongEnd: true, waitMode: "work" }),
    });
  });
});

describe("Phase 2 Work-grouped Queue, Work Navigation & Sleep Timer", () => {
  const mvt2: Track = {
    ...classicalTrack,
    id: "local:sym9-mvt2",
    title: "II. Molto vivace",
    movementTitle: "II. Molto vivace",
    movementNumber: 2,
    duration: 600_000,
  };
  const standalone: Track = {
    id: "local:encore",
    source: "local",
    title: "Clair de Lune",
    artists: [{ name: "Claude Debussy" }],
    duration: 300_000,
  };

  it("partitions work blocks, computes move target indices, and renders work-grouped QueuePopover actions", async () => {
    const entries: PlaybackQueueItem[] = [
      { track: classicalTrack, groupId: "grp-sym9", groupTitle: classicalTrack.workTitle },
      { track: mvt2, groupId: "grp-sym9", groupTitle: classicalTrack.workTitle },
      { track: standalone },
    ];
    const { blocks, rows, hasWorkGroups } = buildQueueDisplayRows(entries, 0, 100_000);
    expect(hasWorkGroups).toBe(true);
    expect(blocks).toHaveLength(2);
    expect(rows.map((r) => r.kind)).toEqual(["work-header", "track", "track", "track"]);
    expect(computeBlockMoveTargetIndex(blocks[0]!, blocks[1]!)).toBe(3);
    expect(computeBlockMoveTargetIndex(blocks[1]!, blocks[0]!)).toBe(0);
    expect(
      computeBlockMoveTargetIndex(
        { startIndex: 0, endIndex: 0, isWorkGroup: false },
        { startIndex: 1, endIndex: 2 },
      ),
    ).toBe(2);

    const pinia = createPinia();
    setActivePinia(pinia);
    const status = useStatusStore(pinia);
    status.playIndex = 0;
    queueEntries.value = entries;

    const wrapper = mount(QueuePopover, {
      global: {
        plugins: [pinia, createTestI18n()],
        stubs: {
          SVirtualList: {
            props: ["items"],
            template: "<div><slot v-for='item in items' :item='item' /></div>",
          },
          SButton: {
            props: ["title"],
            template: "<button :title='title' @click='$emit(\"click\", $event)'><slot /><slot name='icon' /></button>",
          },
          SImg: true,
          SDialog: true,
        },
      },
    });

    expect(wrapper.text()).toContain("Symphony No. 9 in D minor, Op. 125");
    expect(wrapper.text()).toContain("II. Molto vivace");
    expect(wrapper.text()).toContain("Clair de Lune");

    const moveDownBtn = wrapper.find('button[title="下移"]');
    await moveDownBtn.trigger("click");
    expect(playerMocks.moveQueueGroup).toHaveBeenCalledWith("grp-sym9", 3);

    const removeWorkBtn = wrapper.find('button[title="移出整部作品"]');
    await removeWorkBtn.trigger("click");
    expect(playerMocks.removeQueueGroup).toHaveBeenCalledWith("grp-sym9");

    wrapper.unmount();
  });

  it("shows prevWork/nextWork controls and Repeat Work badge in PlayerControls", async () => {
    const pinia = createPinia();
    const media = useMediaStore(pinia);
    const status = useStatusStore(pinia);
    media.track = classicalTrack;
    status.repeatMode = "work";

    const wrapper = mount(PlayerControls, {
      global: {
        plugins: [pinia, createTestI18n()],
        stubs: {
          SButton: {
            props: ["title", "ariaLabel"],
            template: "<button :title='title' :aria-label='ariaLabel'><slot name='icon' /></button>",
          },
          SIconSwap: true,
        },
      },
    });

    const prevWorkBtn = wrapper.find('button[title="上一部作品"]');
    const nextWorkBtn = wrapper.find('button[title="下一部作品"]');
    const repeatBtn = wrapper.find('button[title="单部作品循环"]');
    expect(prevWorkBtn.exists()).toBe(true);
    expect(nextWorkBtn.exists()).toBe(true);
    expect(repeatBtn.exists()).toBe(true);
    expect(repeatBtn.text()).toContain("W");

    await prevWorkBtn.trigger("click");
    await nextWorkBtn.trigger("click");
    expect(playerMocks.prevWork).toHaveBeenCalledTimes(1);
    expect(playerMocks.nextWork).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it("lets user pick 'finish current work' sleep timer waitMode in AutoCloseDialog", async () => {
    const pinia = createPinia();
    const status = useStatusStore(pinia);
    status.autoClose.enable = false;
    status.autoClose.duration = 45;

    const wrapper = mount(AutoCloseDialog, {
      props: { open: true },
      global: {
        plugins: [pinia, createTestI18n()],
        stubs: {
          SDialog: {
            template: "<div><slot /><slot name='footer' :close='() => {}' /></div>",
          },
          SButton: {
            template: "<button @click='$emit(\"click\")'><slot /></button>",
          },
          SSlider: true,
        },
      },
    });

    const workOption = wrapper
      .findAll("button")
      .find((btn) => btn.text().includes("播完当前作品后停止"));
    expect(workOption).toBeDefined();
    await workOption!.trigger("click");

    const startBtn = wrapper.findAll("button").find((btn) => btn.text().trim() === "启用");
    await startBtn!.trigger("click");
    expect(autoCloseMocks.start).toHaveBeenCalledWith(45, "work");
    wrapper.unmount();
  });
});

describe("Classical playback work navigation (Plan A)", () => {
  afterEach(() => {
    routerMocks.push.mockClear();
  });

  it("routes PlaybackOriginType='work' via navigateToResource to work-detail", () => {
    const ok = navigateToResource({
      type: "work",
      source: "local",
      id: "work:beethoven-op125",
      name: "Ludwig van Beethoven · Symphony No. 9",
    });
    expect(ok).toBe(true);
    expect(routerMocks.push).toHaveBeenCalledWith({
      name: "work-detail",
      params: { id: "work:beethoven-op125" },
    });
  });

  it("navigates to work-detail from TrackInfo title and multi-version pill", async () => {
    const pinia = createPinia();
    const media = useMediaStore(pinia);
    const status = useStatusStore(pinia);
    media.track = classicalTrack;
    media.workContext = sampleWorkContext;
    status.trackLoading = false;

    const wrapper = mount(TrackInfo, {
      global: {
        plugins: [pinia, createTestI18n()],
        stubs: {
          SImg: true,
          SMarquee: {
            template: "<div v-bind='$attrs' @click='$emit(\"click\", $event)'><slot /></div>",
          },
          IconLucideChevronUp: true,
        },
      },
    });

    const pill = wrapper.find('[data-testid="player-bar-work-versions"]');
    expect(pill.exists()).toBe(true);
    expect(pill.text()).toContain("3 版本");
    await pill.trigger("click");
    expect(routerMocks.push).toHaveBeenCalledWith({
      name: "work-detail",
      params: { id: "work:beethoven-op125" },
    });

    routerMocks.push.mockClear();
    await wrapper.find('[data-testid="player-bar-work-title"]').trigger("click");
    expect(routerMocks.push).toHaveBeenCalledWith({
      name: "work-detail",
      params: { id: "work:beethoven-op125" },
    });

    media.workContext = { ...sampleWorkContext, workRecordingCount: 1 };
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="player-bar-work-versions"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("collapses FullPlayer and navigates to work/composer from PlayerData", async () => {
    const pinia = createPinia();
    const media = useMediaStore(pinia);
    const status = useStatusStore(pinia);
    media.track = classicalTrack;
    media.workContext = sampleWorkContext;
    status.isPlayerExpanded = true;

    const wrapper = mount(PlayerData, {
      global: {
        plugins: [pinia, createTestI18n()],
        stubs: {
          SignalPathPopover: true,
          SPopselect: true,
          SMarquee: { template: "<div><slot /></div>" },
          SButton: { template: "<button @click='$emit(\"click\", $event)'><slot /></button>" },
          IconLucideMusic2: true,
          IconLucideMic: true,
          IconLucideDisc3: true,
          IconLucideBookOpen: true,
          IconLucideLink2: true,
        },
      },
    });

    expect(wrapper.find('[data-testid="full-player-work-link"]').exists()).toBe(false);

    await wrapper.find('[data-testid="full-player-work-heading"]').trigger("click");
    expect(routerMocks.push).toHaveBeenCalledWith({
      name: "work-detail",
      params: { id: "work:beethoven-op125" },
    });
    expect(status.isPlayerExpanded).toBe(false);

    routerMocks.push.mockClear();
    status.isPlayerExpanded = true;
    const composerSpan = wrapper.findAll("span").find((s) => s.text().includes("Ludwig van Beethoven"));
    await composerSpan!.trigger("click");
    expect(routerMocks.push).toHaveBeenCalledWith({
      name: "composer-detail",
      params: { id: "composer:beethoven" },
    });
    expect(status.isPlayerExpanded).toBe(false);
    wrapper.unmount();
  });

  it("collapses FullPlayer and opens work/composer from ClassicalContextPanel", async () => {
    const pinia = createPinia();
    const status = useStatusStore(pinia);
    status.playIndex = 0;
    status.isPlayerExpanded = true;

    const wrapper = mount(ClassicalContextPanel, {
      props: {
        track: classicalTrack,
        workContext: sampleWorkContext,
      },
      global: {
        plugins: [pinia, createTestI18n()],
        stubs: {
          MaterialViewerDialog: true,
          SButton: { template: "<button @click='$emit(\"click\", $event)'><slot /></button>" },
          SLoading: true,
        },
      },
    });

    const workBtn = wrapper.find('[data-testid="context-panel-work-link"]');
    expect(workBtn.exists()).toBe(true);
    expect(workBtn.text()).toContain("3 个演绎版本");
    await workBtn.trigger("click");
    expect(routerMocks.push).toHaveBeenCalledWith({
      name: "work-detail",
      params: { id: "work:beethoven-op125" },
    });
    expect(status.isPlayerExpanded).toBe(false);

    routerMocks.push.mockClear();
    status.isPlayerExpanded = true;
    const creditsTab = wrapper.findAll("button").find((btn) => btn.text().includes("演职员与录音"));
    await creditsTab!.trigger("click");
    const creditWorkBtn = wrapper
      .findAll("dl dd button")
      .find((btn) => btn.text().includes("Symphony No. 9 in D minor, Op. 125"));
    expect(creditWorkBtn).toBeDefined();
    await creditWorkBtn!.trigger("click");
    expect(routerMocks.push).toHaveBeenCalledWith({
      name: "work-detail",
      params: { id: "work:beethoven-op125" },
    });
    expect(status.isPlayerExpanded).toBe(false);
    wrapper.unmount();
  });
});
