import type { PlaybackOriginType, TrackSource } from "@shared/types/player";
import router from "@/router";

export type NavigableResourceType = Exclude<PlaybackOriginType, "track" | "page">;

export type PlaybackSourcePage = "library" | "liked" | "cloud" | "history";

export type ResourceNavigationTarget =
  | {
      type: NavigableResourceType;
      source?: TrackSource;
      id?: string;
      name?: string;
    }
  | {
      type: "page";
      id?: string;
      name?: string;
    };

const playbackSourcePages = new Set<PlaybackSourcePage>(["library", "liked", "cloud", "history"]);

const resolveResourceId = (target: ResourceNavigationTarget): string | null => {
  if (target.type === "page") {
    const id = target.id?.trim() as PlaybackSourcePage | undefined;
    return id && playbackSourcePages.has(id) ? id : null;
  }
  const source = target.source ?? "local";
  const candidate =
    source === "local" && target.type === "artist"
      ? target.name
      : source === "local" && target.type === "album"
        ? (target.id ?? target.name)
        : target.id;
  return candidate?.trim() || null;
};

export const canNavigateToResource = (target: ResourceNavigationTarget): boolean =>
  resolveResourceId(target) !== null;

export const navigateToResource = (target: ResourceNavigationTarget): boolean => {
  const id = resolveResourceId(target);
  if (!id) return false;
  if (target.type === "page") {
    router.push({ name: id });
    return true;
  }
  const source = target.source ?? "local";
  const name = target.name?.trim();
  const query = name && name !== id ? { name } : undefined;
  if (target.type === "work") {
    router.push({
      name: "work-detail",
      params: { id },
    });
    return true;
  }
  if (target.type === "artist") {
    router.push({
      name: "artist",
      params: { source, id: encodeURIComponent(id) },
      query,
    });
  } else {
    router.push({
      name: "collection",
      params: { source, type: target.type, id: encodeURIComponent(id) },
      query,
    });
  }
  return true;
};

export const navigateToWork = (workId: string | undefined): boolean =>
  navigateToResource({
    type: "work",
    source: "local",
    id: workId,
  });

export const navigateToComposer = (composerId: string | undefined): boolean => {
  const id = composerId?.trim();
  if (!id) return false;
  router.push({ name: "composer-detail", params: { id } });
  return true;
};

export const navigateToAlbum = (
  albumName?: string,
  options: { source?: TrackSource; albumId?: string } = {},
): boolean =>
  navigateToResource({
    type: "album",
    source: options.source,
    id: options.albumId,
    name: albumName,
  });

export const navigateToArtist = (
  artistName?: string,
  options: { source?: TrackSource; artistId?: string } = {},
): boolean =>
  navigateToResource({
    type: "artist",
    source: options.source,
    id: options.artistId,
    name: artistName,
  });

export const navigateToPlaylist = (
  playlistId: string | undefined,
  options: { source?: TrackSource; name?: string } = {},
): boolean =>
  navigateToResource({
    type: "playlist",
    source: options.source,
    id: playlistId,
    name: options.name,
  });

export const navigateToRank = (
  rankId: string | undefined,
  options: { source?: TrackSource; name?: string } = {},
): boolean =>
  navigateToResource({
    type: "rank",
    source: options.source,
    id: rankId,
    name: options.name,
  });
