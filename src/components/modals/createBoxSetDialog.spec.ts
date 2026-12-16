import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import type { AlbumSummary, BoxSetSummary } from "@shared/types/library";
import messages from "@/i18n/locales/zh-CN.json";
import CreateBoxSetDialog from "./CreateBoxSetDialog.vue";

const mocks = vi.hoisted(() => ({
  getBoxSets: vi.fn(),
  getAlbumList: vi.fn(),
  loadScanDirs: vi.fn().mockResolvedValue(undefined),
  setBoxSetOverride: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@/stores/library", () => ({
  useLibraryStore: () => ({
    revision: 1,
    scanDirs: ["/mnt/fnos-musics"],
    getBoxSets: mocks.getBoxSets,
    getAlbumList: mocks.getAlbumList,
    loadScanDirs: mocks.loadScanDirs,
    setBoxSetOverride: mocks.setBoxSetOverride,
  }),
}));

vi.mock("@/composables/useToast", () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
  },
}));

const sampleAlbums: AlbumSummary[] = [
  {
    id: "alb-1",
    name: "Beethoven Sonatas Vol. 1",
    artist: "Maurizio Pollini",
    trackCount: 10,
    addedAt: 1,
    year: 1995,
  },
  {
    id: "alb-2",
    name: "Beethoven Sonatas Vol. 2",
    artist: "Maurizio Pollini",
    trackCount: 9,
    addedAt: 2,
    year: 1996,
  },
];

const createdBoxSet: BoxSetSummary = {
  id: "box_manual_1",
  rootDir: "/mnt/fnos-musics/Classical/Pollini Beethoven",
  title: "Pollini Beethoven",
  sortTitle: "pollini beethoven",
  discCount: 2,
  albumCount: 2,
  trackCount: 19,
  totalDurationMs: 6_000_000,
  formats: ["FLAC"],
  source: "manual",
};

const createTestI18n = () =>
  createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": messages } });

const mountDialog = async (props: {
  open: boolean;
  initialMode?: "folder" | "albums";
  initialFolderPath?: string;
}) => {
  const wrapper = mount(CreateBoxSetDialog, {
    props,
    global: {
      plugins: [createPinia(), createTestI18n()],
      stubs: {
        SDialog: {
          props: ["open", "title"],
          template: `<div v-if="open" data-testid="create-boxset-dialog"><slot /></div>`,
        },
        STabs: {
          props: ["modelValue", "tabs"],
          emits: ["update:modelValue"],
          template: `<div data-testid="boxset-mode-tabs">
            <button v-for="t in tabs" :key="t.key" :data-mode="t.key" @click="$emit('update:modelValue', t.key)">{{ t.label }}</button>
          </div>`,
        },
        SInput: {
          props: ["modelValue", "placeholder"],
          emits: ["update:modelValue"],
          template: `<input v-bind="$attrs" :value="modelValue" :placeholder="placeholder" @input="$emit('update:modelValue', $event.target.value)" />`,
        },
        SButton: {
          props: ["disabled", "loading"],
          template: `<button v-bind="$attrs" :disabled="disabled" @click="$emit('click', $event)"><slot name="icon" /><slot /></button>`,
        },
        SImg: true,
        STag: true,
        SLoading: true,
        CoreDirectoryPicker: true,
        IconCheck: true,
        IconDisc3: true,
        IconFolderOpen: true,
        IconSearch: true,
      },
    },
  });
  await flushPromises();
  return wrapper;
};

describe("CreateBoxSetDialog", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.getBoxSets.mockResolvedValue({ success: true, data: [] });
    mocks.getAlbumList.mockResolvedValue({ success: true, data: sampleAlbums });
    mocks.setBoxSetOverride.mockResolvedValue({ success: true, data: [createdBoxSet] });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("pre-fills title from initialFolderPath and submits folder include override", async () => {
    const wrapper = await mountDialog({
      open: true,
      initialMode: "folder",
      initialFolderPath: "/mnt/fnos-musics/Classical/Pollini Beethoven",
    });

    const titleInput = wrapper.find('[data-testid="boxset-title-input"]');
    expect((titleInput.element as HTMLInputElement).value).toBe("Pollini Beethoven");

    await wrapper.find('[data-testid="boxset-submit-btn"]').trigger("click");
    await flushPromises();

    expect(mocks.setBoxSetOverride).toHaveBeenCalledWith({
      action: "include",
      rootDir: "/mnt/fnos-musics/Classical/Pollini Beethoven",
      title: "Pollini Beethoven",
    });
    expect(wrapper.emitted("created")?.[0]?.[0]).toEqual(createdBoxSet);
    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
    wrapper.unmount();
  });

  it("supports selecting albums and enforces non-empty title in albums mode", async () => {
    const wrapper = await mountDialog({ open: true, initialMode: "albums" });

    const submitBtn = wrapper.find('[data-testid="boxset-submit-btn"]');
    expect((submitBtn.element as HTMLButtonElement).disabled).toBe(true);

    await wrapper.find('[data-testid="boxset-album-option-alb-1"]').trigger("click");
    await wrapper.find('[data-testid="boxset-album-option-alb-2"]').trigger("click");
    expect((submitBtn.element as HTMLButtonElement).disabled).toBe(true);

    await wrapper.find('[data-testid="boxset-title-input"]').setValue("Pollini Cycle");
    expect((submitBtn.element as HTMLButtonElement).disabled).toBe(false);

    await submitBtn.trigger("click");
    await flushPromises();

    expect(mocks.setBoxSetOverride).toHaveBeenCalledWith({
      action: "include",
      albumIds: ["alb-1", "alb-2"],
      title: "Pollini Cycle",
    });
    wrapper.unmount();
  });

  it("shows localized error toast and keeps dialog open when folder has no scanned albums", async () => {
    mocks.setBoxSetOverride.mockResolvedValue({
      success: false,
      error: "box_set_no_matching_albums",
    });

    const wrapper = await mountDialog({
      open: true,
      initialMode: "folder",
      initialFolderPath: "/mnt/fnos-musics/EmptyFolder",
    });

    await wrapper.find('[data-testid="boxset-submit-btn"]').trigger("click");
    await flushPromises();

    expect(mocks.toastError).toHaveBeenCalledWith(
      "所选文件夹下未找到已扫描的专辑，请先扫描或选择包含专辑的目录",
    );
    expect(wrapper.emitted("update:open")).toBeUndefined();
    wrapper.unmount();
  });
});
