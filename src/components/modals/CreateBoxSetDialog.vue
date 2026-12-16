<script setup lang="ts">
import type {
  AlbumSummary,
  BoxSetOverrideRequest,
  BoxSetSummary,
} from "@shared/types/library";
import { useLibraryStore } from "@/stores/library";
import { toast } from "@/composables/useToast";
import CoreDirectoryPicker from "@/web/CoreDirectoryPicker.vue";
import IconCheck from "~icons/lucide/check";
import IconDisc3 from "~icons/lucide/disc-3";
import IconFolderOpen from "~icons/lucide/folder-open";
import IconSearch from "~icons/lucide/search";

type CreateBoxSetMode = "folder" | "albums";

const props = withDefaults(
  defineProps<{
    open: boolean;
    initialMode?: CreateBoxSetMode;
    initialFolderPath?: string;
  }>(),
  {
    initialMode: "folder",
    initialFolderPath: "",
  },
);

const emit = defineEmits<{
  "update:open": [value: boolean];
  created: [boxSet: BoxSetSummary | null];
}>();

const { t } = useI18n();
const libraryStore = useLibraryStore();

const mode = ref<CreateBoxSetMode>("folder");
const folderPath = ref("");
const title = ref("");
const autoTitleFromFolder = ref("");
const pickerOpen = ref(false);
const submitting = ref(false);

const albums = shallowRef<AlbumSummary[]>([]);
const albumsLoading = ref(false);
const albumQuery = ref("");
const selectedAlbumIds = ref<Set<string>>(new Set());
let loadedAlbumsRevision = -1;

const basenameOf = (dirPath: string): string => {
  const parts = dirPath.trim().replace(/[\\/]+$/, "").split(/[/\\]/).filter(Boolean);
  return parts.pop() ?? "";
};

const normalizePath = (dirPath: string): string =>
  dirPath.trim().replace(/[\\/]+$/, "").replace(/\\/g, "/");

const modeTabs = computed(() => [
  { key: "folder" satisfies CreateBoxSetMode, label: t("classical.boxSets.modeFolder") },
  { key: "albums" satisfies CreateBoxSetMode, label: t("classical.boxSets.modeAlbums") },
]);

const loadAlbums = async (): Promise<void> => {
  if (albumsLoading.value || loadedAlbumsRevision === libraryStore.revision) return;
  albumsLoading.value = true;
  try {
    const res = await libraryStore.getAlbumList();
    if (res.success && res.data) {
      albums.value = res.data;
      loadedAlbumsRevision = libraryStore.revision;
    }
  } finally {
    albumsLoading.value = false;
  }
};

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    mode.value = props.initialMode ?? "folder";
    const initialDir = props.initialFolderPath?.trim() ?? "";
    folderPath.value = initialDir;
    const base = initialDir ? basenameOf(initialDir) : "";
    title.value = base;
    autoTitleFromFolder.value = base;
    albumQuery.value = "";
    selectedAlbumIds.value = new Set();
    if (libraryStore.scanDirs.length === 0) void libraryStore.loadScanDirs();
    if (mode.value === "albums") void loadAlbums();
  },
  { immediate: true },
);

watch(mode, (next) => {
  if (props.open && next === "albums") {
    void loadAlbums();
  }
});

const onFolderSelected = (dir: string): void => {
  folderPath.value = dir;
  const nextBase = basenameOf(dir);
  const current = title.value.trim();
  if (!current || current === autoTitleFromFolder.value) {
    title.value = nextBase;
  }
  autoTitleFromFolder.value = nextBase;
};

const filteredAlbums = computed(() => {
  const q = albumQuery.value.trim().toLowerCase();
  if (!q) return albums.value;
  return albums.value.filter((album) =>
    [album.name, album.artist, album.label, album.composerSummary]
      .filter(Boolean)
      .join("\n")
      .toLowerCase()
      .includes(q),
  );
});

const toggleAlbumSelection = (albumId: string): void => {
  const next = new Set(selectedAlbumIds.value);
  if (next.has(albumId)) next.delete(albumId);
  else next.add(albumId);
  selectedAlbumIds.value = next;
};

const canSubmit = computed(() => {
  if (submitting.value) return false;
  if (mode.value === "folder") return folderPath.value.trim().length > 0;
  return selectedAlbumIds.value.size > 0 && title.value.trim().length > 0;
});

const findCreatedBoxSet = (
  items: BoxSetSummary[] | undefined,
  existingIds: ReadonlySet<string>,
  submittedTitle: string,
  submittedDir?: string,
): BoxSetSummary | null => {
  if (!items || items.length === 0) return null;
  const newlyAdded = items.find((item) => !existingIds.has(item.id));
  if (newlyAdded) return newlyAdded;
  if (submittedDir) {
    const norm = normalizePath(submittedDir);
    const byDir = items.find((item) => normalizePath(item.rootDir) === norm);
    if (byDir) return byDir;
  }
  return items.find((item) => item.source === "manual" && item.title === submittedTitle) ?? null;
};

const handleSubmit = async (): Promise<void> => {
  if (!canSubmit.value) return;
  submitting.value = true;
  try {
    const before = await libraryStore.getBoxSets();
    const existingIds = new Set((before.success && before.data ? before.data : []).map((b) => b.id));

    const effectiveTitle =
      mode.value === "folder"
        ? title.value.trim() || basenameOf(folderPath.value)
        : title.value.trim();

    const payload: BoxSetOverrideRequest =
      mode.value === "folder"
        ? {
            action: "include",
            rootDir: folderPath.value.trim(),
            title: effectiveTitle,
          }
        : {
            action: "include",
            albumIds: [...selectedAlbumIds.value],
            title: effectiveTitle,
          };

    const res = await libraryStore.setBoxSetOverride(payload);
    if (!res.success) {
      if (res.error?.includes("box_set_no_matching_albums")) {
        toast.error(t("classical.boxSets.noMatchingAlbums"));
      } else {
        toast.error(res.error ?? t("classical.boxSets.overrideFailed"));
      }
      return;
    }

    const created = findCreatedBoxSet(
      res.data,
      existingIds,
      effectiveTitle,
      mode.value === "folder" ? folderPath.value : undefined,
    );
    toast.success(
      t("classical.boxSets.createSuccess", { title: created?.title || effectiveTitle }),
    );
    emit("created", created);
    emit("update:open", false);
  } finally {
    submitting.value = false;
  }
};
</script>

<template>
  <SDialog
    :open="open"
    :title="t('classical.boxSets.createTitle')"
    width="min(560px, calc(100vw - 24px))"
    @update:open="(value) => emit('update:open', value)"
  >
    <div class="flex flex-col gap-4">
      <STabs v-model="mode" :tabs="modeTabs" type="segment" round />

      <div v-if="mode === 'folder'" class="flex flex-col gap-2">
        <div class="text-xs font-medium text-on-surface-variant">
          {{ t("classical.boxSets.folderLabel") }}
        </div>
        <div
          class="flex items-center justify-between gap-3 rounded-xl border border-solid border-on-surface/12 bg-on-surface/3 px-3 py-2.5"
        >
          <div class="min-w-0 flex-1">
            <div v-if="folderPath" class="truncate font-mono text-xs text-on-surface" :title="folderPath">
              {{ folderPath }}
            </div>
            <div v-else class="text-xs text-on-surface-variant/55">
              {{ t("classical.boxSets.folderPlaceholder") }}
            </div>
          </div>
          <SButton
            variant="secondary"
            size="small"
            round
            data-testid="boxset-pick-folder-btn"
            @click="pickerOpen = true"
          >
            <template #icon><IconFolderOpen class="size-3.5" /></template>
            {{ folderPath ? t("classical.boxSets.changeFolder") : t("classical.boxSets.pickFolder") }}
          </SButton>
        </div>
        <p class="text-xs leading-relaxed text-on-surface-variant/65">
          {{ t("classical.boxSets.folderHint") }}
        </p>
      </div>

      <div v-else class="flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2">
          <SInput
            v-model="albumQuery"
            :placeholder="t('classical.boxSets.albumsSearchPlaceholder')"
            size="small"
            clearable
            round
            class="flex-1"
            data-testid="boxset-albums-search"
          >
            <template #prefix>
              <IconSearch class="size-3.5 text-on-surface-variant/45 shrink-0" />
            </template>
          </SInput>
          <span class="shrink-0 text-xs tabular-nums text-on-surface-variant/70">
            {{ t("classical.boxSets.selectedAlbumsCount", { count: selectedAlbumIds.size }) }}
          </span>
        </div>

        <div
          class="max-h-72 overflow-y-auto rounded-xl border border-solid border-on-surface/12 bg-surface-panel p-1.5"
        >
          <div
            v-if="albumsLoading"
            class="flex h-36 items-center justify-center gap-2 text-xs text-on-surface-variant/60"
          >
            <SLoading class="size-4" />
            {{ t("common.loading") }}
          </div>
          <div
            v-else-if="filteredAlbums.length === 0"
            class="flex h-36 items-center justify-center text-xs text-on-surface-variant/55"
          >
            {{ t("common.noData") }}
          </div>
          <button
            v-for="album in filteredAlbums"
            v-else
            :key="album.id"
            type="button"
            :data-testid="`boxset-album-option-${album.id}`"
            class="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors"
            :class="
              selectedAlbumIds.has(album.id)
                ? 'bg-primary/12 text-on-surface'
                : 'hover:bg-on-surface/5 text-on-surface'
            "
            @click="toggleAlbumSelection(album.id)"
          >
            <div
              class="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-on-surface/6"
            >
              <SImg v-if="album.cover" :src="album.cover" :alt="album.name" class="size-full" />
              <IconDisc3 v-else class="size-5 text-on-surface-variant/40" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm font-medium">{{ album.name }}</div>
              <div class="truncate text-xs text-on-surface-variant/65">
                {{ [album.artist, album.yearRange ?? (album.year ? String(album.year) : '')].filter(Boolean).join(' · ') }}
              </div>
            </div>
            <STag v-if="album.boxSetId" size="small" round>
              {{ t("classical.boxSets.alreadyInBoxSet") }}
            </STag>
            <span
              class="flex size-5 shrink-0 items-center justify-center rounded-full border border-solid transition-colors"
              :class="
                selectedAlbumIds.has(album.id)
                  ? 'border-primary bg-primary text-white'
                  : 'border-on-surface/20'
              "
            >
              <IconCheck v-if="selectedAlbumIds.has(album.id)" class="size-3" />
            </span>
          </button>
        </div>
      </div>

      <div class="flex flex-col gap-1.5">
        <div class="text-xs font-medium text-on-surface-variant">
          {{ t("classical.boxSets.titleLabel") }}
        </div>
        <SInput
          v-model="title"
          data-testid="boxset-title-input"
          :placeholder="
            mode === 'folder'
              ? t('classical.boxSets.titlePlaceholder')
              : t('classical.boxSets.titleRequiredPlaceholder')
          "
          clearable
          round
          @keyup.enter="handleSubmit"
        />
      </div>

      <div class="flex justify-end gap-2 pt-1">
        <SButton variant="secondary" @click="emit('update:open', false)">
          {{ t("common.cancel") }}
        </SButton>
        <SButton
          type="primary"
          variant="secondary"
          data-testid="boxset-submit-btn"
          :loading="submitting"
          :disabled="!canSubmit"
          @click="handleSubmit"
        >
          {{ t("classical.boxSets.createSubmit") }}
        </SButton>
      </div>
    </div>

    <CoreDirectoryPicker
      :open="pickerOpen"
      :title="t('classical.boxSets.pickFolder')"
      :initial-path="folderPath || libraryStore.scanDirs[0]"
      @update:open="(value) => (pickerOpen = value)"
      @select="onFolderSelected"
    />
  </SDialog>
</template>
