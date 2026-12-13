<script setup lang="ts">
defineOptions({ name: "MetadataAudit" });

import type {
  MetadataAuditAlbumItem,
  MetadataAuditIssue,
  MetadataAuditResult,
} from "@shared/types/library";
import type { Track } from "@shared/types/player";
import { libraryClient } from "@/core/libraryClient";
import { useLibraryStore, type LibraryLoadState } from "@/stores/library";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { toast } from "@/composables/useToast";
import { navigateToAlbum } from "@/utils/navigate";
import ClassicalMetadataEditorDialog from "@/components/modals/ClassicalMetadataEditorDialog.vue";
import IconCheckCircle2 from "~icons/lucide/check-circle-2";
import IconDisc3 from "~icons/lucide/disc-3";
import IconPencil from "~icons/lucide/pencil";
import IconRefreshCw from "~icons/lucide/refresh-cw";
import IconSearch from "~icons/lucide/search";
import IconShieldAlert from "~icons/lucide/shield-alert";
import IconSparkles from "~icons/lucide/sparkles";

const { t } = useI18n();
const libraryStore = useLibraryStore();
const { isFloatingBar } = useFloatingPlayerBar();

const selectedIssue = ref<MetadataAuditIssue>("all");
const searchQuery = ref("");
const audit = shallowRef<MetadataAuditResult | null>(null);
const loadState = ref<LibraryLoadState>("idle");
const loadError = ref<string | null>(null);
const active = ref(false);
let loadedRevision = -1;
let loadSeq = 0;

const editorOpen = ref(false);
const editorTab = ref<"edit" | "musicbrainz">("edit");
const editorTracks = shallowRef<Track[]>([]);
const editorAlbumId = ref<string | undefined>(undefined);
const editorAlbumName = ref<string | undefined>(undefined);
const loadingAlbumId = ref<string | null>(null);

const summaryCards = computed(() => {
  const s = audit.value?.summary;
  return [
    {
      issue: "all" as const,
      label: t("classical.audit.allIssues"),
      count: s ? audit.value?.albums.length ?? 0 : 0,
      isAlbumCount: true,
    },
    {
      issue: "missing_composer" as const,
      label: t("classical.audit.missingComposer"),
      count: s?.missingComposer ?? 0,
      isAlbumCount: false,
    },
    {
      issue: "missing_work" as const,
      label: t("classical.audit.missingWork"),
      count: s?.missingWork ?? 0,
      isAlbumCount: false,
    },
    {
      issue: "missing_performer" as const,
      label: t("classical.audit.missingPerformer"),
      count: s?.missingPerformer ?? 0,
      isAlbumCount: false,
    },
    {
      issue: "heuristic_only" as const,
      label: t("classical.audit.heuristicOnly"),
      count: s?.heuristicOnly ?? 0,
      isAlbumCount: false,
    },
  ];
});

const issueLabel = (issue: Exclude<MetadataAuditIssue, "all">): string => {
  switch (issue) {
    case "missing_composer":
      return t("classical.audit.missingComposer");
    case "missing_work":
      return t("classical.audit.missingWork");
    case "missing_performer":
      return t("classical.audit.missingPerformer");
    case "heuristic_only":
      return t("classical.audit.heuristicOnly");
  }
};

const filteredAlbums = computed<MetadataAuditAlbumItem[]>(() => {
  const albums = audit.value?.albums ?? [];
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return albums;
  return albums.filter((item) =>
    `${item.albumName}\n${item.sampleComposer ?? ""}`.toLowerCase().includes(q),
  );
});

const loadAudit = async (): Promise<void> => {
  const seq = ++loadSeq;
  loadState.value = "loading";
  loadError.value = null;
  const requestedRevision = libraryStore.revision;
  const result = await libraryStore.getMetadataAudit(selectedIssue.value);
  if (seq !== loadSeq) return;
  if (!result.success || !result.data) {
    loadState.value = "error";
    loadError.value = result.error ?? "AUDIT_LOAD_FAILED";
    return;
  }
  audit.value = result.data;
  loadedRevision = requestedRevision;
  loadState.value = "success";
};

const openEditorForAlbum = async (
  album: MetadataAuditAlbumItem,
  tab: "edit" | "musicbrainz",
): Promise<void> => {
  if (loadingAlbumId.value) return;
  loadingAlbumId.value = album.albumId;
  try {
    const res = await libraryClient.getAlbumTracks(album.albumId, album.albumName);
    if (!res.success || !res.data || res.data.length === 0) {
      toast.error(res.error ?? t("library.loadFailed"));
      return;
    }
    editorTracks.value = res.data;
    editorAlbumId.value = album.albumId;
    editorAlbumName.value = album.albumName;
    editorTab.value = tab;
    editorOpen.value = true;
  } finally {
    loadingAlbumId.value = null;
  }
};

watch(selectedIssue, () => {
  void loadAudit();
});

watch([() => libraryStore.revision, loadState], () => {
  if (active.value && loadState.value === "success" && loadedRevision !== libraryStore.revision) {
    void loadAudit();
  }
});

onMounted(() => {
  active.value = true;
  void loadAudit();
});

onActivated(() => {
  active.value = true;
  if (loadState.value === "idle" || loadState.value === "error" || loadedRevision !== libraryStore.revision) {
    void loadAudit();
  }
});

onDeactivated(() => {
  active.value = false;
});
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="shrink-0 px-5 pb-3">
      <div class="mt-2 mb-3 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-3">
            <h1 class="text-3xl font-bold text-on-surface text-balance">
              {{ t("classical.audit.title") }}
            </h1>
            <STag
              v-if="audit && audit.summary.overriddenTracks > 0"
              type="primary"
              size="small"
              round
            >
              {{ t("classical.audit.overriddenTracks") }}: {{ audit.summary.overriddenTracks }}
            </STag>
          </div>
          <p class="mt-1 text-sm text-on-surface-variant/65">
            {{ t("classical.audit.subtitle") }}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <SInput
            v-model="searchQuery"
            :placeholder="t('library.searchAlbums')"
            clearable
            round
            class="w-full sm:w-52"
          >
            <template #prefix>
              <IconSearch class="size-4 shrink-0 text-on-surface-variant/40" />
            </template>
          </SInput>
          <SButton variant="secondary" round :loading="loadState === 'loading'" @click="loadAudit">
            <template #icon><IconRefreshCw class="size-3.5" /></template>
            {{ t("common.retry") }}
          </SButton>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <button
          v-for="card in summaryCards"
          :key="card.issue"
          type="button"
          class="flex flex-col items-start rounded-xl border border-solid px-3.5 py-2.5 text-left transition-colors"
          :class="
            selectedIssue === card.issue
              ? 'border-primary/45 bg-primary/12 text-on-surface'
              : 'border-on-surface/10 bg-surface-panel text-on-surface-variant hover:border-primary/25 hover:bg-on-surface/4'
          "
          @click="selectedIssue = card.issue"
        >
          <span class="text-xs opacity-75">{{ card.label }}</span>
          <span class="mt-1 text-xl font-bold tabular-nums text-on-surface">
            {{
              card.issue === "all" && selectedIssue !== "all"
                ? audit?.summary.totalTracks ?? 0
                : card.count
            }}
          </span>
        </button>
      </div>
    </div>

    <div class="flex min-h-0 flex-1 flex-col">
      <div
        v-if="loadState === 'error'"
        role="alert"
        :title="loadError ?? undefined"
        class="flex flex-1 flex-col items-center justify-center gap-3 px-5 text-sm text-on-surface-variant"
      >
        <span>{{ t("library.loadFailed") }}</span>
        <SButton variant="secondary" @click="loadAudit">{{ t("common.retry") }}</SButton>
      </div>

      <div
        v-else-if="loadState === 'loading' && !audit"
        class="flex flex-1 items-center justify-center gap-2 text-sm text-on-surface-variant/55"
      >
        <SLoading class="size-5" />
        {{ t("common.loading") }}
      </div>

      <div
        v-else-if="filteredAlbums.length > 0"
        class="flex-1 overflow-y-auto px-5 pt-1"
        :class="isFloatingBar ? 'pb-28' : 'pb-8'"
      >
        <div class="flex flex-col gap-2.5">
          <article
            v-for="album in filteredAlbums"
            :key="album.albumId"
            class="flex flex-col gap-3 rounded-2xl border border-solid border-primary/12 bg-surface-panel p-3.5 transition-colors hover:border-primary/30 sm:flex-row sm:items-center"
          >
            <button
              type="button"
              class="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-on-surface/6"
              @click="navigateToAlbum(album.albumName, { source: 'local', albumId: album.albumId })"
            >
              <SImg v-if="album.cover" :src="album.cover" :alt="album.albumName" class="size-full" />
              <IconDisc3 v-else class="size-7 text-on-surface-variant/35" />
            </button>

            <div class="min-w-0 flex-1">
              <button
                type="button"
                class="max-w-full text-left text-base font-semibold leading-snug text-on-surface transition-colors hover:text-primary line-clamp-2 break-words"
                @click="navigateToAlbum(album.albumName, { source: 'local', albumId: album.albumId })"
              >
                {{ album.albumName }}
              </button>
              <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-on-surface-variant/65">
                <span class="tabular-nums">
                  {{
                    t("classical.audit.affectedCount", {
                      affected: album.affectedTrackCount,
                      total: album.trackCount,
                    })
                  }}
                </span>
                <span v-if="album.sampleComposer">· {{ album.sampleComposer }}</span>
              </div>
              <div class="mt-2 flex flex-wrap items-center gap-1.5">
                <STag
                  v-for="issue in album.issues"
                  :key="issue"
                  type="warning"
                  size="small"
                  round
                >
                  {{ issueLabel(issue) }}
                </STag>
                <STag v-if="album.isReadOnlySource" type="default" size="small" round>
                  <IconShieldAlert class="mr-1 inline size-3" />
                  {{ t("classical.audit.readOnlyBadge") }}
                </STag>
              </div>
            </div>

            <div class="flex shrink-0 flex-wrap items-center gap-2">
              <SButton
                type="primary"
                variant="secondary"
                size="small"
                round
                :loading="loadingAlbumId === album.albumId && editorTab === 'edit'"
                :disabled="loadingAlbumId !== null && loadingAlbumId !== album.albumId"
                @click="openEditorForAlbum(album, 'edit')"
              >
                <template #icon><IconPencil class="size-3.5" /></template>
                {{ t("classical.editor.batchAction") }}
              </SButton>
              <SButton
                variant="secondary"
                size="small"
                round
                :loading="loadingAlbumId === album.albumId && editorTab === 'musicbrainz'"
                :disabled="loadingAlbumId !== null && loadingAlbumId !== album.albumId"
                @click="openEditorForAlbum(album, 'musicbrainz')"
              >
                <template #icon><IconSparkles class="size-3.5" /></template>
                {{ t("classical.editor.musicbrainzAction") }}
              </SButton>
            </div>
          </article>
        </div>
      </div>

      <div v-else class="flex flex-1 items-center justify-center px-6">
        <div class="text-center text-on-surface-variant/60">
          <IconCheckCircle2 class="mx-auto mb-3 size-12 text-primary/60" />
          <div class="text-sm">
            {{
              selectedIssue === "all" && !searchQuery.trim()
                ? t("classical.audit.empty")
                : t("classical.audit.noFilterMatch")
            }}
          </div>
        </div>
      </div>
    </div>

    <ClassicalMetadataEditorDialog
      v-model:open="editorOpen"
      :tracks="editorTracks"
      :album-id="editorAlbumId"
      :album-name="editorAlbumName"
      :initial-tab="editorTab"
      @saved="loadAudit"
    />
  </div>
</template>
