import { mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { createI18n } from "vue-i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import type { NowPlayingWorkContext } from "@shared/types/nowPlaying";
import messages from "@/i18n/locales/zh-CN.json";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import SignalPathPopover from "./SignalPathPopover.vue";
import ClassicalContextPanel from "./FullPlayer/ClassicalContextPanel.vue";
import SMarquee from "@/components/ui/SMarquee.vue";

const playAtIndexMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock("@/services/lyric/loader", () => ({ watchLyricPreference: vi.fn() }));
vi.mock("@/core/player", () => ({
  playAtIndex: playAtIndexMock,
}));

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
  composer: "Ludwig van Beethoven",
  catalogNumber: "Op. 125",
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
  playAtIndexMock.mockClear();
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
    expect(playAtIndexMock).toHaveBeenCalledWith(1);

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
});
