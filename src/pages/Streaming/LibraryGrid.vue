<script setup lang="ts">
defineOptions({ name: "StreamingLibraryGrid" });

import type { CoverItem } from "@/types/artist";
import { useStreamingStore } from "@/stores/streaming";
import { navigateToPlaylist } from "@/utils/navigate";
import {
  albumsToCoverItems,
  artistToCoverItem,
  playlistToCoverItem,
} from "@/utils/format/coverItem";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideUserRound from "~icons/lucide/user-round";
import IconLucideListMusic from "~icons/lucide/list-music";

const props = defineProps<{ category: "albums" | "artists" | "playlists" }>();
const { t } = useI18n();
const router = useRouter();
const streaming = useStreamingStore();
const { isConnected, loading } = storeToRefs(streaming);

const icons = {
  albums: IconLucideDisc3,
  artists: IconLucideUserRound,
  playlists: IconLucideListMusic,
};

onMounted(() => {
  if (isConnected.value && streaming[props.category].length === 0) void streaming.refreshLibrary();
});
watch(isConnected, (connected) => {
  if (connected) void streaming.refreshLibrary();
});

const items = computed<CoverItem[]>(() => {
  if (props.category === "artists") {
    return streaming.artists.map((artist) => ({
      ...artistToCoverItem(artist),
      subtitle: artist.albumCount ? t("common.totalAlbums", { count: artist.albumCount }) : "",
    }));
  }
  if (props.category === "playlists") {
    return streaming.playlists.map((playlist) => ({
      ...playlistToCoverItem(playlist),
      subtitle: playlist.trackCount ? t("common.totalSongs", { count: playlist.trackCount }) : "",
    }));
  }
  return albumsToCoverItems(streaming.albums);
});

const handleClick = (item: CoverItem): void => {
  switch (props.category) {
    case "albums":
      router.push(`/collection/streaming/album/${encodeURIComponent(item.id)}`);
      break;
    case "artists":
      router.push(`/artist/streaming/${encodeURIComponent(item.id)}`);
      break;
    case "playlists":
      navigateToPlaylist(item.id, { source: "streaming", name: item.title });
  }
};
</script>

<template>
  <div class="h-full">
    <CoverList
      v-if="items.length > 0"
      :items="items"
      :type="category === 'artists' ? 'artist' : undefined"
      :min-size="category === 'artists' ? 120 : undefined"
      :padding-x="20"
      :padding-top="8"
      :padding-bottom="20"
      @click="handleClick"
    />
    <div v-else class="h-full flex items-center justify-center">
      <div class="text-center text-on-surface-variant/60">
        <component :is="icons[category]" class="size-12 mx-auto mb-3 opacity-30" />
        <div class="text-sm">
          {{ loading ? t("common.loading") : t("streaming.empty.noResults") }}
        </div>
      </div>
    </div>
  </div>
</template>
