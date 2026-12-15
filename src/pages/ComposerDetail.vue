<script setup lang="ts">
import type { ComposerDetail, PerformerSummary, WorkSummary } from "@shared/types/library";
import type { CoverItem } from "@/types/artist";
import { useLibraryStore } from "@/stores/library";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { toast } from "@/composables/useToast";
import { navigateToAlbum } from "@/utils/navigate";
import CoverList from "@/components/list/CoverList.vue";
import IconChevronRight from "~icons/lucide/chevron-right";
import IconDisc3 from "~icons/lucide/disc-3";
import IconFeather from "~icons/lucide/feather";
import IconLayers from "~icons/lucide/layers";
import IconRefreshCw from "~icons/lucide/refresh-cw";
import IconSearch from "~icons/lucide/search";
import IconTriangleAlert from "~icons/lucide/triangle-alert";
import IconUsers from "~icons/lucide/users";
import IconFavorite from "~icons/material-symbols/favorite-rounded";
import IconFavoriteOutline from "~icons/material-symbols/favorite-outline-rounded";

type DetailTab = "works" | "albums" | "performers";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const libraryStore = useLibraryStore();
const { isFloatingBar } = useFloatingPlayerBar();

const composerId = computed(() => decodeURIComponent(String(route.params.id ?? "")));
const detail = shallowRef<ComposerDetail | null>(null);
const loading = ref(false);
const error = ref("");
const activeTab = ref<DetailTab>("works");
const workFilter = ref("");
let loadSeq = 0;

const loadDetail = async (): Promise<void> => {
  const id = composerId.value;
  if (!id) return;
  const seq = ++loadSeq;
  loading.value = true;
  error.value = "";
  const result = await libraryStore.getComposerDetail(id);
  if (seq !== loadSeq) return;
  loading.value = false;
  if (!result.success || !result.data) {
    detail.value = null;
    error.value = result.error ?? "NOT_FOUND";
    return;
  }
  detail.value = result.data;
};

watch(composerId, () => {
  activeTab.value = "works";
  workFilter.value = "";
  void loadDetail();
}, { immediate: true });

watch(
  () => libraryStore.revision,
  () => {
    if (detail.value) void loadDetail();
  },
);

const lifeYearsText = computed(() => {
  const c = detail.value?.composer;
  if (!c) return "";
  if (c.birthYear && c.deathYear) return `${c.birthYear}–${c.deathYear}`;
  if (c.birthYear) return `${c.birthYear}–`;
  return "";
});

const tabs = computed(() => {
  const d = detail.value;
  return [
    { key: "works", label: `${t("classical.composers.tabWorks")} (${d?.works.length ?? 0})` },
    { key: "albums", label: `${t("classical.composers.tabAlbums")} (${d?.albums.length ?? 0})` },
    ...(d?.topPerformers.length
      ? [
          {
            key: "performers",
            label: `${t("classical.composers.tabPerformers")} (${d.topPerformers.length})`,
          },
        ]
      : []),
  ];
});

const filteredWorks = computed<WorkSummary[]>(() => {
  const works = detail.value?.works ?? [];
  const q = workFilter.value.trim().toLowerCase();
  if (!q) return works;
  return works.filter((work) =>
    [work.title, work.catalogNumber, work.formGenre, ...work.conductors, ...work.ensembles]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(q),
  );
});

const albumItems = computed<CoverItem[]>(() =>
  (detail.value?.albums ?? []).map((album) => ({
    id: album.id,
    title: album.name,
    cover: album.cover,
    subtitle: [album.artist, album.yearRange ?? (album.year ? String(album.year) : "")]
      .filter(Boolean)
      .join(" · "),
    badge: album.discCount && album.discCount > 1 ? `${album.discCount} CD` : undefined,
    trackCount: album.trackCount,
  })),
);

const openWork = (work: WorkSummary): void => {
  void router.push({ name: "work-detail", params: { id: work.id } });
};

const openPerformer = (performer: PerformerSummary): void => {
  void router.push({ name: "performer-detail", params: { id: performer.id } });
};

const onTabChange = (key: string): void => {
  activeTab.value = key === "albums" || key === "performers" ? key : "works";
};

const favoriteBusy = ref(false);
const isComposerFavorite = computed(() =>
  detail.value ? libraryStore.isFavorite("composer", detail.value.composer.id) : false,
);

const toggleComposerFavorite = async (): Promise<void> => {
  if (!detail.value || favoriteBusy.value) return;
  favoriteBusy.value = true;
  try {
    const liked = await libraryStore.toggleFavorite("composer", detail.value.composer.id);
    toast.success(t(liked ? "classical.favorites.added" : "classical.favorites.removed"));
  } catch (err) {
    toast.error(err instanceof Error && err.message ? err.message : t("liked.toast.failed"));
  } finally {
    favoriteBusy.value = false;
  }
};

onMounted(() => {
  void libraryStore.loadFavorites();
});
</script>

<template>
  <div class="flex h-full flex-col">
    <template v-if="detail">
      <div class="shrink-0 px-5 pb-2">
        <div class="mt-2 mb-4 flex flex-col gap-4 sm:flex-row sm:items-center">
          <div
            class="flex size-24 sm:size-32 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-primary/10 text-primary"
          >
            <SImg
              v-if="detail.composer.cover"
              :src="detail.composer.cover"
              :alt="detail.composer.name"
              class="size-full"
            />
            <IconFeather v-else class="size-12 opacity-75" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <h1 class="line-clamp-2 break-words text-2xl sm:text-3xl font-bold text-on-surface">
                {{ detail.composer.name }}
              </h1>
              <SButton
                :type="isComposerFavorite ? 'primary' : 'default'"
                variant="secondary"
                size="small"
                round
                :loading="favoriteBusy"
                @click="toggleComposerFavorite"
              >
                <template #icon>
                  <IconFavorite v-if="isComposerFavorite" />
                  <IconFavoriteOutline v-else />
                </template>
                {{
                  t(
                    isComposerFavorite
                      ? "classical.favorites.unfavorite"
                      : "classical.favorites.favorite",
                  )
                }}
              </SButton>
            </div>
            <div class="mt-2 flex flex-wrap items-center gap-2 text-sm text-on-surface-variant/75">
              <span v-if="lifeYearsText" class="tabular-nums">{{ lifeYearsText }}</span>
              <STag v-if="detail.composer.period" type="primary" size="small" round>
                {{ detail.composer.period }}
              </STag>
            </div>
            <div class="mt-2 flex flex-wrap items-center gap-3 text-xs sm:text-sm text-on-surface-variant/60">
              <span class="flex items-center gap-1">
                <IconLayers class="size-3.5" />
                {{ t("classical.composers.worksCount", { count: detail.composer.workCount }) }}
              </span>
              <span class="flex items-center gap-1">
                <IconDisc3 class="size-3.5" />
                {{ t("classical.composers.recordingsCount", { count: detail.composer.recordingCount }) }}
              </span>
              <span>
                {{ t("classical.composers.albumsCount", { count: detail.composer.albumCount }) }}
              </span>
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3">
          <STabs
            :model-value="activeTab"
            :tabs="tabs"
            type="bar"
            size="large"
            @update:model-value="onTabChange"
          />
          <SInput
            v-if="activeTab === 'works' && detail.works.length > 0"
            v-model="workFilter"
            :placeholder="t('classical.works.searchPlaceholder')"
            clearable
            round
            class="w-full sm:w-56"
          >
            <template #prefix>
              <IconSearch class="size-4 text-on-surface-variant/40 shrink-0" />
            </template>
          </SInput>
        </div>
      </div>

      <div class="min-h-0 flex-1">
        <template v-if="activeTab === 'works'">
          <SVirtualList
            v-if="filteredWorks.length > 0"
            :items="filteredWorks"
            :item-height="96"
            :buffer-size="4"
            :get-item-key="(item: WorkSummary) => item.id"
            :padding-top="8"
            :padding-bottom="isFloatingBar ? 112 : 32"
            height="100%"
          >
            <template #default="{ item: work }: { item: WorkSummary }">
              <div class="px-5 pb-2">
                <button
                  type="button"
                  class="group flex w-full items-center gap-3.5 rounded-xl border border-solid border-primary/12 bg-surface-panel px-4 py-3 text-left transition-all hover:border-primary/35 hover:bg-primary/6"
                  @click="openWork(work)"
                >
                  <SImg
                    v-if="work.cover"
                    :src="work.cover"
                    :alt="work.title"
                    class="size-12 shrink-0 rounded-lg"
                  />
                  <div
                    v-else
                    class="flex size-12 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
                  >
                    <IconLayers class="size-5" />
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <STag v-if="work.catalogNumber" type="primary" size="small" round>
                        {{ work.catalogNumber }}
                      </STag>
                      <STag type="default" size="small" round>
                        {{ t("classical.works.recordingsBadge", { count: work.recordingCount }) }}
                      </STag>
                      <STag
                        v-for="fmt in work.formats.slice(0, 3)"
                        :key="fmt"
                        type="default"
                        size="small"
                        round
                      >
                        {{ fmt }}
                      </STag>
                    </div>
                    <div
                      class="mt-1 line-clamp-2 break-words text-sm sm:text-base font-semibold text-on-surface group-hover:text-primary"
                    >
                      {{ work.title }}
                    </div>
                    <div
                      v-if="work.conductors.length || work.ensembles.length"
                      class="mt-0.5 truncate text-xs text-on-surface-variant/65"
                    >
                      {{ [...work.conductors.slice(0, 3), ...work.ensembles.slice(0, 2)].join(" · ") }}
                    </div>
                  </div>
                  <IconChevronRight
                    class="size-4 shrink-0 text-on-surface-variant/35 group-hover:text-primary"
                  />
                </button>
              </div>
            </template>
          </SVirtualList>
          <div
            v-else
            class="flex h-48 items-center justify-center text-sm text-on-surface-variant/50"
          >
            {{ t("classical.works.noMatch") }}
          </div>
        </template>

        <CoverList
          v-else-if="activeTab === 'albums'"
          :items="albumItems"
          :padding-x="20"
          :padding-top="8"
          :padding-bottom="24"
          @click="(item) => navigateToAlbum(item.title, { source: 'local', albumId: item.id })"
        />

        <div
          v-else
          class="h-full overflow-y-auto px-5 pt-2"
          :class="isFloatingBar ? 'pb-28' : 'pb-8'"
        >
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <button
              v-for="performer in detail.topPerformers"
              :key="performer.id"
              type="button"
              class="group flex items-center gap-3 rounded-xl border border-solid border-primary/12 bg-surface-panel p-3 text-left transition-all hover:border-primary/35 hover:bg-primary/6"
              @click="openPerformer(performer)"
            >
              <div
                class="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-primary"
              >
                <SImg
                  v-if="performer.cover"
                  :src="performer.cover"
                  :alt="performer.name"
                  class="size-full"
                />
                <IconUsers v-else class="size-5" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-semibold text-on-surface group-hover:text-primary">
                  {{ performer.name }}
                </div>
                <div class="mt-0.5 flex flex-wrap items-center gap-1">
                  <STag v-for="role in performer.roles.slice(0, 2)" :key="role" size="small" round>
                    {{ t(`classical.roles.${role}`) }}
                  </STag>
                </div>
                <div class="mt-1 truncate text-xs tabular-nums text-on-surface-variant/55">
                  {{ t("classical.composers.worksCount", { count: performer.workCount }) }}
                  · {{ t("classical.composers.albumsCount", { count: performer.albumCount }) }}
                </div>
              </div>
              <IconChevronRight class="size-4 shrink-0 text-on-surface-variant/35 group-hover:text-primary" />
            </button>
          </div>
        </div>
      </div>
    </template>

    <div v-else-if="loading" class="flex flex-1 items-center justify-center">
      <div class="text-center text-on-surface-variant/60">
        <SLoading class="mx-auto mb-3 block text-3xl text-primary/70" />
        <div class="text-sm">{{ t("common.loading") }}</div>
      </div>
    </div>

    <div v-else-if="error" class="flex flex-1 items-center justify-center px-6">
      <div class="text-center text-on-surface-variant/70">
        <IconTriangleAlert class="mx-auto mb-3 size-12 opacity-40" />
        <div class="mb-3 text-sm">{{ t("classical.composers.notFound") }}</div>
        <SButton variant="secondary" @click="loadDetail">
          <template #icon><IconRefreshCw /></template>
          {{ t("common.retry") }}
        </SButton>
      </div>
    </div>
  </div>
</template>
