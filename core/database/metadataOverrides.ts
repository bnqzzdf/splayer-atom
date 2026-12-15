import type { Track } from "@shared/types/player";
import type {
  ClassicalMetadataPatch,
  MetadataAuditAlbumItem,
  MetadataAuditIssue,
  MetadataAuditResult,
  TrackClassicalMeta,
} from "@shared/types/library";
import { computeWorkId, extractCatalogToken } from "@main/utils/classicalGrouping";
import { sacdIsoPathFromVirtual } from "@main/utils/localPhysicalSource";
import { getDb, isDbOpen } from "./index";
import {
  getCachedProjection,
  invalidateLibraryProjectionCache,
  setCachedProjection,
} from "./projectionCache";
import { getAllTracks } from "./queries";

interface OverrideRow {
  target_id: string;
  patch_json: string;
}

const parsePatch = (raw: string): ClassicalMetadataPatch | null => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as ClassicalMetadataPatch)
      : null;
  } catch {
    return null;
  }
};

const cleanStringOrNull = (value: string | null | undefined): string | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const cleanPositiveIntOrNull = (value: number | null | undefined): number | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return Number.isInteger(value) && value > 0 ? value : null;
};

const cleanStringArrayOrNull = (
  value: string[] | null | undefined,
): string[] | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const cleaned = [...new Set(value.map((v) => v.trim()).filter(Boolean))];
  return cleaned.length > 0 ? cleaned : null;
};

export const sanitizeClassicalMetadataPatch = (
  patch: ClassicalMetadataPatch,
): ClassicalMetadataPatch => {
  const result: ClassicalMetadataPatch = {};
  const assign = <K extends keyof ClassicalMetadataPatch>(
    key: K,
    value: ClassicalMetadataPatch[K],
  ): void => {
    if (value !== undefined) result[key] = value;
  };
  assign("composer", cleanStringOrNull(patch.composer));
  assign("workTitle", cleanStringOrNull(patch.workTitle));
  assign("movementTitle", cleanStringOrNull(patch.movementTitle));
  assign("movementNumber", cleanPositiveIntOrNull(patch.movementNumber));
  assign("movementTotal", cleanPositiveIntOrNull(patch.movementTotal));
  assign("conductor", cleanStringOrNull(patch.conductor));
  assign("ensemble", cleanStringOrNull(patch.ensemble));
  assign("performers", cleanStringArrayOrNull(patch.performers));
  assign("discSubtitle", cleanStringOrNull(patch.discSubtitle));
  assign("label", cleanStringOrNull(patch.label));
  assign("catalogNumber", cleanStringOrNull(patch.catalogNumber));
  assign("recordingDate", cleanStringOrNull(patch.recordingDate));
  assign("genre", cleanStringOrNull(patch.genre));
  assign("mbWorkId", cleanStringOrNull(patch.mbWorkId));
  assign("mbRecordingId", cleanStringOrNull(patch.mbRecordingId));
  assign("mbReleaseId", cleanStringOrNull(patch.mbReleaseId));
  return result;
};

export const getTrackOverride = (trackId: string): ClassicalMetadataPatch | null => {
  if (!isDbOpen() || !trackId) return null;
  const row = getDb()
    .prepare(
      "SELECT target_id, patch_json FROM metadata_overrides WHERE target_type = 'track' AND target_id = ? LIMIT 1",
    )
    .get(trackId) as OverrideRow | undefined;
  return row ? parsePatch(row.patch_json) : null;
};

export const getAllTrackOverrides = (): Map<string, ClassicalMetadataPatch> => {
  const map = new Map<string, ClassicalMetadataPatch>();
  if (!isDbOpen()) return map;
  const rows = getDb()
    .prepare("SELECT target_id, patch_json FROM metadata_overrides WHERE target_type = 'track'")
    .all() as OverrideRow[];
  for (const row of rows) {
    const patch = parsePatch(row.patch_json);
    if (patch) map.set(row.target_id, patch);
  }
  return map;
};

export const saveTrackOverrides = (
  entries: ReadonlyArray<{ trackId: string; patch: ClassicalMetadataPatch }>,
): number => {
  if (entries.length === 0) return 0;
  const database = getDb();
  const selectExisting = database.prepare(
    "SELECT patch_json FROM metadata_overrides WHERE target_type = 'track' AND target_id = ? LIMIT 1",
  );
  const upsert = database.prepare(`
    INSERT INTO metadata_overrides (target_type, target_id, patch_json, updated_at)
    VALUES ('track', ?, ?, ?)
    ON CONFLICT(target_type, target_id) DO UPDATE SET
      patch_json = excluded.patch_json,
      updated_at = excluded.updated_at
  `);
  const now = Date.now();
  let saved = 0;

  database.transaction(() => {
    for (const entry of entries) {
      const sanitized = sanitizeClassicalMetadataPatch(entry.patch);
      if (Object.keys(sanitized).length === 0) continue;
      const existingRow = selectExisting.get(entry.trackId) as { patch_json: string } | undefined;
      const merged: ClassicalMetadataPatch = {
        ...(existingRow ? (parsePatch(existingRow.patch_json) ?? {}) : {}),
        ...sanitized,
      };
      upsert.run(entry.trackId, JSON.stringify(merged), now);
      saved++;
    }
  })();

  if (saved > 0) invalidateLibraryProjectionCache();
  return saved;
};

export const deleteTrackOverride = (trackId: string): boolean => {
  if (!trackId) return false;
  const res = getDb()
    .prepare("DELETE FROM metadata_overrides WHERE target_type = 'track' AND target_id = ?")
    .run(trackId);
  if (res.changes > 0) invalidateLibraryProjectionCache();
  return res.changes > 0;
};

const applyField = <T>(current: T | undefined, incoming: T | null | undefined): T | undefined => {
  if (incoming === undefined) return current;
  return incoming === null ? undefined : incoming;
};

export const applyOverrideToTrack = (
  track: Track,
  patch: ClassicalMetadataPatch | undefined,
): Track => {
  if (!patch) return track;
  const next: Track = { ...track };

  const setOpt = <K extends keyof Track>(key: K, value: Track[K]): void => {
    if (value === undefined) delete next[key];
    else next[key] = value;
  };

  setOpt("composer", applyField(next.composer, patch.composer));
  setOpt("workTitle", applyField(next.workTitle, patch.workTitle));
  setOpt("movementTitle", applyField(next.movementTitle, patch.movementTitle));
  setOpt("movementNumber", applyField(next.movementNumber, patch.movementNumber));
  setOpt("movementTotal", applyField(next.movementTotal, patch.movementTotal));
  setOpt("conductor", applyField(next.conductor, patch.conductor));
  setOpt("ensemble", applyField(next.ensemble, patch.ensemble));
  setOpt("discSubtitle", applyField(next.discSubtitle, patch.discSubtitle));
  setOpt("label", applyField(next.label, patch.label));
  setOpt("catalogNumber", applyField(next.catalogNumber, patch.catalogNumber));
  setOpt("recordingDate", applyField(next.recordingDate, patch.recordingDate));
  setOpt("genre", applyField(next.genre, patch.genre));

  if (patch.workTitle !== undefined || patch.composer !== undefined) {
    if (next.workTitle) {
      const catalog = extractCatalogToken(next.workTitle) ?? extractCatalogToken(next.title);
      next.workId = computeWorkId(next.composer, next.workTitle, catalog);
    } else if (patch.workTitle === null) {
      delete next.workId;
    }
  }

  return next;
};

const splitNonEmpty = (value: string | undefined): string[] =>
  value ? value.split(/\s*[;/]\s*/).map((v) => v.trim()).filter(Boolean) : [];

export const applyOverrideToTrackClassicalMeta = (
  meta: TrackClassicalMeta,
  patch: ClassicalMetadataPatch | undefined,
): TrackClassicalMeta => {
  if (!patch) return meta;
  const next: TrackClassicalMeta = { ...meta };
  if (patch.composer !== undefined) {
    next.composers = patch.composer === null ? [] : splitNonEmpty(patch.composer);
  }
  if (patch.conductor !== undefined) {
    next.conductors = patch.conductor === null ? [] : splitNonEmpty(patch.conductor);
  }
  if (patch.ensemble !== undefined) {
    next.ensembles = patch.ensemble === null ? [] : splitNonEmpty(patch.ensemble);
  }
  if (patch.performers !== undefined) {
    next.performers = patch.performers === null ? [] : [...patch.performers];
  }
  if (patch.genre !== undefined) {
    next.genres = patch.genre === null ? [] : splitNonEmpty(patch.genre);
  }
  next.workTitle = applyField(next.workTitle, patch.workTitle);
  next.movementTitle = applyField(next.movementTitle, patch.movementTitle);
  next.movementNumber = applyField(next.movementNumber, patch.movementNumber);
  next.movementTotal = applyField(next.movementTotal, patch.movementTotal);
  next.discSubtitle = applyField(next.discSubtitle, patch.discSubtitle);
  next.label = applyField(next.label, patch.label);
  next.catalogNumber = applyField(next.catalogNumber, patch.catalogNumber);
  next.recordingDate = applyField(next.recordingDate, patch.recordingDate);
  next.mbWorkId = applyField(next.mbWorkId, patch.mbWorkId);
  next.mbRecordingId = applyField(next.mbRecordingId, patch.mbRecordingId);
  next.mbReleaseId = applyField(next.mbReleaseId, patch.mbReleaseId);
  if (patch.workTitle !== undefined || patch.composer !== undefined) {
    next.workId = next.workTitle
      ? computeWorkId(next.composers[0], next.workTitle, extractCatalogToken(next.workTitle))
      : undefined;
  }
  return next;
};

type AuditIssueType = Exclude<MetadataAuditIssue, "all" | "missing_any">;

export const getMetadataAudit = (issue: MetadataAuditIssue = "all"): MetadataAuditResult => {
  const cached = getCachedProjection<MetadataAuditResult>(`audit:${issue}`);
  if (cached) return cached;
  const database = getDb();
  const overrides = getAllTrackOverrides();
  const allTracks = getAllTracks();
  const cueContainers = new Set<string>();
  for (const track of allTracks) {
    if (track.cueAudioPath) cueContainers.add(track.cueAudioPath);
  }
  const visible = allTracks.filter((track) => !track.path || !cueContainers.has(track.path));

  const heuristicWorkIds = new Set(
    (
      database
        .prepare("SELECT id FROM works WHERE source = 'heuristic'")
        .all() as Array<{ id: string }>
    ).map((row) => row.id),
  );

  let missingAny = 0;
  let autoGroupedTracks = 0;
  let missingComposer = 0;
  let missingWork = 0;
  let missingPerformer = 0;
  let heuristicOnly = 0;
  let overriddenTracks = 0;

  const albumsMap = new Map<
    string,
    {
      albumId: string;
      albumName: string;
      cover?: string;
      trackCount: number;
      affectedTrackIds: string[];
      issues: Set<AuditIssueType>;
      sampleComposer?: string;
      isReadOnlySource: boolean;
    }
  >();

  for (const track of visible) {
    if (overrides.has(track.id)) overriddenTracks++;

    const trackIssues: AuditIssueType[] = [];
    if (!track.composer?.trim()) {
      missingComposer++;
      trackIssues.push("missing_composer");
    }
    if (!track.workTitle?.trim() && !track.workId) {
      missingWork++;
      trackIssues.push("missing_work");
    } else if (!track.workTitle?.trim() && track.workId && heuristicWorkIds.has(track.workId)) {
      heuristicOnly++;
      trackIssues.push("heuristic_only");
    }

    const hasPerformer =
      Boolean(track.conductor?.trim()) ||
      Boolean(track.ensemble?.trim()) ||
      track.artists.some((artist) => artist.name.trim().length > 0);
    if (!hasPerformer) {
      missingPerformer++;
      trackIssues.push("missing_performer");
    }

    const missingTrackIssues = trackIssues.filter((item) => item !== "heuristic_only");
    const hasMissing = missingTrackIssues.length > 0;
    const isAutoGroupedOnly = !hasMissing && trackIssues.includes("heuristic_only");
    if (hasMissing) missingAny++;
    else if (isAutoGroupedOnly) autoGroupedTracks++;

    const albumId = track.album?.id ?? `unassigned:${track.id}`;
    const albumName = track.album?.name ?? track.title;
    const isReadOnly = Boolean(track.cuePath || sacdIsoPathFromVirtual(track.path));

    const entry = albumsMap.get(albumId) ?? {
      albumId,
      albumName,
      cover: track.cover,
      trackCount: 0,
      affectedTrackIds: [],
      issues: new Set<AuditIssueType>(),
      sampleComposer: track.composer,
      isReadOnlySource: false,
    };
    entry.trackCount++;
    if (!entry.cover && track.cover) entry.cover = track.cover;
    if (!entry.sampleComposer && track.composer) entry.sampleComposer = track.composer;
    if (isReadOnly) entry.isReadOnlySource = true;

    const matchesFilter =
      issue === "all"
        ? trackIssues.length > 0
        : issue === "missing_any"
          ? hasMissing
          : trackIssues.includes(issue);
    if (matchesFilter) {
      entry.affectedTrackIds.push(track.id);
      const recordedIssues = issue === "missing_any" ? missingTrackIssues : trackIssues;
      for (const ti of recordedIssues) entry.issues.add(ti);
    }
    albumsMap.set(albumId, entry);
  }

  const completeTracks = Math.max(0, visible.length - missingAny - autoGroupedTracks);

  const albums: MetadataAuditAlbumItem[] = [...albumsMap.values()]
    .filter((item) => item.affectedTrackIds.length > 0)
    .sort((a, b) => b.affectedTrackIds.length - a.affectedTrackIds.length || a.albumName.localeCompare(b.albumName))
    .map((item) => ({
      albumId: item.albumId,
      albumName: item.albumName,
      cover: item.cover,
      trackCount: item.trackCount,
      affectedTrackCount: item.affectedTrackIds.length,
      affectedTrackIds: item.affectedTrackIds,
      issues: [...item.issues],
      sampleComposer: item.sampleComposer,
      isReadOnlySource: item.isReadOnlySource,
    }));

  return setCachedProjection(`audit:${issue}`, {
    summary: {
      totalTracks: visible.length,
      missingAny,
      completeTracks,
      autoGroupedTracks,
      missingComposer,
      missingWork,
      missingPerformer,
      heuristicOnly,
      overriddenTracks,
    },
    albums,
  });
};
