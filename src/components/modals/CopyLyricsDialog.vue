<script setup lang="ts">
import { useMediaStore } from "@/stores/media";
import { useThemeStore } from "@/stores/theme";
import { useCopyText } from "@/composables/useCopyText";
import { toast } from "@/composables/useToast";
import { createLyricPoster } from "@/utils/lyric/poster";
import { getLyricLineText } from "@shared/utils/lyric";

const props = defineProps<{ open: boolean }>();

const emit = defineEmits<{ "update:open": [value: boolean] }>();

const { t } = useI18n();
const media = useMediaStore();
const theme = useThemeStore();
const { copy } = useCopyText();

type CopyFilter = "translation" | "romaji" | "emptyLine" | "songName" | "artist";

const selectedFilters = ref<CopyFilter[]>(["translation", "romaji", "songName", "artist"]);

const selectedLines = ref<number[]>([]);

const displayLyrics = computed(() =>
  media.parsedLyric
    .filter((line) => !line.isBG)
    .map((line, index) => ({
      index,
      text: getLyricLineText(line),
      translation: line.translatedLyric || "",
      romaji: line.romanLyric || line.words.map((word) => word.romanWord ?? "").join(""),
      duet: line.isDuet,
    })),
);

const showTranslation = computed(() => selectedFilters.value.includes("translation"));
const showRomaji = computed(() => selectedFilters.value.includes("romaji"));

const suffix = computed(() => {
  const withSongName = selectedFilters.value.includes("songName");
  const withArtist = selectedFilters.value.includes("artist");
  const track = media.track;
  if ((!withSongName && !withArtist) || !track) return "";
  const songName = track.title;
  const artistName = track.artists.map((artist) => artist.name).join(" / ");
  if (withSongName && withArtist) return `——《${songName}》 - ${artistName}`;
  if (withSongName) return `——《${songName}》`;
  return `—— ${artistName}`;
});

const pickedSet = computed(() => new Set(selectedLines.value));

const isAllSelected = computed(
  () => displayLyrics.value.length > 0 && selectedLines.value.length === displayLyrics.value.length,
);

watch(
  () => props.open,
  (open) => {
    if (open) selectedLines.value = displayLyrics.value.map((line) => line.index);
  },
);

const toggleLine = (index: number, checked: boolean): void => {
  if (!checked) {
    selectedLines.value = selectedLines.value.filter((item) => item !== index);
  } else if (!selectedLines.value.includes(index)) {
    selectedLines.value = [...selectedLines.value, index];
  }
};

const toggleSelectAll = (): void => {
  selectedLines.value = isAllSelected.value ? [] : displayLyrics.value.map((line) => line.index);
};

const invertSelection = (): void => {
  const picked = pickedSet.value;
  selectedLines.value = displayLyrics.value
    .map((line) => line.index)
    .filter((index) => !picked.has(index));
};

const handleCopy = async (): Promise<void> => {
  const separator = selectedFilters.value.includes("emptyLine") ? "\n\n" : "\n";
  let content = displayLyrics.value
    .filter((line) => pickedSet.value.has(line.index))
    .map((line) => {
      const parts = [line.text];
      if (showTranslation.value && line.translation) parts.push(line.translation);
      if (showRomaji.value && line.romaji) parts.push(line.romaji);
      return parts.filter(Boolean).join("\n");
    })
    .filter(Boolean)
    .join(separator);
  if (suffix.value) content += `${separator}${suffix.value}`;
  if (!content) {
    toast.warning(t("player.copyLyric.empty"));
    return;
  }
  await copy(content);
};

const handleCopyRaw = async (): Promise<void> => {
  const content = media.lyricContent?.content;
  if (content) await copy(content);
};

const exporting = ref(false);

const handleExport = async (): Promise<void> => {
  const track = media.track;
  if (exporting.value || !track || !selectedLines.value.length) return;
  exporting.value = true;
  try {
    const blob = await createLyricPoster({
      track,
      lines: displayLyrics.value
        .filter((line) => pickedSet.value.has(line.index))
        .map((line) => ({
          text: line.text,
          translation: showTranslation.value && line.translation ? line.translation : undefined,
          romaji: showRomaji.value && line.romaji ? line.romaji : undefined,
          duet: line.duet,
        })),
      fallbackColor: theme.coverColor,
    });
    const artist = track.artists.map((item) => item.name).join(", ");
    const suffixName = t("player.copyLyric.fileSuffix");
    const fileName = `${track.title} - ${artist} - ${suffixName}.png`.replace(/[\\/:*?"<>|]/g, " ");
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    toast.success(t("player.copyLyric.saved"));
  } catch {
    toast.error(t("player.copyLyric.exportFailed"));
  } finally {
    exporting.value = false;
  }
};
</script>

<template>
  <SDialog
    :open="open"
    :title="t('player.copyLyric.title')"
    width="540px"
    @update:open="emit('update:open', $event)"
  >
    <div class="flex flex-col gap-3">

      <div class="max-h-[46vh] overflow-y-auto flex flex-col">
        <SCheckbox
          v-for="line in displayLyrics"
          :key="line.index"
          :checked="pickedSet.has(line.index)"
          class="w-full! px-2 py-1.5 rounded-md hover:bg-on-surface/5"
          @update:checked="toggleLine(line.index, $event)"
        >
          <div class="flex flex-col gap-0.5 leading-snug">
            <span v-if="line.text" class="text-sm text-on-surface">{{ line.text }}</span>
            <span v-if="showTranslation && line.translation" class="text-xs text-on-surface/60">
              {{ line.translation }}
            </span>
            <span v-if="showRomaji && line.romaji" class="text-xs italic text-on-surface/45">
              {{ line.romaji }}
            </span>
          </div>
        </SCheckbox>
      </div>

      <div class="flex flex-col gap-2 border-t border-outline-variant/30 pt-3">
        <span v-if="suffix" class="text-right text-xs text-on-surface/50 truncate">
          {{ suffix }}
        </span>
        <span class="text-xs text-on-surface/50">{{ t("player.copyLyric.contentLabel") }}</span>
        <div class="flex items-center gap-2">
          <SCheckboxGroup v-model:value="selectedFilters" size="small">
            <SCheckbox value="translation" :label="t('player.copyLyric.translation')" />
            <SCheckbox value="romaji" :label="t('player.copyLyric.romaji')" />
            <SCheckbox value="emptyLine" :label="t('player.copyLyric.emptyLine')" />
            <SCheckbox value="songName" :label="t('player.copyLyric.songName')" />
            <SCheckbox value="artist" :label="t('player.copyLyric.artist')" />
          </SCheckboxGroup>
          <SButton
            variant="secondary"
            size="tiny"
            class="ml-auto shrink-0"
            :disabled="!media.lyricContent"
            @click="handleCopyRaw"
          >
            {{ t("player.copyLyric.copyRaw") }}
          </SButton>
        </div>
      </div>
    </div>

    <template #footer>
      <span class="mr-auto text-xs text-on-surface/50 tabular-nums">
        {{ t("player.copyLyric.selected", { n: selectedLines.length }) }}
      </span>
      <SButton variant="secondary" @click="toggleSelectAll">
        {{ isAllSelected ? t("player.copyLyric.deselectAll") : t("player.copyLyric.selectAll") }}
      </SButton>
      <SButton variant="secondary" @click="invertSelection">
        {{ t("player.copyLyric.invert") }}
      </SButton>
      <SButton
        variant="secondary"
        :loading="exporting"
        :disabled="!selectedLines.length"
        @click="handleExport"
      >
        {{ t("player.copyLyric.exportImage") }}
      </SButton>
      <SButton type="primary" :disabled="!selectedLines.length" @click="handleCopy">
        {{ t("player.copyLyric.copy") }}
      </SButton>
    </template>
  </SDialog>
</template>
