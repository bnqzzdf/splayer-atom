<script setup lang="ts">
import type { AlbumMaterialItem, AlbumMaterialKind } from "@shared/types/library";
import { folderBrowserClient } from "@/core/folderBrowserClient";
import { toast } from "@/composables/useToast";
import { formatFileSize } from "@/utils/format";
import IconBookOpen from "~icons/lucide/book-open";
import IconChevronDown from "~icons/lucide/chevron-down";
import IconChevronLeft from "~icons/lucide/chevron-left";
import IconChevronRight from "~icons/lucide/chevron-right";
import IconExternalLink from "~icons/lucide/external-link";
import IconFileText from "~icons/lucide/file-text";
import IconImage from "~icons/lucide/image";
import IconMaximize2 from "~icons/lucide/maximize-2";
import IconMinimize2 from "~icons/lucide/minimize-2";
import IconTriangleAlert from "~icons/lucide/triangle-alert";
import IconZoomIn from "~icons/lucide/zoom-in";
import IconZoomOut from "~icons/lucide/zoom-out";

const props = withDefaults(
  defineProps<{
    open: boolean;
    materials: AlbumMaterialItem[];
    initialMaterialId?: string | null;
    title?: string;
    cover?: boolean;
  }>(),
  {
    initialMaterialId: null,
    title: undefined,
    cover: false,
  },
);

const emit = defineEmits<{
  "update:open": [value: boolean];
}>();

const { t } = useI18n();

const primaryMaterials = computed(() =>
  props.materials.filter((item) => item.tier === "primary"),
);
const secondaryMaterials = computed(() =>
  props.materials.filter((item) => item.tier === "secondary"),
);
const scanImages = computed(() =>
  props.materials.filter((item) => item.kind === "scan_image"),
);

const activeId = ref<string | null>(null);
const secondaryExpanded = ref(false);
const viewerStageRef = ref<HTMLElement | null>(null);
const textViewerRef = ref<HTMLElement | null>(null);
const { isFullscreen, toggle: toggleFullscreen } = useFullscreen(viewerStageRef);

const pdfZoom = ref(100);
const imageZoomed = ref(false);
const textContent = ref("");
const textTruncated = ref(false);
const textLoading = ref(false);
const ioError = ref(false);
const mediaLoadFailed = ref(false);
const textScrollMap = new Map<string, number>();
let textLoadSeq = 0;
let mediaProbeSeq = 0;

const isDiskIoError = (error: unknown): boolean => {
  if (!error) return false;
  if (typeof error === "object") {
    const record = error as { code?: unknown; status?: unknown; message?: unknown };
    if (record.code === "EIO" || record.status === 503) return true;
    if (typeof record.message === "string" && /\bEIO\b|i\/o error|HTTP 503/i.test(record.message)) {
      return true;
    }
  }
  return typeof error === "string" && /\bEIO\b|i\/o error|HTTP 503/i.test(error);
};

const probeBinaryMaterialForEio = async (url: string, seq: number): Promise<boolean> => {
  if (!url || typeof fetch !== "function") return false;
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Range: "bytes=0-0" },
    });
    if (seq !== mediaProbeSeq) return false;
    if (response.status === 503) {
      const payload = (await response.json().catch(() => null)) as { code?: string; error?: string } | null;
      if (!payload || payload.code === "EIO" || isDiskIoError(payload.error)) {
        ioError.value = true;
        return true;
      }
    }
  } catch {
    // 仅用于探测 503 EIO 诊断，网络不可达时保持默认媒体渲染行为
  }
  return false;
};

const handleImageError = async (): Promise<void> => {
  const url = materialUrl.value;
  const seq = ++mediaProbeSeq;
  mediaLoadFailed.value = true;
  await probeBinaryMaterialForEio(url, seq);
};

const activeMaterial = computed<AlbumMaterialItem | null>(() => {
  if (!props.materials.length) return null;
  if (activeId.value) {
    const matched = props.materials.find(
      (item) => item.id === activeId.value || item.path === activeId.value,
    );
    if (matched) return matched;
  }
  return primaryMaterials.value[0] ?? secondaryMaterials.value[0] ?? props.materials[0] ?? null;
});

const activeScanIndex = computed(() => {
  const current = activeMaterial.value;
  if (!current || current.kind !== "scan_image") return -1;
  return scanImages.value.findIndex((item) => item.id === current.id);
});

const isTextKind = (kind: AlbumMaterialKind): boolean =>
  kind === "liner_text" || kind === "rip_log" || kind === "cue_sheet";

const kindLabel = (kind: AlbumMaterialKind): string => {
  switch (kind) {
    case "booklet_pdf":
      return t("classical.materials.booklet");
    case "scan_image":
      return t("classical.materials.scan");
    case "liner_text":
      return t("classical.materials.linerText");
    case "rip_log":
      return t("classical.materials.ripLog");
    case "cue_sheet":
      return t("classical.materials.cueSheet");
  }
};

const materialUrl = computed(() =>
  activeMaterial.value ? folderBrowserClient.materialUrl(activeMaterial.value.path) : "",
);

const hasThumbnail = (item: AlbumMaterialItem): boolean =>
  item.kind === "scan_image" && !item.path.toLowerCase().endsWith(".gif");

const saveTextScroll = (): void => {
  const current = activeMaterial.value;
  if (!current || !isTextKind(current.kind) || !textViewerRef.value) return;
  textScrollMap.set(current.path, textViewerRef.value.scrollTop);
};

const loadTextMaterial = async (item: AlbumMaterialItem): Promise<void> => {
  const seq = ++textLoadSeq;
  textContent.value = "";
  textTruncated.value = false;
  ioError.value = false;
  textLoading.value = true;
  try {
    const result = await folderBrowserClient.readText(item.path);
    if (seq !== textLoadSeq) return;
    textContent.value = result.text;
    textTruncated.value = result.truncated;
    await nextTick();
    if (seq !== textLoadSeq) return;
    const saved = textScrollMap.get(item.path);
    if (saved && textViewerRef.value) textViewerRef.value.scrollTo({ top: saved });
  } catch (error) {
    if (seq !== textLoadSeq) return;
    if (isDiskIoError(error)) {
      ioError.value = true;
    } else {
      toast.error(t("folder.materialLoadFailed"));
    }
  } finally {
    if (seq === textLoadSeq) textLoading.value = false;
  }
};

const selectMaterial = (item: AlbumMaterialItem): void => {
  if (activeMaterial.value?.id === item.id) return;
  saveTextScroll();
  activeId.value = item.id;
  imageZoomed.value = false;
  if (item.tier === "secondary") secondaryExpanded.value = true;
};

const stepScanImage = (delta: number): void => {
  const idx = activeScanIndex.value;
  if (idx < 0 || scanImages.value.length <= 1) return;
  const next = (idx + delta + scanImages.value.length) % scanImages.value.length;
  const target = scanImages.value[next];
  if (target) selectMaterial(target);
};

const syncInitialSelection = (): void => {
  const requested = props.initialMaterialId;
  const matched = requested
    ? props.materials.find((item) => item.id === requested || item.path === requested)
    : undefined;
  const chosen = matched ?? primaryMaterials.value[0] ?? secondaryMaterials.value[0] ?? null;
  activeId.value = chosen?.id ?? null;
  secondaryExpanded.value = chosen?.tier === "secondary" || primaryMaterials.value.length === 0;
  pdfZoom.value = 100;
  imageZoomed.value = false;
};

watch(
  () => [props.open, props.initialMaterialId] as const,
  ([open]) => {
    if (open) {
      syncInitialSelection();
    } else {
      saveTextScroll();
      textLoadSeq++;
    }
  },
  { immediate: true },
);

watch(
  () => props.materials,
  (list) => {
    if (!props.open) return;
    if (!activeId.value || !list.some((item) => item.id === activeId.value)) {
      syncInitialSelection();
    }
  },
);

watch(
  [() => props.open, activeMaterial],
  ([open, item]) => {
    ioError.value = false;
    mediaLoadFailed.value = false;
    mediaProbeSeq++;
    if (!open || !item) return;
    if (isTextKind(item.kind)) {
      void loadTextMaterial(item);
    } else if (item.kind === "booklet_pdf") {
      void probeBinaryMaterialForEio(folderBrowserClient.materialUrl(item.path), mediaProbeSeq);
    }
  },
  { immediate: true },
);

useEventListener(window, "keydown", (event: KeyboardEvent) => {
  if (!props.open) return;
  if (activeMaterial.value?.kind !== "scan_image" || scanImages.value.length <= 1) return;
  const target = event.target as HTMLElement | null;
  if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    stepScanImage(-1);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    stepScanImage(1);
  }
});

const dialogTitle = computed(
  () => props.title || activeMaterial.value?.name || t("classical.materials.title"),
);

const dialogDescription = computed(() => {
  const current = activeMaterial.value;
  if (!current) return undefined;
  return `${current.name} · ${kindLabel(current.kind)} · ${formatFileSize(current.size)}`;
});

const showSidebar = computed(() => props.materials.length > 1);
</script>

<template>
  <SDialog
    :open="open"
    :title="dialogTitle"
    :description="dialogDescription"
    :cover="cover"
    width="min(1120px, calc(100vw - 24px))"
    height="min(82vh, 840px)"
    destroy-on-close
    @update:open="emit('update:open', $event)"
  >
    <div
      v-if="activeMaterial"
      ref="viewerStageRef"
      class="flex h-full min-h-0 flex-col md:flex-row bg-surface-alt"
      :class="cover ? 'bg-transparent' : ''"
    >
      <aside
        v-if="showSidebar"
        class="shrink-0 flex flex-col border-0 border-b md:border-b-0 md:border-r border-solid border-outline-variant/25 md:w-64 max-h-44 md:max-h-none overflow-y-auto p-3 gap-3"
      >
        <section v-if="primaryMaterials.length > 0" class="flex flex-col gap-1">
          <div class="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant/65">
            {{ t("classical.materials.primarySection") }} ({{ primaryMaterials.length }})
          </div>
          <button
            v-for="item in primaryMaterials"
            :key="item.id"
            type="button"
            class="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors"
            :class="
              activeMaterial.id === item.id
                ? 'bg-primary/14 text-primary font-medium'
                : 'text-on-surface hover:bg-on-surface/6'
            "
            :title="item.name"
            @click="selectMaterial(item)"
          >
            <img
              v-if="hasThumbnail(item)"
              :src="folderBrowserClient.thumbnailUrl(item.path)"
              :alt="item.name"
              class="size-9 shrink-0 rounded object-cover bg-on-surface/6"
              loading="lazy"
            />
            <div
              v-else
              class="flex size-9 shrink-0 items-center justify-center rounded bg-primary/10 text-primary"
            >
              <IconBookOpen v-if="item.kind === 'booklet_pdf'" class="size-4.5" />
              <IconImage v-else class="size-4.5" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="truncate text-xs leading-snug">{{ item.name }}</div>
              <div class="truncate text-[11px] text-on-surface-variant/55">
                {{ kindLabel(item.kind) }} · {{ formatFileSize(item.size) }}
              </div>
            </div>
          </button>
        </section>

        <section v-if="secondaryMaterials.length > 0" class="flex flex-col gap-1">
          <button
            type="button"
            class="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] font-semibold text-on-surface-variant/60 transition-colors hover:bg-on-surface/5 hover:text-on-surface"
            @click="secondaryExpanded = !secondaryExpanded"
          >
            <span class="truncate">
              {{ t("classical.materials.secondarySection") }} ({{ secondaryMaterials.length }})
            </span>
            <IconChevronDown
              class="size-3.5 shrink-0 transition-transform duration-200"
              :class="secondaryExpanded ? '' : '-rotate-90'"
            />
          </button>
          <div v-if="secondaryExpanded" class="flex flex-col gap-1">
            <button
              v-for="item in secondaryMaterials"
              :key="item.id"
              type="button"
              class="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors"
              :class="
                activeMaterial.id === item.id
                  ? 'bg-primary/14 text-primary font-medium'
                  : 'text-on-surface-variant hover:bg-on-surface/6 hover:text-on-surface'
              "
              :title="item.name"
              @click="selectMaterial(item)"
            >
              <IconFileText class="size-4 shrink-0 opacity-70" />
              <div class="min-w-0 flex-1">
                <div class="truncate text-xs leading-snug">{{ item.name }}</div>
                <div class="truncate text-[11px] opacity-60">
                  {{ kindLabel(item.kind) }} · {{ formatFileSize(item.size) }}
                </div>
              </div>
            </button>
          </div>
        </section>
      </aside>

      <div class="flex min-h-0 min-w-0 flex-1 flex-col p-3 sm:p-4">
        <div
          v-if="activeMaterial.kind === 'booklet_pdf'"
          class="flex h-full min-h-0 flex-col gap-2"
        >
          <div class="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <span class="truncate text-xs text-on-surface-variant/70">
              {{ activeMaterial.name }}
            </span>
            <div class="flex items-center gap-1.5">
              <SButton
                variant="secondary"
                circle
                size="small"
                :disabled="pdfZoom <= 75"
                :title="t('classical.materials.zoom')"
                @click="pdfZoom = Math.max(75, pdfZoom - 25)"
              >
                <template #icon><IconZoomOut /></template>
              </SButton>
              <button
                type="button"
                class="min-w-12 rounded-md px-1.5 py-1 text-center text-xs tabular-nums text-on-surface-variant hover:bg-on-surface/8"
                @click="pdfZoom = 100"
              >
                {{ pdfZoom }}%
              </button>
              <SButton
                variant="secondary"
                circle
                size="small"
                :disabled="pdfZoom >= 200"
                :title="t('classical.materials.zoom')"
                @click="pdfZoom = Math.min(200, pdfZoom + 25)"
              >
                <template #icon><IconZoomIn /></template>
              </SButton>
              <SDivider vertical class="mx-1 h-4" />
              <SButton variant="secondary" circle size="small" @click="toggleFullscreen">
                <template #icon>
                  <IconMinimize2 v-if="isFullscreen" />
                  <IconMaximize2 v-else />
                </template>
              </SButton>
              <a
                :href="materialUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 rounded-full bg-on-surface/8 px-2.5 py-1 text-xs text-on-surface no-underline transition-colors hover:bg-on-surface/14"
              >
                <IconExternalLink class="size-3.5" />
                <span class="hidden sm:inline">{{ t("classical.materials.openNewTab") }}</span>
              </a>
            </div>
          </div>

          <!-- 固定按 path 作为 key，缩放时只调整容器宽度，避免浏览器重挂载并重载 PDF iframe -->
          <div
            v-if="ioError"
            role="alert"
            class="flex min-h-0 flex-1 items-center justify-center rounded-lg border border-solid border-amber-500/35 bg-amber-500/10 p-6"
          >
            <div class="max-w-md text-center">
              <IconTriangleAlert class="mx-auto mb-3 size-10 text-amber-500" />
              <div class="text-sm font-semibold text-on-surface">
                {{ t("classical.ioError.materialTitle") }}
              </div>
              <p class="mt-2 text-xs leading-relaxed text-on-surface-variant">
                {{ t("classical.ioError.materialDescription") }}
              </p>
              <div class="mt-3 break-all rounded-md bg-on-surface/6 px-2.5 py-1.5 font-mono text-[11px] text-on-surface-variant/80">
                {{ activeMaterial.path }}
              </div>
            </div>
          </div>
          <div v-else class="min-h-0 flex-1 overflow-auto rounded-lg bg-black/5">
            <div
              class="h-full min-h-full"
              :style="{ width: pdfZoom === 100 ? '100%' : `${pdfZoom}%` }"
            >
              <iframe
                :key="activeMaterial.path"
                :src="materialUrl"
                :title="activeMaterial.name"
                class="h-full w-full border-0 rounded-lg"
              />
            </div>
          </div>
        </div>

        <div
          v-else-if="activeMaterial.kind === 'scan_image'"
          class="flex h-full min-h-0 flex-col gap-2"
        >
          <div class="flex shrink-0 items-center justify-between gap-2">
            <span class="truncate text-xs text-on-surface-variant/70">
              {{ activeMaterial.name }}
              <template v-if="scanImages.length > 1">
                · {{ activeScanIndex + 1 }} / {{ scanImages.length }}
              </template>
            </span>
            <div class="flex items-center gap-1.5">
              <SButton
                variant="secondary"
                size="small"
                round
                @click="imageZoomed = !imageZoomed"
              >
                <template #icon>
                  <IconZoomOut v-if="imageZoomed" />
                  <IconZoomIn v-else />
                </template>
                {{ imageZoomed ? t("classical.materials.fitToScreen") : t("classical.materials.zoom") }}
              </SButton>
              <SButton variant="secondary" circle size="small" @click="toggleFullscreen">
                <template #icon>
                  <IconMinimize2 v-if="isFullscreen" />
                  <IconMaximize2 v-else />
                </template>
              </SButton>
            </div>
          </div>

          <div
            class="relative flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-lg bg-black/8"
          >
            <SButton
              v-if="scanImages.length > 1"
              variant="secondary"
              circle
              class="absolute left-3 z-10"
              @click="stepScanImage(-1)"
            >
              <template #icon><IconChevronLeft /></template>
            </SButton>
            <div
              v-if="ioError"
              role="alert"
              class="max-w-md rounded-xl border border-solid border-amber-500/35 bg-amber-500/10 p-6 text-center"
            >
              <IconTriangleAlert class="mx-auto mb-3 size-10 text-amber-500" />
              <div class="text-sm font-semibold text-on-surface">
                {{ t("classical.ioError.materialTitle") }}
              </div>
              <p class="mt-2 text-xs leading-relaxed text-on-surface-variant">
                {{ t("classical.ioError.materialDescription") }}
              </p>
              <div class="mt-3 break-all rounded-md bg-on-surface/6 px-2.5 py-1.5 font-mono text-[11px] text-on-surface-variant/80">
                {{ activeMaterial.path }}
              </div>
            </div>
            <img
              v-else
              :src="materialUrl"
              :alt="activeMaterial.name"
              class="transition-transform duration-200"
              :class="
                imageZoomed
                  ? 'max-h-none max-w-none cursor-zoom-out'
                  : 'max-h-full max-w-full cursor-zoom-in object-contain'
              "
              @click="imageZoomed = !imageZoomed"
              @error="handleImageError"
            />
            <SButton
              v-if="scanImages.length > 1"
              variant="secondary"
              circle
              class="absolute right-3 z-10"
              @click="stepScanImage(1)"
            >
              <template #icon><IconChevronRight /></template>
            </SButton>
          </div>

          <div
            v-if="scanImages.length > 1"
            class="flex shrink-0 items-center gap-2 overflow-x-auto pt-1 pb-0.5"
          >
            <button
              v-for="img in scanImages"
              :key="img.id"
              type="button"
              class="relative size-14 shrink-0 overflow-hidden rounded-lg border-2 border-solid transition-all"
              :class="
                activeMaterial.id === img.id
                  ? 'border-primary ring-2 ring-primary/25'
                  : 'border-transparent opacity-65 hover:opacity-100'
              "
              :title="img.name"
              @click="selectMaterial(img)"
            >
              <img
                :src="
                  hasThumbnail(img)
                    ? folderBrowserClient.thumbnailUrl(img.path)
                    : folderBrowserClient.materialUrl(img.path)
                "
                :alt="img.name"
                class="size-full object-cover"
                loading="lazy"
              />
            </button>
          </div>
        </div>

        <div v-else class="flex h-full min-h-0 flex-col gap-2">
          <div class="flex shrink-0 items-center justify-between gap-2">
            <span class="truncate text-xs text-on-surface-variant/70">
              {{ activeMaterial.name }}
            </span>
            <span v-if="textTruncated" class="text-xs text-amber-600 dark:text-amber-400">
              {{ t("folder.textTruncated", { size: formatFileSize(activeMaterial.size) }) }}
            </span>
          </div>
          <div
            ref="textViewerRef"
            class="min-h-0 flex-1 overflow-auto rounded-lg bg-on-surface/5 p-4"
          >
            <div v-if="textLoading" class="flex h-full items-center justify-center">
              <SLoading class="size-6 text-primary/70" />
            </div>
            <div
              v-else-if="ioError"
              role="alert"
              class="flex h-full items-center justify-center p-4"
            >
              <div class="max-w-md rounded-xl border border-solid border-amber-500/35 bg-amber-500/10 p-5 text-center">
                <IconTriangleAlert class="mx-auto mb-2.5 size-9 text-amber-500" />
                <div class="text-sm font-semibold text-on-surface">
                  {{ t("classical.ioError.materialTitle") }}
                </div>
                <p class="mt-1.5 text-xs leading-relaxed text-on-surface-variant">
                  {{ t("classical.ioError.materialDescription") }}
                </p>
                <div class="mt-2.5 break-all rounded-md bg-on-surface/6 px-2.5 py-1.5 font-mono text-[11px] text-on-surface-variant/80">
                  {{ activeMaterial.path }}
                </div>
              </div>
            </div>
            <pre v-else class="m-0 whitespace-pre-wrap break-words font-mono text-xs leading-5">{{
              textContent
            }}</pre>
          </div>
        </div>
      </div>
    </div>

    <div
      v-else
      class="flex h-full min-h-56 items-center justify-center text-sm text-on-surface-variant/50"
    >
      {{ t("classical.materials.empty") }}
    </div>
  </SDialog>
</template>
