import { createHash } from "node:crypto";
import { Hono, type Context } from "hono";
import {
  applyBoxSetOverride,
  deleteTracksByDir,
  exportAlbumSidecarMetadata,
  getAlbumClassicalDetail,
  getAlbumList,
  getAlbumTracks,
  getAllTracks,
  getArtistList,
  getArtistTracks,
  getBoxSetDetail,
  getBoxSets,
  getComposerDetail,
  getComposers,
  getFilteredAlbums,
  getFilteredTracks,
  getLibraryDataVersion,
  getLibraryFacets,
  getLocalMetadataStatus,
  getMetadataAudit,
  getPerformerDetail,
  getPerformers,
  getRandomTrack,
  getRandomTracks,
  getTrackClassicalMeta,
  getTrackCount,
  getTracksByIds,
  getWorkDetail,
  getWorks,
  importAlbumSidecarMetadata,
  parseAtomSidecarJson,
  quickSearchLocalLibrary,
  rebuildClassicalIndexes,
  searchTracks,
} from "@main/database";
import type {
  AudioFormatBucket,
  BatchMetadataEditRequest,
  BoxSetOverrideRequest,
  ClassicalPersonRole,
  ContainerFilter,
  LibraryFilterParams,
  MetadataAuditIssue,
  MusicBrainzApplyRequest,
} from "@shared/types/library";
import {
  addPlaylistTracks,
  clearPlaylists,
  createPlaylist,
  deletePlaylist,
  getPlaylist,
  getPlaylists,
  importLegacyPlaylists,
  removePlaylistTracks,
  updatePlaylist,
} from "@main/database/playlists";
import {
  getLibraryLikedTrackIds,
  importLibraryLikedTrackIds,
  setLibraryTrackLiked,
} from "@main/database/libraryLikes";
import { fetchArtistAvatar, prefetchArtistAvatars } from "@main/apis/musicbrainz";
import type {
  LegacyPlaylistRecord,
  PlaylistCreateInput,
  PlaylistUpdateInput,
} from "@shared/types/playlist";
import type { TagEditRequest } from "@shared/types/tagEditor";
import { getPlayer } from "@main/services/engine";
import {
  cancelScan,
  getScanProgress,
  isScanning,
  startScan,
  syncBoxSetRootMaterials,
} from "@main/services/scanner";
import { resolveCoreDirectory } from "@main/services/coreFilesystem";
import {
  hasNestedScanRoots,
  normalizeScanRoot,
  scanRootsOverlap,
} from "@main/services/scanRootValidation";
import { removePinsUnderRoot } from "@main/services/folderBrowser";
import { publishCoreControlEvent } from "@main/services/coreControlEvents";
import { publishLibraryRevision } from "@main/services/libraryRevision";
import {
  batchEditLibraryMetadata,
  readLibraryTags,
  resetLibraryMetadataOverride,
  writeLibraryTags,
} from "@main/services/libraryFiles";
import {
  applyMusicBrainzIdentification,
  identifyAlbumWithMusicBrainz,
} from "@main/services/musicbrainzIdentify";
import { store } from "@main/store";

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const visibleTracks = () => {
  const all = getAllTracks();
  const cueContainers = new Set<string>();
  for (const track of all) {
    if (track.cueAudioPath) cueContainers.add(track.cueAudioPath);
  }
  return all.filter((track) => !track.path || !cueContainers.has(track.path));
};

const page = <T>(items: T[], offset: number, limit: number): { data: T[]; total: number } => {
  const safeOffset = Math.max(0, offset | 0);
  const safeLimit = limit > 0 ? Math.min(limit | 0, 500) : items.length;
  return {
    data: items.slice(safeOffset, safeOffset + safeLimit),
    total: items.length,
  };
};

const VALID_ROLES = new Set<ClassicalPersonRole>([
  "composer",
  "conductor",
  "orchestra",
  "ensemble",
  "soloist",
  "performer",
  "album_artist",
]);
const VALID_FORMATS = new Set<AudioFormatBucket>(["dsd", "hires", "cd", "lossy"]);
const VALID_CONTAINERS = new Set<ContainerFilter>(["single", "multidisc", "boxset", "sacd", "cue"]);
const VALID_AUDIT_ISSUES = new Set<MetadataAuditIssue | "all">([
  "all",
  "missing_any",
  "missing_composer",
  "missing_work",
  "missing_performer",
  "heuristic_only",
]);

const parseFilterParams = (c: Context): LibraryFilterParams => {
  const roleRaw = c.req.query("performerRole") ?? c.req.query("role");
  const formatRaw = c.req.query("format");
  const containerRaw = c.req.query("container");
  const orderRaw = c.req.query("order");
  const params: LibraryFilterParams = {};
  const composerId = c.req.query("composerId")?.trim();
  const performerId = c.req.query("performerId")?.trim();
  const period = c.req.query("period")?.trim();
  const label = c.req.query("label")?.trim();
  const decade = c.req.query("decade")?.trim();
  const q = c.req.query("q")?.trim();
  const sort = c.req.query("sort")?.trim();
  const collapseBoxSetsRaw = c.req.query("collapseBoxSets")?.trim().toLowerCase();
  if (composerId) params.composerId = composerId;
  if (performerId) params.performerId = performerId;
  if (roleRaw && VALID_ROLES.has(roleRaw as ClassicalPersonRole)) {
    params.performerRole = roleRaw as ClassicalPersonRole;
  }
  if (period) params.period = period;
  if (label) params.label = label;
  if (formatRaw && VALID_FORMATS.has(formatRaw as AudioFormatBucket)) {
    params.format = formatRaw as AudioFormatBucket;
  }
  if (containerRaw && VALID_CONTAINERS.has(containerRaw as ContainerFilter)) {
    params.container = containerRaw as ContainerFilter;
  }
  if (decade) params.decade = decade;
  if (q) params.q = q;
  if (sort) params.sort = sort;
  if (orderRaw === "asc" || orderRaw === "desc") params.order = orderRaw;
  if (collapseBoxSetsRaw === "true" || collapseBoxSetsRaw === "1") {
    params.collapseBoxSets = true;
  }
  return params;
};

const hasFilterQuery = (params: LibraryFilterParams): boolean =>
  Boolean(
    params.composerId ||
      params.performerId ||
      params.performerRole ||
      params.period ||
      params.label ||
      params.format ||
      params.container ||
      params.decade ||
      params.q ||
      params.collapseBoxSets,
  );

export const buildAtomCompatRoutes = (): Hono => {
  const api = new Hono();

  const buildLibraryEtag = (cacheKey: string): string => {
    const digest = createHash("sha1").update(cacheKey).digest("hex").slice(0, 16);
    return `W/"lv-${getLibraryDataVersion()}-${digest}"`;
  };

  const jsonWithLibraryEtag = <T>(c: Context, cacheKey: string, producer: () => T) => {
    const etag = buildLibraryEtag(cacheKey);
    c.header("ETag", etag);
    c.header("Cache-Control", "private, no-cache");
    if (c.req.header("if-none-match") === etag) {
      return c.body(null, 304);
    }
    return c.json({ data: producer() });
  };

  const jsonEntityWithLibraryEtag = <T>(
    c: Context,
    cacheKey: string,
    notFoundError: string,
    producer: () => T | null,
  ) => {
    const etag = buildLibraryEtag(cacheKey);
    if (c.req.header("if-none-match") === etag) {
      c.header("ETag", etag);
      c.header("Cache-Control", "private, no-cache");
      return c.body(null, 304);
    }
    const data = producer();
    if (!data) return c.json({ error: notFoundError }, 404);
    c.header("ETag", etag);
    c.header("Cache-Control", "private, no-cache");
    return c.json({ data });
  };

  api.get("/library/tracks", (c) => {
    try {
      const params = parseFilterParams(c);
      const data = hasFilterQuery(params) ? getFilteredTracks(params) : visibleTracks();
      return c.json({ data, total: data.length });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/albums", (c) => {
    try {
      const params = parseFilterParams(c);
      if (hasFilterQuery(params)) return c.json({ data: getFilteredAlbums(params) });
      return jsonWithLibraryEtag(c, "albums", () => getAlbumList());
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/box-sets", (c) => {
    try {
      const params = parseFilterParams(c);
      if (!params.q && !params.sort && !params.order) {
        return jsonWithLibraryEtag(c, "boxSets", () => getBoxSets());
      }
      return c.json({
        data: getBoxSets({
          q: params.q,
          sort: params.sort,
          order: params.order,
        }),
      });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/box-sets/:id", (c) => {
    try {
      const id = c.req.param("id");
      return jsonEntityWithLibraryEtag(c, `boxSet:${id}`, "BOX_SET_NOT_FOUND", () =>
        getBoxSetDetail(id),
      );
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.post("/library/box-sets/override", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<BoxSetOverrideRequest> | null;
    const validActions = new Set(["include", "exclude", "rename", "reset"]);
    if (
      !body ||
      typeof body.action !== "string" ||
      !validActions.has(body.action) ||
      (typeof body.rootDir !== "string" &&
        (!Array.isArray(body.albumIds) || body.albumIds.length === 0))
    ) {
      return c.json({ success: false, error: "box_set_override_invalid" }, 400);
    }
    try {
      const data = applyBoxSetOverride({
        action: body.action as BoxSetOverrideRequest["action"],
        rootDir: typeof body.rootDir === "string" ? body.rootDir : undefined,
        albumIds: Array.isArray(body.albumIds)
          ? body.albumIds.filter((id): id is string => typeof id === "string")
          : undefined,
        title: typeof body.title === "string" ? body.title : undefined,
      });
      if (body.action === "include") {
        const scanDirs = store.get("library.scanDirs");
        if (Array.isArray(scanDirs) && scanDirs.length > 0) {
          const updatedMaterials = await syncBoxSetRootMaterials(scanDirs);
          if (updatedMaterials) {
            publishLibraryRevision();
            return c.json({ success: true, data: getBoxSets() });
          }
        }
      }
      return c.json({ success: true, data });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 400);
    }
  });

  api.get("/library/composers", (c) => {
    try {
      const params = parseFilterParams(c);
      if (!params.q && !params.period && !params.sort && !params.order) {
        return jsonWithLibraryEtag(c, "composers", () => getComposers());
      }
      return c.json({
        data: getComposers({
          q: params.q,
          period: params.period,
          sort: params.sort,
          order: params.order,
        }),
      });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/composers/:id", (c) => {
    try {
      const id = c.req.param("id");
      return jsonEntityWithLibraryEtag(c, `composer:${id}`, "COMPOSER_NOT_FOUND", () =>
        getComposerDetail(id),
      );
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/works", (c) => {
    try {
      const params = parseFilterParams(c);
      if (!hasFilterQuery(params) && !params.sort && !params.order) {
        return jsonWithLibraryEtag(c, "works", () => getWorks());
      }
      return c.json({ data: getWorks(params) });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/works/:id", (c) => {
    try {
      const id = c.req.param("id");
      return jsonEntityWithLibraryEtag(c, `work:${id}`, "WORK_NOT_FOUND", () => getWorkDetail(id));
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/performers", (c) => {
    try {
      const params = parseFilterParams(c);
      if (!params.performerRole && !params.q && !params.sort && !params.order) {
        return jsonWithLibraryEtag(c, "performers", () => getPerformers());
      }
      return c.json({
        data: getPerformers({
          role: params.performerRole,
          q: params.q,
          sort: params.sort,
          order: params.order,
        }),
      });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/performers/:id", (c) => {
    try {
      const id = c.req.param("id");
      return jsonEntityWithLibraryEtag(c, `performer:${id}`, "PERFORMER_NOT_FOUND", () =>
        getPerformerDetail(id),
      );
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/facets", (c) => {
    try {
      const params = parseFilterParams(c);
      if (!hasFilterQuery(params)) {
        return jsonWithLibraryEtag(c, "facets", () => getLibraryFacets());
      }
      return c.json({ data: getLibraryFacets(params) });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/artists", (c) => {
    try {
      return c.json({ data: getArtistList() });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/albums/:albumId/tracks", (c) => {
    try {
      return c.json({
        data: getAlbumTracks(c.req.param("albumId"), c.req.query("name")),
      });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/albums/:albumId/classical", (c) => {
    try {
      const albumId = c.req.param("albumId");
      const name = c.req.query("name");
      return jsonWithLibraryEtag(c, `albumClassical:${albumId}:${name ?? ""}`, () =>
        getAlbumClassicalDetail(albumId, name),
      );
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/albums/:albumId/sidecar-export", (c) => {
    try {
      return c.json({
        data: exportAlbumSidecarMetadata(c.req.param("albumId"), c.req.query("name")),
      });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.post("/library/albums/:albumId/sidecar-import", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const rawSidecar =
      body && typeof body === "object" && "sidecar" in body ? body.sidecar : body;
    const parsed = parseAtomSidecarJson(rawSidecar);
    if (!parsed) {
      return c.json({ success: false, error: "invalid_sidecar_metadata" }, 400);
    }
    try {
      const result = importAlbumSidecarMetadata(
        c.req.param("albumId"),
        parsed,
        c.req.query("name"),
      );
      return c.json({ success: true, data: result });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 400);
    }
  });

  api.get("/library/tracks/:trackId/classical", (c) => {
    try {
      return c.json({ data: getTrackClassicalMeta(c.req.param("trackId")) });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/metadata-status", (c) => {
    try {
      return c.json({ data: getLocalMetadataStatus() });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/audit/missing-metadata", (c) => {
    try {
      const issueRaw = (c.req.query("issue") ?? "all").trim();
      const issue = VALID_AUDIT_ISSUES.has(issueRaw as MetadataAuditIssue | "all")
        ? (issueRaw as MetadataAuditIssue | "all")
        : "all";
      return jsonWithLibraryEtag(c, `audit:${issue}`, () => getMetadataAudit(issue));
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.post("/library/metadata/batch-edit", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<BatchMetadataEditRequest> | null;
    if (
      !body ||
      !Array.isArray(body.trackIds) ||
      body.trackIds.length === 0 ||
      !body.trackIds.every((id) => typeof id === "string" && id.trim().length > 0) ||
      !body.patch ||
      typeof body.patch !== "object" ||
      Array.isArray(body.patch)
    ) {
      return c.json({ success: false, error: "trackIds_and_patch_required" }, 400);
    }
    try {
      const result = await batchEditLibraryMetadata({
        trackIds: body.trackIds,
        patch: body.patch,
        writeBackToFiles: body.writeBackToFiles === true,
      });
      return c.json({ success: true, data: result });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 400);
    }
  });

  api.delete("/library/metadata/overrides/:trackId", (c) => {
    const trackId = c.req.param("trackId")?.trim();
    if (!trackId) return c.json({ success: false, error: "trackId_required" }, 400);
    try {
      const removed = resetLibraryMetadataOverride(trackId);
      return c.json({ success: true, data: { removed } });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 500);
    }
  });

  api.post("/library/albums/:albumId/identify/musicbrainz", async (c) => {
    try {
      const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null;
      const queryName = c.req.query("name");
      const albumName =
        (typeof queryName === "string" && queryName.trim()) ||
        (typeof body?.name === "string" && body.name.trim()) ||
        undefined;
      const data = await identifyAlbumWithMusicBrainz(c.req.param("albumId"), albumName);
      return c.json({ success: true, data });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 500);
    }
  });

  api.post("/library/albums/:albumId/identify/apply", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<MusicBrainzApplyRequest> | null;
    if (
      !body ||
      typeof body.mbReleaseId !== "string" ||
      !body.mbReleaseId.trim() ||
      !Array.isArray(body.trackPatches) ||
      !body.trackPatches.every(
        (entry) =>
          !!entry &&
          typeof entry === "object" &&
          typeof entry.trackId === "string" &&
          entry.trackId.trim().length > 0 &&
          !!entry.patch &&
          typeof entry.patch === "object" &&
          !Array.isArray(entry.patch),
      )
    ) {
      return c.json({ success: false, error: "mbReleaseId_and_trackPatches_required" }, 400);
    }
    try {
      const result = await applyMusicBrainzIdentification(c.req.param("albumId"), {
        mbReleaseId: body.mbReleaseId.trim(),
        trackPatches: body.trackPatches,
        writeBackToFiles: body.writeBackToFiles === true,
      });
      return c.json({ success: true, data: result });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 400);
    }
  });

  api.get("/library/quick-search", (c) => {
    try {
      const query = (c.req.query("q") ?? "").trim();
      const limit = Math.max(1, Math.min(50, Number(c.req.query("limit") ?? 8) || 8));
      return c.json({ data: quickSearchLocalLibrary(query, limit) });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/artists/:artistName/tracks", (c) => {
    try {
      return c.json({ data: getArtistTracks(c.req.param("artistName")) });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/tracks/by-ids", (c) => {
    try {
      const ids = (c.req.query("ids") ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
      return c.json({ data: ids.length === 0 ? [] : getTracksByIds(ids) });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/search", (c) => {
    try {
      const query = (c.req.query("q") ?? "").trim();
      const type = (c.req.query("type") ?? "songs").toLowerCase();
      const offset = Number(c.req.query("offset") ?? 0) || 0;
      const limit = Number(c.req.query("limit") ?? 0) || 0;
      if (!query) return c.json({ data: [], total: 0 });

      const includes = (value: string): boolean =>
        value.toLocaleLowerCase().includes(query.toLocaleLowerCase());
      if (type === "albums") {
        const items = getAlbumList().filter((item) => includes(item.name));
        return c.json(page(items, offset, limit));
      }
      if (type === "artists") {
        const items = getArtistList().filter((item) => includes(item.name));
        return c.json(page(items, offset, limit));
      }
      if (type === "playlists") return c.json({ data: [], total: 0 });
      return c.json(page(searchTracks(query), offset, limit));
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/random", (c) => {
    try {
      const limit = Math.max(1, Math.min(100, Number(c.req.query("limit") ?? 1) || 1));
      return c.json({ data: getRandomTracks(limit) });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/random-one", (c) => {
    try {
      return c.json({ data: getRandomTrack() });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/count", (c) => {
    try {
      return c.json({ data: getTrackCount() });
    } catch (error) {
      return c.json({ error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/scan-dirs", (c) => c.json({ data: store.get("library.scanDirs") }));

  const publishLibraryLikes = (): string[] => {
    const ids = getLibraryLikedTrackIds();
    publishCoreControlEvent({ type: "libraryLikesChanged", data: { ids } });
    return ids;
  };

  api.get("/library/liked", (c) => c.json({ data: getLibraryLikedTrackIds() }));

  api.post("/library/liked", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      trackId?: unknown;
      liked?: unknown;
    } | null;
    if (typeof body?.trackId !== "string" || typeof body.liked !== "boolean") {
      return c.json({ success: false, error: "trackId_and_liked_required" }, 400);
    }
    try {
      setLibraryTrackLiked(body.trackId, body.liked);
      return c.json({ success: true, data: publishLibraryLikes() });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 400);
    }
  });

  api.post("/library/liked/import", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { trackIds?: unknown } | null;
    if (!Array.isArray(body?.trackIds) || !body.trackIds.every((id) => typeof id === "string")) {
      return c.json({ success: false, error: "trackIds_string_array_required" }, 400);
    }
    importLibraryLikedTrackIds(body.trackIds);
    return c.json({ success: true, data: publishLibraryLikes() });
  });

  api.post("/library/scan-dirs", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { dirs?: unknown } | null;
    if (!Array.isArray(body?.dirs) || !body.dirs.every((dir) => typeof dir === "string")) {
      return c.json({ success: false, error: "dirs_string_array_required" }, 400);
    }
    const dirs = body.dirs.map((dir) => dir.trim()).filter(Boolean);
    const next = [...new Set(await Promise.all(dirs.map(normalizeScanRoot)))];
    if (hasNestedScanRoots(next)) {
      return c.json({ success: false, error: "SCAN_DIR_NESTED" }, 409);
    }
    const previous = store.get("library.scanDirs") as string[];
    store.set("library.scanDirs", next);
    for (const removed of previous.filter((dir) => !next.includes(dir))) {
      removePinsUnderRoot(removed);
    }
    publishCoreControlEvent({ type: "libraryRootsChanged", data: { paths: next } });
    return c.json({ success: true, data: next });
  });

  api.post("/library/scan-dirs/add", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { dir?: unknown } | null;
    const requestedDir = typeof body?.dir === "string" ? body.dir.trim() : "";
    if (!requestedDir) return c.json({ success: false, error: "dir_required" }, 400);
    let dir: string;
    try {
      dir = await resolveCoreDirectory(requestedDir);
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 400);
    }
    const dirs = store.get("library.scanDirs") as string[];
    const normalizedDirs = await Promise.all(dirs.map(normalizeScanRoot));
    if (normalizedDirs.includes(dir)) {
      return c.json({ success: false, error: "SCAN_DIR_EXISTS" }, 409);
    }
    if (normalizedDirs.some((existing) => scanRootsOverlap(existing, dir))) {
      return c.json({ success: false, error: "SCAN_DIR_NESTED" }, 409);
    }
    const next = [...dirs, dir];
    store.set("library.scanDirs", next);
    publishCoreControlEvent({ type: "libraryRootsChanged", data: { paths: next } });
    return c.json({ success: true, data: dir });
  });

  api.delete("/library/scan-dirs", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { dir?: unknown } | null;
    const dir = typeof body?.dir === "string" ? body.dir.trim() : "";
    if (!dir) return c.json({ success: false, error: "dir_required" }, 400);
    const dirs = store.get("library.scanDirs") as string[];
    if (!dirs.includes(dir)) return c.json({ success: false, error: "SCAN_DIR_NOT_FOUND" }, 404);
    if (isScanning()) cancelScan();
    const next = dirs.filter((item) => item !== dir);
    store.set("library.scanDirs", next);
    publishCoreControlEvent({ type: "libraryRootsChanged", data: { paths: next } });
    removePinsUnderRoot(dir);
    deleteTracksByDir(dir);
    rebuildClassicalIndexes();
    publishLibraryRevision();
    publishLibraryLikes();
    return c.json({ success: true });
  });

  api.post("/library/tags/read", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { path?: unknown } | null;
    if (typeof body?.path !== "string" || !body.path) {
      return c.json({ success: false, error: "path_required" }, 400);
    }
    try {
      return c.json({ success: true, data: await readLibraryTags(body.path) });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 400);
    }
  });

  api.post("/library/tags/write", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { edits?: unknown } | null;
    if (
      !Array.isArray(body?.edits) ||
      !body.edits.every(
        (edit) =>
          !!edit && typeof edit === "object" && typeof (edit as TagEditRequest).path === "string",
      )
    ) {
      return c.json({ success: false, error: "tag_edits_required" }, 400);
    }
    try {
      return c.json({
        success: true,
        data: await writeLibraryTags(body.edits as TagEditRequest[]),
      });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 400);
    }
  });

  api.get("/library/is-scanning", (c) => c.json({ data: isScanning() }));
  api.get("/library/scan-progress", (c) => c.json({ data: getScanProgress() }));

  api.post("/library/scan", async (c) => {
    try {
      const body = (await c.req.json().catch(() => null)) as { incremental?: boolean } | null;
      const dirs = store.get("library.scanDirs") as string[];
      if (dirs.length === 0) return c.json({ success: false, error: "scan_no_dirs" }, 400);
      const started = startScan(dirs, body?.incremental !== false);
      return started
        ? c.json({ success: true })
        : c.json({ success: false, error: "scan_already_running" }, 409);
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 500);
    }
  });

  api.post("/library/scan/cancel", (c) => {
    try {
      cancelScan();
      return c.json({ success: true });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 500);
    }
  });

  api.get("/library/artists/:artistName/avatar", async (c) => {
    try {
      return c.json({ success: true, data: await fetchArtistAvatar(c.req.param("artistName")) });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 500);
    }
  });

  api.post("/library/artists/avatars", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { names?: unknown } | null;
    if (!Array.isArray(body?.names) || !body.names.every((name) => typeof name === "string")) {
      return c.json({ success: false, error: "names_string_array_required" }, 400);
    }
    try {
      return c.json({ success: true, data: await prefetchArtistAvatars(body.names) });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 500);
    }
  });

  api.get("/playlists", (c) => c.json(getPlaylists()));
  api.get("/playlists/:id", (c) => c.json(getPlaylist(c.req.param("id"))));
  api.post("/playlists", async (c) =>
    c.json(createPlaylist((await c.req.json()) as PlaylistCreateInput)),
  );
  api.patch("/playlists/:id", async (c) =>
    c.json(updatePlaylist(c.req.param("id"), (await c.req.json()) as PlaylistUpdateInput)),
  );
  api.delete("/playlists/:id", (c) => {
    deletePlaylist(c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/playlists/:id/tracks", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { trackIds?: unknown } | null;
    if (!Array.isArray(body?.trackIds) || !body.trackIds.every((id) => typeof id === "string")) {
      return c.json({ error: "trackIds_string_array_required" }, 400);
    }
    return c.json({ count: addPlaylistTracks(c.req.param("id"), body.trackIds) });
  });
  api.delete("/playlists/:id/tracks", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { trackIds?: unknown } | null;
    if (!Array.isArray(body?.trackIds) || !body.trackIds.every((id) => typeof id === "string")) {
      return c.json({ error: "trackIds_string_array_required" }, 400);
    }
    return c.json({ count: removePlaylistTracks(c.req.param("id"), body.trackIds) });
  });
  api.post("/playlists/import-legacy", async (c) => {
    importLegacyPlaylists((await c.req.json()) as LegacyPlaylistRecord[]);
    return c.json({ ok: true });
  });
  api.delete("/playlists", (c) => {
    clearPlaylists();
    return c.json({ ok: true });
  });

  api.get("/output/scan", (c) => {
    try {
      return c.json({ success: true, data: getPlayer().getOutputDevices() });
    } catch (error) {
      return c.json({ success: false, error: errorMessage(error) }, 500);
    }
  });

  return api;
};
