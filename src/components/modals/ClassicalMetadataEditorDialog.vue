<script setup lang="ts">
import type {
  AtomSidecarMetadata,
  BatchMetadataEditResult,
  ClassicalMetadataPatch,
  MusicBrainzReleaseCandidate,
  MusicBrainzTrackDiff,
} from "@shared/types/library";
import type { Track } from "@shared/types/player";
import { useLibraryStore } from "@/stores/library";
import { toast } from "@/composables/useToast";
import IconCheck from "~icons/lucide/check";
import IconDownload from "~icons/lucide/download";
import IconRotateCcw from "~icons/lucide/rotate-ccw";
import IconShieldCheck from "~icons/lucide/shield-check";
import IconSparkles from "~icons/lucide/sparkles";
import IconUpload from "~icons/lucide/upload";

type EditorTab = "edit" | "musicbrainz";
type TextFieldKey =
  | "composer"
  | "workTitle"
  | "movementTitle"
  | "conductor"
  | "ensemble"
  | "performers"
  | "discSubtitle"
  | "label"
  | "catalogNumber"
  | "recordingDate"
  | "genre";
type NumberFieldKey = "movementNumber" | "movementTotal";
type FieldKey = TextFieldKey | NumberFieldKey;

const props = withDefaults(
  defineProps<{
    open: boolean;
    tracks: Track[];
    albumId?: string;
    albumName?: string;
    initialTab?: EditorTab;
  }>(),
  {
    albumId: undefined,
    albumName: undefined,
    initialTab: "edit",
  },
);

const emit = defineEmits<{
  "update:open": [value: boolean];
  saved: [result: BatchMetadataEditResult];
}>();

const { t } = useI18n();
const libraryStore = useLibraryStore();

const activeTab = ref<EditorTab>("edit");
const writeBackToFiles = ref(false);
const saving = ref(false);
const resetting = ref(false);
const sidecarExporting = ref(false);
const sidecarImporting = ref(false);
const sidecarFileInputRef = ref<HTMLInputElement | null>(null);

const form = reactive<Record<TextFieldKey, string> & Record<NumberFieldKey, number | null>>({
  composer: "",
  workTitle: "",
  movementTitle: "",
  conductor: "",
  ensemble: "",
  performers: "",
  discSubtitle: "",
  label: "",
  catalogNumber: "",
  recordingDate: "",
  genre: "",
  movementNumber: null,
  movementTotal: null,
});

const mixed = reactive<Record<FieldKey, boolean>>({
  composer: false,
  workTitle: false,
  movementTitle: false,
  conductor: false,
  ensemble: false,
  performers: false,
  discSubtitle: false,
  label: false,
  catalogNumber: false,
  recordingDate: false,
  genre: false,
  movementNumber: false,
  movementTotal: false,
});

const dirty = ref<Set<FieldKey>>(new Set());

const mbLoading = ref(false);
const mbApplying = ref(false);
const mbSearched = ref(false);
const mbError = ref("");
const mbCandidates = shallowRef<MusicBrainzReleaseCandidate[]>([]);
const selectedCandidateId = ref("");

const tabs = computed(() => {
  const list = [{ key: "edit", label: t("classical.editor.tabEdit") }];
  if (props.albumId) {
    list.push({ key: "musicbrainz", label: t("classical.editor.tabMusicBrainz") });
  }
  return list;
});

const isSingleTrack = computed(() => props.tracks.length === 1);

const extractTrackText = (track: Track, key: TextFieldKey): string => {
  if (key === "performers") {
    return track.artists.map((a) => a.name).filter(Boolean).join("; ");
  }
  return (track[key] ?? "").trim();
};

const extractTrackNumber = (track: Track, key: NumberFieldKey): number | null => {
  const val = track[key];
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : null;
};

const hydrateForm = (): void => {
  const tracks = props.tracks;
  dirty.value = new Set();
  writeBackToFiles.value = false;

  const textKeys: TextFieldKey[] = [
    "composer",
    "workTitle",
    "movementTitle",
    "conductor",
    "ensemble",
    "performers",
    "discSubtitle",
    "label",
    "catalogNumber",
    "recordingDate",
    "genre",
  ];
  for (const key of textKeys) {
    const values = new Set(tracks.map((track) => extractTrackText(track, key)));
    if (values.size <= 1) {
      form[key] = [...values][0] ?? "";
      mixed[key] = false;
    } else {
      form[key] = "";
      mixed[key] = true;
    }
  }

  const numKeys: NumberFieldKey[] = ["movementNumber", "movementTotal"];
  for (const key of numKeys) {
    const values = new Set(tracks.map((track) => extractTrackNumber(track, key)));
    if (values.size <= 1) {
      form[key] = [...values][0] ?? null;
      mixed[key] = false;
    } else {
      form[key] = null;
      mixed[key] = true;
    }
  }
};

const resetMusicBrainzState = (): void => {
  mbLoading.value = false;
  mbApplying.value = false;
  mbSearched.value = false;
  mbError.value = "";
  mbCandidates.value = [];
  selectedCandidateId.value = "";
};

watch(
  () => [props.open, props.tracks, props.initialTab] as const,
  ([open]) => {
    if (!open) return;
    activeTab.value = props.initialTab === "musicbrainz" && props.albumId ? "musicbrainz" : "edit";
    hydrateForm();
    resetMusicBrainzState();
  },
  { immediate: true },
);

const markDirty = (key: FieldKey): void => {
  const next = new Set(dirty.value);
  next.add(key);
  dirty.value = next;
  mixed[key] = false;
};

const updateTextField = (key: TextFieldKey, value: string): void => {
  form[key] = value;
  markDirty(key);
};

const updateNumberField = (key: NumberFieldKey, value: number | null): void => {
  form[key] = value;
  markDirty(key);
};

const fieldPlaceholder = (key: FieldKey): string =>
  mixed[key] ? t("classical.editor.mixedPlaceholder") : "";

const buildPatch = (): ClassicalMetadataPatch => {
  const patch: ClassicalMetadataPatch = {};
  for (const key of dirty.value) {
    if (key === "performers") {
      const parsed = form.performers
        .split(/[;；\n]+/)
        .map((item) => item.trim())
        .filter(Boolean);
      patch.performers = parsed.length > 0 ? parsed : null;
    } else if (key === "movementNumber" || key === "movementTotal") {
      const value = form[key];
      patch[key] = typeof value === "number" && value > 0 ? Math.round(value) : null;
    } else {
      const value = form[key].trim();
      patch[key] = value.length > 0 ? value : null;
    }
  }
  return patch;
};

const notifySaveResult = (result: BatchMetadataEditResult, wroteFiles: boolean): void => {
  if (wroteFiles) {
    toast.success(
      t("classical.editor.saveSuccessWithFiles", {
        overrideSaved: result.overrideSaved,
        writtenFiles: result.writtenFiles,
        skippedReadOnly: result.skippedReadOnly,
      }),
    );
  } else {
    toast.success(t("classical.editor.saveSuccess", { overrideSaved: result.overrideSaved }));
  }
};

const handleSaveEdit = async (): Promise<void> => {
  if (saving.value || props.tracks.length === 0) return;
  const patch = buildPatch();
  if (Object.keys(patch).length === 0) {
    toast.info(t("classical.editor.noChanges"));
    return;
  }
  saving.value = true;
  try {
    const res = await libraryStore.batchEditMetadata({
      trackIds: props.tracks.map((track) => track.id),
      patch,
      writeBackToFiles: writeBackToFiles.value,
    });
    if (!res.success || !res.data) {
      toast.error(`${t("classical.editor.saveFailed")}: ${res.error ?? "UNKNOWN"}`);
      return;
    }
    notifySaveResult(res.data, writeBackToFiles.value);
    emit("saved", res.data);
    emit("update:open", false);
  } finally {
    saving.value = false;
  }
};

const handleResetOverrides = async (): Promise<void> => {
  if (resetting.value || props.tracks.length === 0) return;
  resetting.value = true;
  try {
    const outcomes = await Promise.all(
      props.tracks.map((track) => libraryStore.resetMetadataOverride(track.id)),
    );
    const anySuccess = outcomes.some((outcome) => outcome.success);
    if (!anySuccess) {
      toast.error(t("classical.editor.saveFailed"));
      return;
    }
    toast.success(t("classical.editor.resetSuccess"));
    emit("saved", {
      updatedTracks: props.tracks.length,
      overrideSaved: 0,
      writtenFiles: 0,
      skippedReadOnly: 0,
      errors: [],
    });
    emit("update:open", false);
  } finally {
    resetting.value = false;
  }
};

const selectedCandidate = computed<MusicBrainzReleaseCandidate | null>(
  () =>
    mbCandidates.value.find((item) => item.mbReleaseId === selectedCandidateId.value) ??
    mbCandidates.value[0] ??
    null,
);

const runMusicBrainzIdentify = async (): Promise<void> => {
  if (!props.albumId || mbLoading.value) return;
  mbLoading.value = true;
  mbError.value = "";
  mbSearched.value = true;
  try {
    const res = await libraryStore.identifyAlbumMusicBrainz(props.albumId, props.albumName);
    if (!res.success || !res.data) {
      mbError.value = res.error ?? "MUSICBRAINZ_FAILED";
      mbCandidates.value = [];
      selectedCandidateId.value = "";
      return;
    }
    mbCandidates.value = res.data.candidates;
    selectedCandidateId.value = res.data.candidates[0]?.mbReleaseId ?? "";
  } finally {
    mbLoading.value = false;
  }
};

const DIFF_KEYS: Array<{ key: keyof ClassicalMetadataPatch; labelKey: string }> = [
  { key: "composer", labelKey: "classical.editor.fields.composer" },
  { key: "workTitle", labelKey: "classical.editor.fields.workTitle" },
  { key: "movementTitle", labelKey: "classical.editor.fields.movementTitle" },
  { key: "conductor", labelKey: "classical.editor.fields.conductor" },
  { key: "ensemble", labelKey: "classical.editor.fields.ensemble" },
  { key: "label", labelKey: "classical.editor.fields.label" },
  { key: "catalogNumber", labelKey: "classical.editor.fields.catalogNumber" },
  { key: "recordingDate", labelKey: "classical.editor.fields.recordingDate" },
];

const formatPatchValue = (value: unknown): string => {
  if (Array.isArray(value)) return value.join("; ");
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
};

const diffLines = (diff: MusicBrainzTrackDiff) =>
  DIFF_KEYS.filter(({ key }) => diff.proposed[key] !== undefined).map(({ key, labelKey }) => {
    const current = formatPatchValue(diff.current[key]);
    const proposed = formatPatchValue(diff.proposed[key]);
    return { key, label: t(labelKey), current, proposed, changed: current !== proposed };
  });

const handleApplyMusicBrainz = async (): Promise<void> => {
  const candidate = selectedCandidate.value;
  if (!props.albumId || !candidate || mbApplying.value) return;
  const trackPatches = candidate.trackDiffs
    .filter((diff) => Object.keys(diff.proposed).length > 0)
    .map((diff) => ({ trackId: diff.trackId, patch: diff.proposed }));
  if (trackPatches.length === 0) {
    toast.info(t("classical.editor.mb.noDiff"));
    return;
  }
  mbApplying.value = true;
  try {
    const res = await libraryStore.applyMusicBrainzIdentification(props.albumId, {
      mbReleaseId: candidate.mbReleaseId,
      trackPatches,
      writeBackToFiles: writeBackToFiles.value,
    });
    if (!res.success || !res.data) {
      toast.error(`${t("classical.editor.saveFailed")}: ${res.error ?? "UNKNOWN"}`);
      return;
    }
    notifySaveResult(res.data, writeBackToFiles.value);
    emit("saved", res.data);
    emit("update:open", false);
  } finally {
    mbApplying.value = false;
  }
};

const onTabChange = (key: string): void => {
  activeTab.value = key === "musicbrainz" && props.albumId ? "musicbrainz" : "edit";
};

const handleExportSidecar = async (): Promise<void> => {
  if (!props.albumId || sidecarExporting.value) return;
  sidecarExporting.value = true;
  try {
    const res = await libraryStore.exportAlbumSidecar(props.albumId, props.albumName);
    if (!res.success || !res.data) {
      toast.error(`${t("classical.sidecar.exportFailed")}: ${res.error ?? "UNKNOWN"}`);
      return;
    }
    const blob = new Blob([JSON.stringify(res.data, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "atom-metadata.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success(t("classical.sidecar.exportSuccess"));
  } finally {
    sidecarExporting.value = false;
  }
};

const triggerImportSidecar = (): void => {
  if (!props.albumId || sidecarImporting.value) return;
  sidecarFileInputRef.value?.click();
};

const handleSidecarFileChange = async (event: Event): Promise<void> => {
  const input = event.target as HTMLInputElement | null;
  const file = input?.files?.[0];
  if (input) input.value = "";
  if (!file || !props.albumId || sidecarImporting.value) return;
  sidecarImporting.value = true;
  try {
    const raw = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      toast.error(t("classical.sidecar.importInvalid"));
      return;
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      (parsed as Partial<AtomSidecarMetadata>).version !== 1 ||
      !Array.isArray((parsed as Partial<AtomSidecarMetadata>).tracks)
    ) {
      toast.error(t("classical.sidecar.importInvalid"));
      return;
    }
    const res = await libraryStore.importAlbumSidecar(
      props.albumId,
      parsed as AtomSidecarMetadata,
      props.albumName,
    );
    if (!res.success || !res.data) {
      toast.error(`${t("classical.sidecar.importFailed")}: ${res.error ?? "UNKNOWN"}`);
      return;
    }
    const summary = res.data;
    if (summary.unmatchedEntries > 0) {
      toast.success(
        t("classical.sidecar.importSuccessPartial", {
          matched: summary.matchedTracks,
          saved: summary.overrideSaved,
          unmatched: summary.unmatchedEntries,
        }),
      );
    } else {
      toast.success(
        t("classical.sidecar.importSuccess", {
          matched: summary.matchedTracks,
          saved: summary.overrideSaved,
        }),
      );
    }
    emit("saved", {
      updatedTracks: summary.matchedTracks,
      overrideSaved: summary.overrideSaved,
      writtenFiles: 0,
      skippedReadOnly: 0,
      errors: [],
    });
    emit("update:open", false);
  } finally {
    sidecarImporting.value = false;
  }
};
</script>

<template>
  <SDialog
    :open="open"
    :title="t('classical.editor.title')"
    :description="albumName || t('classical.editor.editingCount', { count: tracks.length })"
    width="min(780px, calc(100vw - 24px))"
    destroy-on-close
    @update:open="emit('update:open', $event)"
  >
    <div class="flex flex-col gap-4">
      <div v-if="tabs.length > 1" class="border-0 border-b border-solid border-outline-variant/25">
        <STabs
          :model-value="activeTab"
          :tabs="tabs"
          type="bar"
          size="medium"
          @update:model-value="onTabChange"
        />
      </div>

      <div
        class="flex flex-wrap items-start justify-between gap-2.5 rounded-xl border border-solid border-primary/20 bg-primary/6 px-3.5 py-2.5 text-xs text-on-surface"
      >
        <div class="flex min-w-0 flex-1 items-start gap-2.5">
          <IconShieldCheck class="mt-0.5 size-4 shrink-0 text-primary" />
          <div class="min-w-0 flex-1 leading-relaxed">
            <div>{{ t("classical.editor.safeNotice") }}</div>
            <div class="mt-1 text-on-surface-variant/75">
              {{ t("classical.editor.editingCount", { count: tracks.length }) }}
            </div>
          </div>
        </div>
        <div v-if="albumId" class="flex shrink-0 flex-wrap items-center gap-1.5">
          <input
            ref="sidecarFileInputRef"
            type="file"
            accept=".json,application/json"
            class="hidden"
            @change="handleSidecarFileChange"
          />
          <SButton
            variant="secondary"
            size="tiny"
            round
            :loading="sidecarExporting"
            :disabled="saving || mbApplying || sidecarImporting"
            @click="handleExportSidecar"
          >
            <template #icon><IconDownload class="size-3.5" /></template>
            {{ t("classical.sidecar.exportAction") }}
          </SButton>
          <SButton
            variant="secondary"
            size="tiny"
            round
            :loading="sidecarImporting"
            :disabled="saving || mbApplying || sidecarExporting"
            @click="triggerImportSidecar"
          >
            <template #icon><IconUpload class="size-3.5" /></template>
            {{ t("classical.sidecar.importAction") }}
          </SButton>
        </div>
      </div>

      <template v-if="activeTab === 'edit'">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label class="flex flex-col gap-1">
            <span class="text-xs text-on-surface-variant">
              {{ t("classical.editor.fields.composer") }}
            </span>
            <SInput
              :model-value="form.composer"
              :placeholder="fieldPlaceholder('composer')"
              @update:model-value="updateTextField('composer', $event)"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs text-on-surface-variant">
              {{ t("classical.editor.fields.catalogNumber") }}
            </span>
            <SInput
              :model-value="form.catalogNumber"
              :placeholder="fieldPlaceholder('catalogNumber')"
              @update:model-value="updateTextField('catalogNumber', $event)"
            />
          </label>
          <label class="flex flex-col gap-1 sm:col-span-2">
            <span class="text-xs text-on-surface-variant">
              {{ t("classical.editor.fields.workTitle") }}
            </span>
            <SInput
              :model-value="form.workTitle"
              :placeholder="fieldPlaceholder('workTitle')"
              @update:model-value="updateTextField('workTitle', $event)"
            />
          </label>

          <label v-if="isSingleTrack" class="flex flex-col gap-1 sm:col-span-2">
            <span class="text-xs text-on-surface-variant">
              {{ t("classical.editor.fields.movementTitle") }}
            </span>
            <SInput
              :model-value="form.movementTitle"
              :placeholder="fieldPlaceholder('movementTitle')"
              @update:model-value="updateTextField('movementTitle', $event)"
            />
          </label>

          <label class="flex flex-col gap-1">
            <span class="text-xs text-on-surface-variant">
              {{ t("classical.editor.fields.conductor") }}
            </span>
            <SInput
              :model-value="form.conductor"
              :placeholder="fieldPlaceholder('conductor')"
              @update:model-value="updateTextField('conductor', $event)"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs text-on-surface-variant">
              {{ t("classical.editor.fields.ensemble") }}
            </span>
            <SInput
              :model-value="form.ensemble"
              :placeholder="fieldPlaceholder('ensemble')"
              @update:model-value="updateTextField('ensemble', $event)"
            />
          </label>

          <label class="flex flex-col gap-1 sm:col-span-2">
            <span class="text-xs text-on-surface-variant">
              {{ t("classical.editor.fields.performers") }}
            </span>
            <SInput
              :model-value="form.performers"
              :placeholder="fieldPlaceholder('performers')"
              @update:model-value="updateTextField('performers', $event)"
            />
          </label>

          <label class="flex flex-col gap-1">
            <span class="text-xs text-on-surface-variant">
              {{ t("classical.editor.fields.discSubtitle") }}
            </span>
            <SInput
              :model-value="form.discSubtitle"
              :placeholder="fieldPlaceholder('discSubtitle')"
              @update:model-value="updateTextField('discSubtitle', $event)"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs text-on-surface-variant">
              {{ t("classical.editor.fields.label") }}
            </span>
            <SInput
              :model-value="form.label"
              :placeholder="fieldPlaceholder('label')"
              @update:model-value="updateTextField('label', $event)"
            />
          </label>

          <label class="flex flex-col gap-1">
            <span class="text-xs text-on-surface-variant">
              {{ t("classical.editor.fields.recordingDate") }}
            </span>
            <SInput
              :model-value="form.recordingDate"
              :placeholder="fieldPlaceholder('recordingDate')"
              @update:model-value="updateTextField('recordingDate', $event)"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs text-on-surface-variant">
              {{ t("classical.editor.fields.genre") }}
            </span>
            <SInput
              :model-value="form.genre"
              :placeholder="fieldPlaceholder('genre')"
              @update:model-value="updateTextField('genre', $event)"
            />
          </label>

          <div class="grid grid-cols-2 gap-3 sm:col-span-2">
            <label v-if="isSingleTrack" class="flex flex-col gap-1">
              <span class="text-xs text-on-surface-variant">
                {{ t("classical.editor.fields.movementNumber") }}
              </span>
              <SNumberInput
                :model-value="form.movementNumber"
                :min="0"
                :max="999"
                @update:model-value="updateNumberField('movementNumber', $event)"
              />
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-xs text-on-surface-variant">
                {{ t("classical.editor.fields.movementTotal") }}
              </span>
              <SNumberInput
                :model-value="form.movementTotal"
                :min="0"
                :max="999"
                @update:model-value="updateNumberField('movementTotal', $event)"
              />
            </label>
          </div>
        </div>
      </template>

      <template v-else>
        <div class="flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs text-on-surface-variant/75">
              {{ t("classical.editor.mb.hint") }}
            </span>
            <SButton
              type="primary"
              size="small"
              round
              :loading="mbLoading"
              @click="runMusicBrainzIdentify"
            >
              <template #icon><IconSparkles class="size-3.5" /></template>
              {{ mbLoading ? t("classical.editor.mb.searching") : t("classical.editor.mb.trigger") }}
            </SButton>
          </div>

          <div
            v-if="mbError"
            class="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400"
          >
            {{ mbError }}
          </div>

          <div
            v-else-if="mbSearched && !mbLoading && mbCandidates.length === 0"
            class="rounded-xl border border-dashed border-on-surface/15 py-8 text-center text-sm text-on-surface-variant/60"
          >
            {{ t("classical.editor.mb.noCandidates") }}
          </div>

          <template v-else-if="mbCandidates.length > 0">
            <div class="flex flex-col gap-1.5">
              <div class="text-xs font-semibold text-on-surface-variant/75">
                {{ t("classical.editor.mb.candidates", { count: mbCandidates.length }) }}
              </div>
              <div class="flex max-h-44 flex-col gap-1.5 overflow-y-auto pr-0.5">
                <button
                  v-for="candidate in mbCandidates"
                  :key="candidate.mbReleaseId"
                  type="button"
                  class="flex items-start justify-between gap-3 rounded-xl border border-solid p-2.5 text-left transition-colors"
                  :class="
                    selectedCandidate?.mbReleaseId === candidate.mbReleaseId
                      ? 'border-primary/45 bg-primary/10'
                      : 'border-outline-variant/25 hover:bg-on-surface/5'
                  "
                  @click="selectedCandidateId = candidate.mbReleaseId"
                >
                  <div class="min-w-0 flex-1">
                    <div class="line-clamp-2 break-words text-sm font-semibold text-on-surface">
                      {{ candidate.title }}
                    </div>
                    <div class="mt-0.5 truncate text-xs text-on-surface-variant/75">
                      {{
                        [
                          candidate.artistCredit,
                          candidate.date,
                          candidate.label,
                          candidate.catalogNumber,
                          candidate.country,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      }}
                    </div>
                  </div>
                  <div class="flex shrink-0 flex-col items-end gap-1">
                    <STag type="primary" size="small" round>
                      {{ t("classical.editor.mb.score", { score: candidate.score }) }}
                    </STag>
                    <span class="text-[11px] tabular-nums text-on-surface-variant/60">
                      {{ t("classical.editor.mb.tracksCount", { count: candidate.trackCount }) }}
                    </span>
                  </div>
                </button>
              </div>
            </div>

            <div v-if="selectedCandidate" class="flex flex-col gap-1.5">
              <div class="text-xs font-semibold text-on-surface-variant/75">
                {{ t("classical.editor.mb.diffTitle") }}
              </div>
              <div
                class="max-h-64 overflow-y-auto rounded-xl border border-solid border-outline-variant/25"
              >
                <table class="w-full border-collapse text-left text-xs">
                  <thead class="sticky top-0 bg-surface-panel text-on-surface-variant/75">
                    <tr>
                      <th class="px-3 py-2 font-medium">{{ t("classical.editor.mb.colTrack") }}</th>
                      <th class="px-3 py-2 font-medium">{{ t("classical.editor.mb.colCurrent") }}</th>
                      <th class="px-3 py-2 font-medium">{{ t("classical.editor.mb.colProposed") }}</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-outline-variant/20">
                    <tr v-for="diff in selectedCandidate.trackDiffs" :key="diff.trackId">
                      <td class="px-3 py-2 align-top">
                        <div class="font-medium text-on-surface line-clamp-2 break-words">
                          D{{ diff.disc }}·{{ diff.trackNumber }} {{ diff.trackTitle }}
                        </div>
                      </td>
                      <td class="px-3 py-2 align-top text-on-surface-variant/70">
                        <div
                          v-for="line in diffLines(diff)"
                          :key="`cur-${line.key}`"
                          class="leading-relaxed"
                        >
                          <span class="opacity-65">{{ line.label }}:</span> {{ line.current }}
                        </div>
                      </td>
                      <td class="px-3 py-2 align-top">
                        <div
                          v-for="line in diffLines(diff)"
                          :key="`pro-${line.key}`"
                          class="leading-relaxed"
                          :class="line.changed ? 'font-medium text-primary' : 'text-on-surface-variant/70'"
                        >
                          <span class="opacity-65">{{ line.label }}:</span> {{ line.proposed }}
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </template>
        </div>
      </template>

      <div
        class="flex flex-col gap-1 rounded-xl border border-solid border-outline-variant/20 bg-on-surface/3 px-3.5 py-2.5"
      >
        <label class="flex cursor-pointer items-center gap-2 text-xs font-medium text-on-surface">
          <SCheckbox
            :checked="writeBackToFiles"
            size="small"
            @update:checked="writeBackToFiles = $event"
          />
          <span>{{ t("classical.editor.writeBackLabel") }}</span>
        </label>
        <span class="pl-6 text-[11px] text-on-surface-variant/65">
          {{ t("classical.editor.writeBackHint") }}
        </span>
      </div>
    </div>

    <template #footer>
      <SButton
        v-if="activeTab === 'edit'"
        variant="ghost"
        size="small"
        class="mr-auto"
        :loading="resetting"
        :disabled="saving || tracks.length === 0"
        @click="handleResetOverrides"
      >
        <template #icon><IconRotateCcw class="size-3.5" /></template>
        {{ t("classical.editor.resetOverrides") }}
      </SButton>

      <SButton variant="secondary" :disabled="saving || mbApplying" @click="emit('update:open', false)">
        {{ t("common.cancel") }}
      </SButton>

      <SButton
        v-if="activeTab === 'edit'"
        type="primary"
        :loading="saving"
        :disabled="resetting || tracks.length === 0"
        @click="handleSaveEdit"
      >
        <template #icon><IconCheck class="size-3.5" /></template>
        {{ t("common.save") }}
      </SButton>

      <SButton
        v-else
        type="primary"
        :loading="mbApplying"
        :disabled="!selectedCandidate || mbLoading"
        @click="handleApplyMusicBrainz"
      >
        <template #icon><IconCheck class="size-3.5" /></template>
        {{ mbApplying ? t("classical.editor.mb.applying") : t("classical.editor.mb.apply") }}
      </SButton>
    </template>
  </SDialog>
</template>
