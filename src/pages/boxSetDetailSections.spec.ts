import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import type { BoxSetDetail } from "@shared/types/library";
import messages from "@/i18n/locales/zh-CN.json";
import BoxSetDetailPage from "./BoxSetDetail.vue";

const mocks = vi.hoisted(() => ({
  getBoxSetDetail: vi.fn(),
  routerPush: vi.fn(),
  routerReplace: vi.fn(),
}));

vi.mock("vue-router", async () => {
  const actual = await vi.importActual<typeof import("vue-router")>("vue-router");
  return {
    ...actual,
    useRoute: () => ({ params: { id: "box_bthvn_2020" } }),
    useRouter: () => ({ push: mocks.routerPush, replace: mocks.routerReplace }),
  };
});

vi.mock("@/stores/library", () => ({
  useLibraryStore: () => ({
    revision: 1,
    getBoxSetDetail: mocks.getBoxSetDetail,
    setBoxSetOverride: vi.fn(),
  }),
}));

vi.mock("@/composables/useFloatingPlayerBar", () => ({
  useFloatingPlayerBar: () => ({ isFloatingBar: false }),
}));

vi.mock("@/core/player", () => ({
  playWork: vi.fn(),
}));

const sampleDetail: BoxSetDetail = {
  boxSet: {
    id: "box_bthvn_2020",
    rootDir: "/music/BTHVN2020",
    title: "BTHVN 2020 (118 CD)",
    sortTitle: "bthvn 2020",
    discCount: 3,
    albumCount: 3,
    trackCount: 15,
    totalDurationMs: 7_200_000,
    formats: ["FLAC"],
    source: "manual",
  },
  discs: [
    {
      albumId: "alb-1",
      title: "Symphonies 1 & 2",
      discOrder: 1,
      discLabel: "CD 001",
      sectionTitle: "Orchestral Music",
      sectionOrder: 1,
      trackCount: 8,
      durationMs: 3_600_000,
      workCount: 2,
      formats: ["FLAC"],
    },
    {
      albumId: "alb-2",
      title: "Ritterballett",
      discOrder: 24,
      discLabel: "CD 024",
      sectionTitle: "Music for the Stage",
      sectionOrder: 2,
      trackCount: 5,
      durationMs: 2_400_000,
      workCount: 1,
      formats: ["FLAC"],
    },
    {
      albumId: "alb-3",
      title: "Piano Sonatas 1-3",
      discOrder: 32,
      discLabel: "CD 032",
      sectionTitle: "Keyboard Music",
      sectionOrder: 3,
      trackCount: 2,
      durationMs: 1_200_000,
      workCount: 1,
      formats: ["FLAC"],
    },
  ],
  works: [
    {
      workId: "wk-1",
      title: "Symphony No. 1, Op. 21",
      composerName: "Beethoven",
      albumId: "alb-1",
      albumTitle: "Symphonies 1 & 2",
      discOrder: 1,
      discLabel: "CD 001",
      sectionTitle: "Orchestral Music",
      trackCount: 4,
      durationMs: 1_600_000,
      trackIds: ["t1"],
    },
    {
      workId: "wk-2",
      title: "The Creatures of Prometheus, Op. 43",
      composerName: "Beethoven",
      albumId: "alb-2",
      albumTitle: "Ritterballett",
      discOrder: 24,
      discLabel: "CD 024",
      sectionTitle: "Music for the Stage",
      trackCount: 5,
      durationMs: 2_400_000,
      trackIds: ["t2"],
    },
  ],
  materials: [],
};

const createTestI18n = () =>
  createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": messages } });

const mountPage = async () => {
  const wrapper = mount(BoxSetDetailPage, {
    global: {
      plugins: [createPinia(), createTestI18n()],
      stubs: {
        STabs: {
          props: ["modelValue", "tabs"],
          emits: ["update:modelValue"],
          template: `<div><button v-for="t in tabs" :key="t.key" :data-testid="'tab-' + t.key" @click="$emit('update:modelValue', t.key)">{{ t.label }}</button></div>`,
        },
        SButton: {
          template: "<button v-bind='$attrs' @click='$emit(\"click\", $event)'><slot name='icon' /><slot /></button>",
        },
        SInput: true,
        SImg: true,
        STag: { template: "<span><slot /></span>" },
        SDialog: true,
        SLoading: true,
        MaterialViewerDialog: true,
        IconBookOpen: true,
        IconChevronDown: true,
        IconDisc3: true,
        IconLayers: true,
        IconListEnd: true,
        IconListMusic: true,
        IconPackage: true,
        IconPencil: true,
        IconPlay: true,
        IconRefreshCw: true,
        IconSearch: true,
        IconTriangleAlert: true,
        IconUngroup: true,
      },
    },
  });
  await flushPromises();
  return wrapper;
};

describe("BoxSetDetail official section grouping and filtering", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.getBoxSetDetail.mockResolvedValue({ success: true, data: sampleDetail });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("renders section filter pills, supports collapsible section headers, and syncs with works tab", async () => {
    const wrapper = await mountPage();

    const pillBar = wrapper.find('[data-testid="boxset-section-pills"]');
    expect(pillBar.exists()).toBe(true);
    expect(pillBar.text()).toContain("Orchestral Music");
    expect(pillBar.text()).toContain("Music for the Stage");
    expect(pillBar.text()).toContain("Keyboard Music");

    expect(wrapper.findAll('[data-testid="boxset-disc-card"]').length).toBe(3);

    await wrapper.find('[data-testid="boxset-section-toggle-Orchestral Music"]').trigger("click");
    expect(wrapper.findAll('[data-testid="boxset-disc-card"]').length).toBe(2);

    await wrapper.find('[data-testid="boxset-section-pill-Music for the Stage"]').trigger("click");
    const scopedCards = wrapper.findAll('[data-testid="boxset-disc-card"]');
    expect(scopedCards.length).toBe(1);
    expect(scopedCards[0]!.text()).toContain("Ritterballett");

    await wrapper.find('[data-testid="tab-works"]').trigger("click");
    expect(wrapper.text()).toContain("The Creatures of Prometheus, Op. 43");
    expect(wrapper.text()).not.toContain("Symphony No. 1, Op. 21");

    wrapper.unmount();
  });
});
