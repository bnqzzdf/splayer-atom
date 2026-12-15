import path from "node:path";
import type { Track } from "@shared/types/player";
import type {
  AtomSidecarMetadata,
  AtomSidecarTrackEntry,
  ClassicalMetadataPatch,
  SidecarImportResult,
} from "@shared/types/library";
import { normalizeSearchText } from "@main/utils/classicalGrouping";
import { sacdIsoPathFromVirtual } from "@main/utils/localPhysicalSource";
import { getDb, isDbOpen } from "./index";
import { invalidateLibraryProjectionCache } from "./projectionCache";
import {
  getAllTrackOverrides,
  getTrackOverride,
  sanitizeClassicalMetadataPatch,
  saveTrackOverrides,
} from "./metadataOverrides";
import { getAlbumClassicalDetail, getAlbumTracks, getTrackClassicalMeta } from "./queries";
import { rebuildClassicalIndexes } from "./classicalIndex";
import { publishLibraryRevision } from "@main/services/libraryRevision";

export const SIDECAR_FILENAME = "atom-metadata.json";

interface SidecarRow {
  track_id: string;
  source_path: string;
  source_mtime: number;
  patch_json: string;
}

const parsePatchJson = (raw: string): ClassicalMetadataPatch | null => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as ClassicalMetadataPatch)
      : null;
  } catch {
    return null;
  }
};

export const parseAtomSidecarJson = (raw: unknown): AtomSidecarMetadata | null => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1 || !Array.isArray(obj.tracks)) return null;

  const albumObj =
    obj.album && typeof obj.album === "object" && !Array.isArray(obj.album)
      ? (obj.album as Record<string, unknown>)
      : undefined;
  let album: AtomSidecarMetadata["album"];
  if (albumObj) {
    const discSubtitlesRaw =
      albumObj.discSubtitles &&
      typeof albumObj.discSubtitles === "object" &&
      !Array.isArray(albumObj.discSubtitles)
        ? (albumObj.discSubtitles as Record<string, unknown>)
        : undefined;
    const discSubtitles: Record<string, string> = {};
    if (discSubtitlesRaw) {
      for (const [k, v] of Object.entries(discSubtitlesRaw)) {
        if (typeof v === "string" && v.trim()) discSubtitles[k.trim()] = v.trim();
      }
    }
    album = {
      title: typeof albumObj.title === "string" ? albumObj.title.trim() || undefined : undefined,
      label: typeof albumObj.label === "string" ? albumObj.label.trim() || undefined : undefined,
      catalogNumber:
        typeof albumObj.catalogNumber === "string"
          ? albumObj.catalogNumber.trim() || undefined
          : undefined,
      recordingDate:
        typeof albumObj.recordingDate === "string"
          ? albumObj.recordingDate.trim() || undefined
          : undefined,
      boxSetTitle:
        typeof albumObj.boxSetTitle === "string"
          ? albumObj.boxSetTitle.trim() || undefined
          : undefined,
      discSubtitles: Object.keys(discSubtitles).length > 0 ? discSubtitles : undefined,
    };
  }

  const tracks: AtomSidecarTrackEntry[] = [];
  for (const item of obj.tracks) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (!entry.patch || typeof entry.patch !== "object" || Array.isArray(entry.patch)) continue;
    const patch = sanitizeClassicalMetadataPatch(entry.patch as ClassicalMetadataPatch);
    const matchObj =
      entry.match && typeof entry.match === "object" && !Array.isArray(entry.match)
        ? (entry.match as Record<string, unknown>)
        : undefined;
    const match: AtomSidecarTrackEntry["match"] = matchObj
      ? {
          fileName:
            typeof matchObj.fileName === "string" ? matchObj.fileName.trim() || undefined : undefined,
          disc:
            typeof matchObj.disc === "number" && Number.isInteger(matchObj.disc) && matchObj.disc > 0
              ? matchObj.disc
              : undefined,
          track:
            typeof matchObj.track === "number" &&
            Number.isInteger(matchObj.track) &&
            matchObj.track > 0
              ? matchObj.track
              : undefined,
          title:
            typeof matchObj.title === "string" ? matchObj.title.trim() || undefined : undefined,
        }
      : undefined;
    tracks.push({ match, patch });
  }

  return {
    version: 1,
    exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : undefined,
    album,
    tracks,
  };
};

const trackFileName = (track: Track): string | undefined => {
  const source = track.path ?? track.cueAudioPath ?? track.cuePath;
  if (!source) return undefined;
  const iso = sacdIsoPathFromVirtual(source);
  if (iso) {
    const suffix = source.slice(iso.length);
    return `${path.basename(iso)}${suffix}`;
  }
  return path.basename(source);
};

export const buildAlbumLevelPatchForTrack = (
  album: AtomSidecarMetadata["album"],
  track: Track,
): ClassicalMetadataPatch => {
  const base: ClassicalMetadataPatch = {};
  if (!album) return base;
  if (album.label) base.label = album.label;
  if (album.catalogNumber) base.catalogNumber = album.catalogNumber;
  if (album.recordingDate) base.recordingDate = album.recordingDate;
  const discKey = String(track.disc ?? 1);
  const subtitle = album.discSubtitles?.[discKey];
  if (subtitle) base.discSubtitle = subtitle;
  return base;
};

export const matchSidecarEntriesToTracks = (
  sidecar: AtomSidecarMetadata,
  tracks: Track[],
): {
  matched: Array<{ track: Track; patch: ClassicalMetadataPatch }>;
  unmatchedEntries: number;
} => {
  const byFileName = new Map<string, Track>();
  const byDiscTrack = new Map<string, Track>();
  const byTrackOnly = new Map<number, Track[]>();
  const byNormTitle = new Map<string, Track[]>();

  for (const track of tracks) {
    const fn = trackFileName(track);
    if (fn) byFileName.set(fn.toLowerCase(), track);
    if (track.track != null) {
      byDiscTrack.set(`${track.disc ?? 1}:${track.track}`, track);
      const list = byTrackOnly.get(track.track) ?? [];
      list.push(track);
      byTrackOnly.set(track.track, list);
    }
    const normTitle = normalizeSearchText(track.title);
    if (normTitle) {
      const list = byNormTitle.get(normTitle) ?? [];
      list.push(track);
      byNormTitle.set(normTitle, list);
    }
  }

  const matchedMap = new Map<string, { track: Track; patch: ClassicalMetadataPatch }>();
  let unmatchedEntries = 0;

  for (const entry of sidecar.tracks) {
    const m = entry.match;
    let target: Track | undefined;
    if (m?.fileName) {
      target = byFileName.get(m.fileName.toLowerCase());
    }
    if (!target && m?.track != null) {
      if (m.disc != null) {
        target = byDiscTrack.get(`${m.disc}:${m.track}`);
      } else {
        const candidates = byTrackOnly.get(m.track) ?? [];
        if (candidates.length === 1) target = candidates[0];
        else target = byDiscTrack.get(`1:${m.track}`);
      }
    }
    if (!target && m?.title) {
      const candidates = byNormTitle.get(normalizeSearchText(m.title)) ?? [];
      if (candidates.length > 0) target = candidates[0];
    }

    if (!target) {
      unmatchedEntries++;
      continue;
    }

    const albumDefaults = buildAlbumLevelPatchForTrack(sidecar.album, target);
    const merged: ClassicalMetadataPatch = sanitizeClassicalMetadataPatch({
      ...albumDefaults,
      ...entry.patch,
    });
    if (Object.keys(merged).length > 0) {
      matchedMap.set(target.id, { track: target, patch: merged });
    }
  }

  // 若 sidecar 仅提供 album 级公共字段（无逐轨匹配项），也应用到其余轨
  if (sidecar.album) {
    for (const track of tracks) {
      if (matchedMap.has(track.id)) continue;
      const albumDefaults = sanitizeClassicalMetadataPatch(
        buildAlbumLevelPatchForTrack(sidecar.album, track),
      );
      if (Object.keys(albumDefaults).length > 0) {
        matchedMap.set(track.id, { track, patch: albumDefaults });
      }
    }
  }

  return {
    matched: [...matchedMap.values()],
    unmatchedEntries,
  };
};

export const getTrackSidecarPatch = (trackId: string): ClassicalMetadataPatch | null => {
  if (!isDbOpen() || !trackId) return null;
  const row = getDb()
    .prepare("SELECT patch_json FROM sidecar_metadata WHERE track_id = ? LIMIT 1")
    .get(trackId) as { patch_json: string } | undefined;
  return row ? parsePatchJson(row.patch_json) : null;
};

export const getAllTrackSidecarPatches = (): Map<string, ClassicalMetadataPatch> => {
  const map = new Map<string, ClassicalMetadataPatch>();
  if (!isDbOpen()) return map;
  const rows = getDb()
    .prepare("SELECT track_id, patch_json FROM sidecar_metadata")
    .all() as Pick<SidecarRow, "track_id" | "patch_json">[];
  for (const row of rows) {
    const patch = parsePatchJson(row.patch_json);
    if (patch) map.set(row.track_id, patch);
  }
  return map;
};

export const mergeSidecarAndOverride = (
  sidecar: ClassicalMetadataPatch | null | undefined,
  override: ClassicalMetadataPatch | null | undefined,
): ClassicalMetadataPatch | undefined => {
  if (!sidecar && !override) return undefined;
  if (!sidecar) return override ?? undefined;
  if (!override) return sidecar;
  // 确定性优先级：用户 DB 覆盖层 > 便携 sidecar > 音频内嵌标签
  return { ...sidecar, ...override };
};

export const getEffectiveTrackPatch = (trackId: string): ClassicalMetadataPatch | undefined =>
  mergeSidecarAndOverride(getTrackSidecarPatch(trackId), getTrackOverride(trackId));

export const getAllEffectiveTrackPatches = (): Map<string, ClassicalMetadataPatch> => {
  const sidecars = getAllTrackSidecarPatches();
  const overrides = getAllTrackOverrides();
  if (sidecars.size === 0) return overrides;
  if (overrides.size === 0) return sidecars;
  const merged = new Map<string, ClassicalMetadataPatch>(sidecars);
  for (const [trackId, override] of overrides) {
    const combined = mergeSidecarAndOverride(merged.get(trackId), override);
    if (combined) merged.set(trackId, combined);
  }
  return merged;
};

export const replaceSidecarMetadataForTracks = (
  entries: ReadonlyArray<{
    trackId: string;
    sourcePath: string;
    sourceMtime: number;
    patch: ClassicalMetadataPatch;
  }>,
  scopedTrackIds: ReadonlyArray<string>,
): boolean => {
  if (scopedTrackIds.length === 0) return false;
  const database = getDb();
  const existingMap = new Map<string, SidecarRow>();
  for (let start = 0; start < scopedTrackIds.length; start += 200) {
    const chunk = scopedTrackIds.slice(start, start + 200);
    const placeholders = chunk.map(() => "?").join(",");
    const rows = database
      .prepare(
        `SELECT track_id, source_path, source_mtime, patch_json
         FROM sidecar_metadata
         WHERE track_id IN (${placeholders})`,
      )
      .all(...chunk) as SidecarRow[];
    for (const row of rows) existingMap.set(row.track_id, row);
  }

  const incomingMap = new Map<
    string,
    { sourcePath: string; sourceMtime: number; patchJson: string }
  >();
  for (const entry of entries) {
    const clean = sanitizeClassicalMetadataPatch(entry.patch);
    if (Object.keys(clean).length === 0) continue;
    incomingMap.set(entry.trackId, {
      sourcePath: entry.sourcePath,
      sourceMtime: Math.trunc(entry.sourceMtime),
      patchJson: JSON.stringify(clean),
    });
  }

  let changed = false;
  const toDelete: string[] = [];
  for (const trackId of existingMap.keys()) {
    if (!incomingMap.has(trackId)) {
      toDelete.push(trackId);
      changed = true;
    }
  }
  const toUpsert: Array<{
    trackId: string;
    sourcePath: string;
    sourceMtime: number;
    patchJson: string;
  }> = [];
  for (const [trackId, next] of incomingMap) {
    const prev = existingMap.get(trackId);
    if (
      !prev ||
      prev.source_path !== next.sourcePath ||
      prev.source_mtime !== next.sourceMtime ||
      prev.patch_json !== next.patchJson
    ) {
      toUpsert.push({ trackId, ...next });
      changed = true;
    }
  }

  if (!changed) return false;

  const delStmt = database.prepare("DELETE FROM sidecar_metadata WHERE track_id = ?");
  const upsertStmt = database.prepare(`
    INSERT INTO sidecar_metadata (track_id, source_path, source_mtime, patch_json, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(track_id) DO UPDATE SET
      source_path = excluded.source_path,
      source_mtime = excluded.source_mtime,
      patch_json = excluded.patch_json,
      updated_at = excluded.updated_at
  `);
  const now = Date.now();
  database.transaction(() => {
    for (const trackId of toDelete) delStmt.run(trackId);
    for (const item of toUpsert) {
      upsertStmt.run(item.trackId, item.sourcePath, item.sourceMtime, item.patchJson, now);
    }
  })();
  invalidateLibraryProjectionCache();
  return true;
};

export const exportAlbumSidecarMetadata = (
  albumId: string,
  albumName?: string,
): AtomSidecarMetadata => {
  const tracks = getAlbumTracks(albumId, albumName);
  const detail = getAlbumClassicalDetail(albumId, albumName);

  const discSubtitles: Record<string, string> = {};
  for (const [disc, subtitle] of Object.entries(detail.discSubtitles)) {
    if (subtitle.trim()) discSubtitles[String(disc)] = subtitle.trim();
  }

  const albumTitle = tracks[0]?.album?.name || albumName;
  const recordingDate = tracks.find((t) => t.recordingDate)?.recordingDate;

  const trackEntries: AtomSidecarTrackEntry[] = tracks.map((track) => {
    const meta = getTrackClassicalMeta(track.id);
    const patch: ClassicalMetadataPatch = {};
    if (track.composer) patch.composer = track.composer;
    if (track.workTitle) patch.workTitle = track.workTitle;
    if (track.movementTitle) patch.movementTitle = track.movementTitle;
    if (track.movementNumber != null) patch.movementNumber = track.movementNumber;
    if (track.movementTotal != null) patch.movementTotal = track.movementTotal;
    if (track.conductor) patch.conductor = track.conductor;
    if (track.ensemble) patch.ensemble = track.ensemble;
    if (meta && meta.performers.length > 0) patch.performers = meta.performers;
    if (track.discSubtitle) patch.discSubtitle = track.discSubtitle;
    if (track.label) patch.label = track.label;
    if (track.catalogNumber) patch.catalogNumber = track.catalogNumber;
    if (track.recordingDate) patch.recordingDate = track.recordingDate;
    if (track.genre) patch.genre = track.genre;
    if (meta?.mbWorkId) patch.mbWorkId = meta.mbWorkId;
    if (meta?.mbRecordingId) patch.mbRecordingId = meta.mbRecordingId;
    if (meta?.mbReleaseId) patch.mbReleaseId = meta.mbReleaseId;

    return {
      match: {
        fileName: trackFileName(track),
        disc: track.disc ?? 1,
        track: track.track,
        title: track.title,
      },
      patch,
    };
  });

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    album: {
      title: albumTitle || undefined,
      label: detail.label,
      catalogNumber: detail.catalogNumber,
      recordingDate,
      boxSetTitle: detail.boxSetTitle,
      discSubtitles: Object.keys(discSubtitles).length > 0 ? discSubtitles : undefined,
    },
    tracks: trackEntries,
  };
};

export const importAlbumSidecarMetadata = (
  albumId: string,
  sidecar: AtomSidecarMetadata,
  albumName?: string,
): SidecarImportResult => {
  const tracks = getAlbumTracks(albumId, albumName);
  const { matched, unmatchedEntries } = matchSidecarEntriesToTracks(sidecar, tracks);
  if (matched.length === 0) {
    return { matchedTracks: 0, unmatchedEntries, overrideSaved: 0 };
  }

  const overrideSaved = saveTrackOverrides(
    matched.map(({ track, patch }) => ({ trackId: track.id, patch })),
  );
  if (overrideSaved > 0) {
    rebuildClassicalIndexes();
    publishLibraryRevision();
  }
  return {
    matchedTracks: matched.length,
    unmatchedEntries,
    overrideSaved,
  };
};
