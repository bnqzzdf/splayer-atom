import { afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import type { AlbumMaterialItem } from "@shared/types/library";
import messages from "@/i18n/locales/zh-CN.json";
import MaterialViewerDialog from "./MaterialViewerDialog.vue";

vi.mock("@/core/folderBrowserClient", () => ({
  folderBrowserClient: {
    thumbnailUrl: (p: string) => `/thumb?path=${encodeURIComponent(p)}`,
    materialUrl: (p: string) => `/mat?path=${encodeURIComponent(p)}`,
    readText: vi.fn(),
  },
}));

const createTestI18n = () =>
  createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": messages } });

const mountViewer = async (materials: AlbumMaterialItem[], rootDir?: string) => {
  const wrapper = mount(MaterialViewerDialog, {
    props: { open: true, materials, rootDir },
    global: {
      plugins: [createTestI18n()],
      stubs: {
        SDialog: { template: `<div><slot /></div>` },
        SButton: {
          template: `<button @click="$emit('click', $event)"><slot name="icon" /><slot /></button>`,
        },
        IconBookOpen: true,
        IconChevronDown: true,
        IconChevronLeft: true,
        IconChevronRight: true,
        IconExternalLink: true,
        IconFileText: true,
        IconImage: true,
        IconMaximize2: true,
        IconMinimize2: true,
        IconTriangleAlert: true,
        IconZoomIn: true,
        IconZoomOut: true,
      },
    },
  });
  await flushPromises();
  return wrapper;
};

describe("MaterialViewerDialog subfolder grouping", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("groups sidebar items by subfolder when >=2 directory levels exist", async () => {
    const materials: AlbumMaterialItem[] = [
      {
        id: "m-root",
        albumId: "box1",
        path: "/music/BTHVN/cover.jpg",
        name: "cover.jpg",
        kind: "scan_image",
        tier: "primary",
        size: 1000,
        mtime: 1,
      },
      {
        id: "m-art",
        albumId: "box1",
        path: "/music/BTHVN/art/12 disc index 1.jpg",
        name: "12 disc index 1.jpg",
        kind: "scan_image",
        tier: "primary",
        size: 1000,
        mtime: 1,
      },
      {
        id: "m-vol",
        albumId: "box1",
        path: "/music/BTHVN/art/volumes/4837652 symphonies.jpg",
        name: "4837652 symphonies.jpg",
        kind: "scan_image",
        tier: "primary",
        size: 1000,
        mtime: 1,
      },
    ];

    const wrapper = await mountViewer(materials, "/music/BTHVN");
    const headers = wrapper.findAll('[data-testid="material-group-header"]');
    expect(headers.map((h) => h.text())).toEqual([
      "根目录 (1)",
      "art (1)",
      "art / volumes (1)",
    ]);
    expect(wrapper.findAll('[data-testid="material-sidebar-item"]').length).toBe(3);

    await headers[1]!.trigger("click");
    expect(wrapper.findAll('[data-testid="material-sidebar-item"]').length).toBe(2);
    wrapper.unmount();
  });

  it("keeps flat list without group headers when all files live in one folder", async () => {
    const materials: AlbumMaterialItem[] = [
      {
        id: "a1",
        albumId: "alb1",
        path: "/music/Album/cover.jpg",
        name: "cover.jpg",
        kind: "scan_image",
        tier: "primary",
        size: 1000,
        mtime: 1,
      },
      {
        id: "a2",
        albumId: "alb1",
        path: "/music/Album/back.jpg",
        name: "back.jpg",
        kind: "scan_image",
        tier: "primary",
        size: 1000,
        mtime: 1,
      },
    ];

    const wrapper = await mountViewer(materials, "/music/Album");
    expect(wrapper.findAll('[data-testid="material-group-header"]').length).toBe(0);
    expect(wrapper.findAll('[data-testid="material-sidebar-item"]').length).toBe(2);
    wrapper.unmount();
  });
});
