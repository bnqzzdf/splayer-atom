import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createI18n } from "vue-i18n";
import { ref } from "vue";
import type {
  AlbumMaterialItem,
  AtomSidecarMetadata,
  BoxSetDetail,
  LocalMetadataStatus,
  ScanProgress,
} from "@shared/types/library";
import type { Track } from "@shared/types/player";
import zhCN from "@/i18n/locales/zh-CN.json";

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const createTestI18n = () =>
  createI18n({
    legacy: false,
    locale: "zh-CN",
    messages: { "zh-CN": zhCN },
  });

const folderClientMocks = vi.hoisted(() => ({
  readText: vi.fn(),
  materialUrl: vi.fn((path: string) => `/api/library/folders/material?path=${encodeURIComponent(path)}`),
  thumbnailUrl: vi.fn((path: string) => `/api/library/folders/material/thumbnail?path=${encodeURIComponent(path)}`),
}));

const toastMocks = vi.hoisted(() => ({
  warning: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}));

const playerMocks = vi.hoisted(() => ({
  playWork: vi.fn().mockResolvedValue(undefined),
}));

const routerPushMock = vi.hoisted(() => vi.fn());
const routeMock = vi.hoisted(() => ({
  params: { id: "box-beethoven" },
  query: {},
}));

let scanProgressHandler: ((data: ScanProgress) => void) | null = null;
const controlEventMocks = vi.hoisted(() => ({
  subscribeControlEvent: vi.fn(() => () => {}),
  subscribeCoreControlEvent: vi.fn((event: string, handler: (data: ScanProgress) => void) => {
    if (event === "libraryScanProgress") {
      scanProgressHandler = handler;
    }
    return () => {
      if (scanProgressHandler === handler) scanProgressHandler = null;
    };
  }),
}));

const libraryStoreMockState = vi.hoisted(() => ({
  getMetadataStatus: vi.fn<() => Promise<{ success: boolean; data?: LocalMetadataStatus }>>(),
  getBoxSetDetail: vi.fn<() => Promise<{ success: boolean; data?: BoxSetDetail; error?: string }>>(),
  setBoxSetOverride: vi.fn(),
  startScan: vi.fn(),
  cancelScan: vi.fn(),
  syncScanProgress: vi.fn().mockResolvedValue(undefined),
  dismissMetadataRefresh: vi.fn(),
  loadScanDirs: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/core/folderBrowserClient", () => ({
  folderBrowserClient: folderClientMocks,
}));

vi.mock("@/composables/useToast", () => ({
  toast: toastMocks,
}));

vi.mock("@/core/player", () => ({
  ...playerMocks,
  __v_isRef: false,
}));

vi.mock("@/core/controlEventClient", () => controlEventMocks);

vi.mock("@/utils/navigate", () => ({
  navigateToAlbum: vi.fn(),
  navigateToArtist: vi.fn(),
}));

vi.mock("vue-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("vue-router")>();
  return {
    ...actual,
    useRoute: () => routeMock,
    useRouter: () => ({ push: routerPushMock }),
  };
});

vi.mock("@/composables/useFloatingPlayerBar", () => ({
  useFloatingPlayerBar: () => ({ isFloatingBar: ref(false) }),
}));

vi.mock("@/stores/library", () => ({
  useLibraryStore: () => ({
    scanDirs: ref(["/music"]),
    scanDirsLoadState: ref("success"),
    scanning: ref(false),
    scanProgress: ref<ScanProgress | null>(null),
    metadataRefreshDismissed: ref(false),
    revision: ref(1),
    ...libraryStoreMockState,
  }),
}));

import MetadataRefreshBanner from "@/components/library/MetadataRefreshBanner.vue";
import MaterialViewerDialog from "@/components/library/MaterialViewerDialog.vue";
import BoxSetDetailPage from "@/pages/BoxSetDetail.vue";
import LocalLibrarySettings from "@/components/settings/custom/LocalLibrarySettings.vue";

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  scanProgressHandler = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Phase 4 libraryClient routes", () => {
  it("wires box sets, sidecar export/import, and collapseBoxSets album queries", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ protocol: { version: 1 } }))
      .mockResolvedValueOnce(
        jsonResponse({
          data: [
            {
              id: "box-1",
              rootDir: "/music/Beethoven 2020",
              title: "Beethoven 2020",
              sortTitle: "beethoven 2020",
              cover: "cache://covers/box1.jpg",
              discCount: 12,
              albumCount: 12,
              trackCount: 120,
              totalDurationMs: 36_000_000,
              formats: ["FLAC"],
              source: "auto-series",
              hasBooklet: true,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            boxSet: {
              id: "box-1",
              rootDir: "/music/Beethoven 2020",
              title: "Beethoven 2020",
              sortTitle: "beethoven 2020",
              cover: "cache://covers/box1.jpg",
              discCount: 2,
              albumCount: 2,
              trackCount: 4,
              totalDurationMs: 3_600_000,
              formats: ["FLAC"],
              source: "auto-series",
            },
            discs: [
              {
                albumId: "alb-1",
                title: "CD 1",
                discOrder: 1,
                cover: "cache://covers/disc1.jpg",
                trackCount: 2,
                durationMs: 1_800_000,
                workCount: 1,
                formats: ["FLAC"],
              },
            ],
            works: [
              {
                workId: "wrk-1",
                title: "Symphony No. 5",
                albumId: "alb-1",
                albumTitle: "CD 1",
                discOrder: 1,
                trackCount: 1,
                durationMs: 900_000,
                trackIds: ["t1"],
                tracks: [
                  {
                    id: "t1",
                    source: "local",
                    title: "I. Allegro",
                    artists: [{ name: "Beethoven" }],
                    duration: 900_000,
                    cover: "cache://covers/t1.jpg",
                  },
                ],
              },
            ],
            materials: [],
          },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ data: [] }))
      .mockResolvedValueOnce(
        jsonResponse({
          data: { version: 1, tracks: [{ match: { disc: 1, track: 1 }, patch: { composer: "Beethoven" } }] },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: { matchedTracks: 1, unmatchedEntries: 0, overrideSaved: 1 },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ data: [] }));

    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();
    const { libraryClient } = await import("@/core/libraryClient");

    const boxSets = await libraryClient.getBoxSets!({ q: "beethoven", sort: "discs" });
    expect(boxSets.success).toBe(true);
    expect(boxSets.data?.[0]?.cover).toMatch(/\/cache\/covers\/box1\.jpg$/);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "http://localhost:14558/api/library/box-sets?q=beethoven&sort=discs",
    );

    const detail = await libraryClient.getBoxSetDetail!("box-1");
    expect(detail.success).toBe(true);
    expect(detail.data?.discs[0]?.cover).toMatch(/\/cache\/covers\/disc1\.jpg$/);
    expect(detail.data?.works[0]?.tracks?.[0]?.cover).toMatch(/\/cache\/covers\/t1\.jpg$/);
    expect(fetchMock.mock.calls[2]?.[0]).toBe("http://localhost:14558/api/library/box-sets/box-1");

    await libraryClient.setBoxSetOverride!({
      rootDir: "/music/Beethoven 2020",
      action: "rename",
      title: "Beethoven Complete Edition",
    });
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      "http://localhost:14558/api/library/box-sets/override",
    );

    const exported = await libraryClient.exportAlbumSidecar!("alb-1", "Symphony No. 9");
    expect(exported.success).toBe(true);
    expect(exported.data?.version).toBe(1);
    expect(fetchMock.mock.calls[4]?.[0]).toBe(
      "http://localhost:14558/api/library/albums/alb-1/sidecar-export?name=Symphony%20No.%209",
    );

    const sidecar: AtomSidecarMetadata = {
      version: 1,
      tracks: [{ match: { disc: 1, track: 1 }, patch: { composer: "Beethoven" } }],
    };
    const imported = await libraryClient.importAlbumSidecar!("alb-1", sidecar, "Symphony No. 9");
    expect(imported.success).toBe(true);
    expect(imported.data?.matchedTracks).toBe(1);
    expect(fetchMock.mock.calls[5]?.[0]).toBe(
      "http://localhost:14558/api/library/albums/alb-1/sidecar-import?name=Symphony%20No.%209",
    );

    await libraryClient.getAlbums({ collapseBoxSets: true });
    expect(fetchMock.mock.calls[6]?.[0]).toBe(
      "http://localhost:14558/api/library/albums?collapseBoxSets=true",
    );
  });
});

describe("Phase 4 EIO diagnostics & BoxSetDetail UI", () => {
  it("renders lastScanIoErrors alert and expandable failed paths in MetadataRefreshBanner", async () => {
    libraryStoreMockState.getMetadataStatus.mockResolvedValue({
      success: true,
      data: {
        currentVersion: 4,
        totalTracks: 500,
        staleTracks: 12,
        needsRefresh: true,
        lastScanIoErrors: 3,
        lastScanIoErrorSamples: ["/mnt/nas/bad1.flac", "/mnt/nas/bad2.cue"],
      },
    });

    const wrapper = mount(MetadataRefreshBanner, {
      global: {
        plugins: [createTestI18n()],
        stubs: {
          SButton: {
            template: "<button type='button'><slot /><slot name='icon' /></button>",
          },
        },
      },
    });
    await flushPromises();

    expect(wrapper.text()).toContain("上次扫描有 3 个文件因底层磁盘 I/O 错误（EIO）无法读取，已跳过");
    expect(wrapper.text()).not.toContain("/mnt/nas/bad1.flac");

    const toggleBtn = wrapper
      .findAll("button")
      .find((btn) => btn.text().includes("查看异常路径"));
    expect(toggleBtn).toBeDefined();
    await toggleBtn!.trigger("click");

    expect(wrapper.text()).toContain("/mnt/nas/bad1.flac");
    expect(wrapper.text()).toContain("/mnt/nas/bad2.cue");
    wrapper.unmount();
  });

  it("reports insufficient permissions without a disk failure warning", async () => {
    libraryStoreMockState.getMetadataStatus.mockResolvedValue({
      success: true,
      data: {
        currentVersion: 2,
        totalTracks: 734,
        staleTracks: 734,
        needsRefresh: true,
        lastScanPermissionErrors: 734,
        lastScanIoErrorSamples: ["/music/denied.flac"],
      },
    });
    const wrapper = mount(MetadataRefreshBanner, {
      global: { plugins: [createTestI18n()], stubs: { SButton: true } },
    });
    await flushPromises();
    expect(wrapper.text()).toContain("734 次读取因权限不足被拒绝");
    expect(wrapper.text()).toContain("文件读取权限");
    expect(wrapper.text()).not.toContain("EIO");
    wrapper.unmount();
  });

  it("displays structured EIO storage warning in MaterialViewerDialog for text and PDF 503 EIO", async () => {
    folderClientMocks.readText.mockRejectedValueOnce(
      Object.assign(new Error("HTTP 503: EIO"), { status: 503, code: "EIO" }),
    );
    const textMaterial: AlbumMaterialItem = {
      id: "mat-log",
      albumId: "alb-1",
      path: "/mnt/nas/album/rip.log",
      name: "rip.log",
      kind: "rip_log",
      tier: "secondary",
      size: 1024,
      mtime: 1700000000000,
    };

    const wrapper = mount(MaterialViewerDialog, {
      props: {
        open: true,
        materials: [textMaterial],
        initialMaterialId: "mat-log",
      },
      global: {
        plugins: [createTestI18n()],
        stubs: {
          SDialog: { template: "<div><slot /></div>" },
          SButton: {
            template: "<button type='button'><slot /><slot name='icon' /></button>",
          },
          SLoading: true,
          SDivider: true,
        },
      },
    });
    await flushPromises();

    expect(wrapper.text()).toContain("底层存储 I/O 读取失败（EIO）");
    expect(toastMocks.error).not.toHaveBeenCalled();
    wrapper.unmount();

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ code: "EIO", error: "EIO: i/o error" }, 503));
    vi.stubGlobal("fetch", fetchMock);

    const pdfMaterial: AlbumMaterialItem = {
      id: "mat-pdf",
      albumId: "alb-1",
      path: "/mnt/nas/album/booklet.pdf",
      name: "booklet.pdf",
      kind: "booklet_pdf",
      tier: "primary",
      size: 20480,
      mtime: 1700000000000,
    };
    const pdfWrapper = mount(MaterialViewerDialog, {
      props: {
        open: true,
        materials: [pdfMaterial],
        initialMaterialId: "mat-pdf",
      },
      global: {
        plugins: [createTestI18n()],
        stubs: {
          SDialog: { template: "<div><slot /></div>" },
          SButton: {
            template: "<button type='button'><slot /><slot name='icon' /></button>",
          },
          SLoading: true,
          SDivider: true,
        },
      },
    });
    await flushPromises();

    expect(pdfWrapper.text()).toContain("底层存储 I/O 读取失败（EIO）");
    pdfWrapper.unmount();
  });

  it("filters discs and works via cross-disc search and switches views in BoxSetDetail", async () => {
    const sym9Track: Track = {
      id: "local:sym9-m1",
      source: "local",
      title: "I. Allegro ma non troppo",
      artists: [{ name: "Ludwig van Beethoven" }],
      duration: 900_000,
    };
    const detail: BoxSetDetail = {
      boxSet: {
        id: "box-beethoven",
        rootDir: "/music/Beethoven Complete",
        title: "Beethoven 2020 Complete Edition",
        sortTitle: "beethoven 2020 complete edition",
        discCount: 2,
        albumCount: 2,
        trackCount: 8,
        totalDurationMs: 7_200_000,
        formats: ["FLAC"],
        source: "auto-series",
        hasBooklet: true,
      },
      discs: [
        {
          albumId: "alb-cd1",
          title: "Symphonies Nos. 1 & 2",
          discOrder: 1,
          discLabel: "CD 1",
          trackCount: 4,
          durationMs: 3_600_000,
          composerSummary: "Beethoven",
          workCount: 1,
          formats: ["FLAC"],
        },
        {
          albumId: "alb-cd2",
          title: "Symphony No. 9 Choral",
          discOrder: 2,
          discLabel: "CD 2",
          trackCount: 4,
          durationMs: 3_600_000,
          composerSummary: "Beethoven",
          workCount: 1,
          formats: ["FLAC"],
        },
      ],
      works: [
        {
          workId: "wrk-sym1",
          title: "Symphony No. 1 in C major, Op. 21",
          composerId: "cmp-beethoven",
          composerName: "Ludwig van Beethoven",
          catalogNumber: "Op. 21",
          albumId: "alb-cd1",
          albumTitle: "Symphonies Nos. 1 & 2",
          discOrder: 1,
          discLabel: "CD 1",
          trackCount: 4,
          durationMs: 1_800_000,
          trackIds: ["t1"],
        },
        {
          workId: "wrk-sym9",
          title: "Symphony No. 9 in D minor, Op. 125",
          composerId: "cmp-beethoven",
          composerName: "Ludwig van Beethoven",
          catalogNumber: "Op. 125",
          albumId: "alb-cd2",
          albumTitle: "Symphony No. 9 Choral",
          discOrder: 2,
          discLabel: "CD 2",
          trackCount: 4,
          durationMs: 3_600_000,
          trackIds: [sym9Track.id],
          tracks: [sym9Track],
        },
      ],
      materials: [],
    };
    libraryStoreMockState.getBoxSetDetail.mockResolvedValue({ success: true, data: detail });

    const wrapper = mount(BoxSetDetailPage, {
      global: {
        plugins: [createTestI18n()],
        stubs: {
          SButton: {
            props: ["title"],
            template: "<button type='button' :title='title'><slot /><slot name='icon' /></button>",
          },
          SInput: {
            props: ["modelValue"],
            template: "<input :value='modelValue' @input='$emit(\"update:modelValue\", $event.target.value)' />",
          },
          STabs: {
            props: ["modelValue", "tabs"],
            template:
              "<div><button v-for='it in tabs' :key='it.key' type='button' @click='$emit(\"update:modelValue\", it.key)'>{{ it.label }}</button></div>",
          },
          STag: { template: "<span><slot /></span>" },
          SImg: true,
          SDialog: true,
          SLoading: true,
          MaterialViewerDialog: true,
        },
      },
    });
    await flushPromises();

    expect(wrapper.text()).toContain("Symphonies Nos. 1 & 2");
    expect(wrapper.text()).toContain("Symphony No. 9 Choral");

    const searchInput = wrapper.find("input");
    await searchInput.setValue("Op. 125");
    expect(wrapper.text()).toContain("Symphony No. 9 Choral");
    expect(wrapper.text()).not.toContain("Symphonies Nos. 1 & 2");

    const worksTabBtn = wrapper
      .findAll("button")
      .find((btn) => btn.text().includes("跨碟作品索引"));
    expect(worksTabBtn).toBeDefined();
    await worksTabBtn!.trigger("click");

    expect(wrapper.text()).toContain("Symphony No. 9 in D minor, Op. 125");
    const playWorkBtn = wrapper
      .findAll("button")
      .find((btn) => btn.text().includes("播放作品"));
    expect(playWorkBtn).toBeDefined();
    await playWorkBtn!.trigger("click");
    await flushPromises();

    expect(playerMocks.playWork).toHaveBeenCalledTimes(1);
    expect(playerMocks.playWork.mock.calls[0]?.[0]).toEqual([sym9Track]);
    wrapper.unmount();
  });

  it("toasts warning and displays EIO summary in LocalLibrarySettings on scan completion", async () => {
    libraryStoreMockState.getMetadataStatus.mockResolvedValue({
      success: true,
      data: {
        currentVersion: 4,
        totalTracks: 100,
        staleTracks: 2,
        needsRefresh: true,
        lastScanIoErrors: 2,
        lastScanIoErrorSamples: ["/mnt/nas/bad-sector.flac"],
      },
    });

    const wrapper = mount(LocalLibrarySettings, {
      global: {
        plugins: [createTestI18n()],
        stubs: {
          FolderManager: true,
          SButton: { template: "<button type='button'><slot /><slot name='icon' /></button>" },
          SLoading: true,
          IconLucideRefreshCw: true,
          IconLucideAlertTriangle: true,
        },
      },
    });
    await flushPromises();

    expect(scanProgressHandler).not.toBeNull();
    scanProgressHandler?.({
      phase: "done",
      total: 100,
      scanned: 98,
      ioErrorCount: 2,
      ioErrorSamples: ["/mnt/nas/bad-sector.flac"],
    });
    await flushPromises();

    expect(toastMocks.warning).toHaveBeenCalledWith(
      "扫描完成，但检测到 2 个文件底层磁盘 I/O 读取失败 (EIO)，已自动跳过",
    );
    expect(wrapper.text()).toContain("上次扫描检测到 2 个文件底层磁盘 I/O 读取失败（EIO），已跳过");
    wrapper.unmount();
  });
});
