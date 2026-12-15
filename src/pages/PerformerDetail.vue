<script setup lang="ts">
import type { PerformerDetail, WorkSummary } from "@shared/types/library";
import type { CoverItem } from "@/types/artist";
import { useLibraryStore } from "@/stores/library";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { toast } from "@/composables/useToast";
import { navigateToAlbum } from "@/utils/navigate";
import CoverList from "@/components/list/CoverList.vue";
import IconChevronRight from "~icons/lucide/chevron-right";
import IconDisc3 from "~icons/lucide/disc-3";
import IconLayers from "~icons/lucide/layers";
import IconRefreshCw from "~icons/lucide/refresh-cw";
import IconSearch from "~icons/lucide/search";
import IconTriangleAlert from "~icons/lucide/triangle-alert";
import IconUsers from "~icons/lucide/users";
import IconFavorite from "~icons/material-symbols/favorite-rounded";
import IconFavoriteOutline from "~icons/material-symbols/favorite-outline-rounded";

type DetailTab = "works" | "albums";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const libraryStore = useLibraryStore();
const { isFloatingBar } = useFloatingPlayerBar();

const performerId = computed(() => decodeURIComponent(String(route.params.id ?? "")));
const detail = shallowRef<PerformerDetail | null>(null);
const loading = ref(false);
const error = ref("");
const activeTab = ref<DetailTab>("works");
const workFilter = ref("");
let loadSeq = 0;

const loadDetail = async (): Promise<void> => {
  const id = performerId.value;
  if (!id) return;
  const seq = ++loadSeq;
  loading.value = true;
  error.value = "";
  const result = await libraryStore.getPerformerDetail(id);
  if (seq !== loadSeq) return;
  loading.value = false;
  if (!result.success || !result.data) {
    detail.value = null;
    error.value = result.error ?? "NOT_FOUND";
    return;
  }
  detail.value = result.data;
  if (result.data.works.length === 0 && result.data.albums.length > 0) {
    activeTab.value = "albums";
  }
};

watch(
  performerId,
  () => {
    activeTab.value = "works";
    workFilter.value = "";
    void loadDetail();
  },
  { immediate: true },
);

watch(
  () => libraryStore.revision,
  () => {
    if (detail.value) void loadDetail();
  },
);

const tabs = computed(() => {
  const d = detail.value;
  return [
    { key: "works", label: `${t("classical.performers.tabWorks")} (${d?.works.length ?? 0})` },
    { key: "albums", label: `${t("classical.performers.tabAlbums")} (${d?.albums.length ?? 0})` },
  ];
});

const filteredWorks = computed<WorkSummary[]>(() => {
  const works = detail.value?.works ?? [];
  const q = workFilter.value.trim().toLowerCase();
  if (!q) return works;
  return works.filter((work) =>
    [work.title, work.composerName, work.catalogNumber, ...work.conductors, ...work.ensembles]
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

const openComposer = (composerId?: string): void => {
  if (!composerId) return;
  void router.push({ name: "composer-detail", params: { id: composerId } });
};

const onTabChange = (key: string): void => {
  activeTab.value = key === "albums" ? "albums" : "works";
};

const favoriteBusy = ref(false);
const isPerformerFavorite = computed(() =>
  detail.value ? libraryStore.isFavorite("performer", detail.value.performer.id) : false,
);

const togglePerformerFavorite = async (): Promise<void> => {
  if (!detail.value || favoriteBusy.value) return;
  favoriteBusy.value = true;
  try {
    const liked = await libraryStore.toggleFavorite("performer", detail.value.performer.id);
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
            class="flex size-24 sm:size-32 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-primary"
          >
            <SImg
              v-if="detail.performer.cover"
              :src="detail.performer.cover"
              :alt="detail.performer.name"
              class="size-full"
            />
            <IconUsers v-else class="size-12 opacity-75" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <h1 class="line-clamp-2 break-words text-2xl sm:text-3xl font-bold text-on-surface">
                {{ detail.performer.name }}
              </h1>
              <SButton
                :type="isPerformerFavorite ? 'primary' : 'default'"
                variant="secondary"
                size="small"
                round
                :loading="favoriteBusy"
                @click="togglePerformerFavorite"
              >
                <template #icon>
                  <IconFavorite v-if="isPerformerFavorite" />
                  <IconFavoriteOutline v-else />
                </template>
                {{
                  t(
                    isPerformerFavorite
                      ? "classical.favorites.unfavorite"
                      : "classical.favorites.favorite",
                  )
                }}
              </SButton>
            </div>
            <div class="mt-2 flex flex-wrap items-center gap-1.5">
              <STag
                v-for="role in detail.performer.roles"
                :key="role"
                type="primary"
                size="small"
                round
              >
                {{ t(`classical.roles.${role}`) }}
              </STag>
            </div>
            <div class="mt-2 flex flex-wrap items-center gap-3 text-xs sm:text-sm text-on-surface-variant/60">
              <span class="flex items-center gap-1">
                <IconLayers class="size-3.5" />
                {{ t("classical.composers.worksCount", { count: detail.performer.workCount }) }}
              </span>
              <span class="flex items-center gap-1">
                <IconDisc3 class="size-3.5" />
                {{ t("classical.composers.albumsCount", { count: detail.performer.albumCount }) }}
              </span>
              <span>
                {{ t("common.totalSongs", { count: detail.performer.trackCount }) }}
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
            :item-height="84"
            :buffer-size="4"
            :get-item-key="(item: WorkSummary) => item.id"
            :padding-top="8"
            :padding-bottom="isFloatingBar ? 112 : 32"
            height="100%"
          >
            <template #default="{ item: work }: { item: WorkSummary }">
              <div class="px-5 pb-2">
                <div
                  role="button"
                  tabindex="0"
                  class="group flex cursor-pointer items-center gap-3.5 rounded-xl border border-solid border-primary/12 bg-surface-panel px-4 py-3 text-left transition-all hover:border-primary/35 hover:bg-primary/6"
                  @click="openWork(work)"
                  @keydown.enter="openWork(work)"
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
                      <button
                        v-if="work.composerName"
                        type="button"
                        class="text-xs font-semibold text-primary hover:underline"
                        @click.stop="openComposer(work.composerId)"
                      >
                        {{ work.composerName }}
                      </button>
                      <STag v-if="work.catalogNumber" type="primary" size="small" round>
                        {{ work.catalogNumber }}
                      </STag>
                      <STag type="default" size="small" round>
                        {{ t("classical.works.recordingsBadge", { count: work.recordingCount }) }}
                      </STag>
                    </div>
                    <div
                      class="mt-1 line-clamp-2 break-words text-sm sm:text-base font-semibold text-on-surface group-hover:text-primary"
                    >
                      {{ work.title }}
                    </div>
                  </div>
                  <IconChevronRight
                    class="size-4 shrink-0 text-on-surface-variant/35 group-hover:text-primary"
                  />
                </div>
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
          v-else
          :items="albumItems"
          :padding-x="20"
          :padding-top="8"
          :padding-bottom="24"
          @click="(item) => navigateToAlbum(item.title, { source: 'local', albumId: item.id })"
        />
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
        <div class="mb-3 text-sm">{{ t("classical.performers.notFound") }}</div>
        <SButton variant="secondary" @click="loadDetail">
          <template #icon><IconRefreshCw /></template>
          {{ t("common.retry") }}
        </SButton>
      </div>
    </div>
  </div>
</template>
