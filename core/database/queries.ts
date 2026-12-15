import path from "node:path";
import type { Track, Artist, Album, AudioQuality } from "@shared/types/player";
import type {
  AlbumClassicalDetail,
  AlbumDiscInfo,
  AlbumMaterialItem,
  AlbumMaterialKind,
  AlbumMaterialTier,
  AlbumSummary,
  ArtistSummary,
  LocalMetadataStatus,
  LocalQuickSearchResult,
  TrackClassicalMeta,
} from "@shared/types/library";
import type { LibraryStats } from "@shared/types/stats";
import {
  createLocalAlbumId,
  createLocalAlbumIdFromKey,
  inferDiscNumberFromPath,
  localAlbumKey,
} from "@main/utils/localAlbum";
import {
  canonicalizeComposer,
  extractCatalogToken,
  groupAlbumWorks,
  normalizeCatalogToken,
  normalizeSearchText,
} from "@main/utils/classicalGrouping";
import { getDb } from "./index";
import { getAlbumBoxSetMembershipMap, searchTrackIdsViaFts } from "./classicalIndex";
import {
  getCachedProjection,
  invalidateLibraryProjectionCache,
  setCachedProjection,
} from "./projectionCache";
import {
  applyOverrideToTrack,
  applyOverrideToTrackClassicalMeta,
} from "./metadataOverrides";
import { getAllEffectiveTrackPatches, getEffectiveTrackPatch } from "./sidecarMetadata";
import type { ClassicalMetadataPatch } from "@shared/types/library";

export const CURRENT_METADATA_VERSION = 2;

let lastScanPermissionErrors = 0;
let lastScanIoErrors = 0;
let lastScanIoErrorSamples: string[] = [];

export const setLastScanIoErrors = (
  count: number,
  samples: readonly string[],
  permissionErrors = 0,
): void => {
  lastScanPermissionErrors = permissionErrors;
  lastScanIoErrors = Math.max(0, Math.trunc(count));
  lastScanIoErrorSamples = samples.slice(0, 10);
  invalidateLibraryProjectionCache({ memoryOnlyKey: "metadataStatus:default" });
};

export interface TrackClassicalExtra {
  composers?: string[];
  conductors?: string[];
  ensembles?: string[];
  genres?: string[];
  grouping?: string;
  trackTotal?: number;
  discTotal?: number;
  originalYear?: number;
  comment?: string;
  mbWorkId?: string;
  mbRecordingId?: string;
  mbReleaseId?: string;
  mbReleaseGroupId?: string;
  isrc?: string;
  cueBackingMtime?: number;
}

interface TrackRow {
  id: string;
  path: string;
  cue_path: string | null;
  cue_audio_path: string | null;
  cue_start_ms: number | null;
  cue_end_ms: number | null;
  cue_start_frame75: number | null;
  cue_end_frame75: number | null;
  title: string;
  track?: number;
  disc: number | null;
  artists: string;
  album: string | null;
  duration: number;
  cover: string | null;
  codec: string | null;
  sample_rate: number | null;
  bit_rate: number | null;
  channels: number | null;
  bits_per_sample: number | null;
  file_size: number;
  file_mtime: number | null;
  file_ctime: number | null;
  scanned_at: number;
  composer?: string | null;
  work_id?: string | null;
  work_title?: string | null;
  movement_title?: string | null;
  movement_number?: number | null;
  movement_total?: number | null;
  conductor?: string | null;
  ensemble?: string | null;
  performers_json?: string | null;
  disc_subtitle?: string | null;
  label?: string | null;
  catalog_number?: string | null;
  recording_date?: string | null;
  genre?: string | null;
  metadata_version?: number | null;
  classical_extra_json?: string | null;
}

interface AlbumMaterialRow {
  id: string;
  album_id: string;
  path: string;
  name: string;
  kind: AlbumMaterialKind;
  tier: AlbumMaterialTier;
  size: number;
  mtime: number;
}

const trackOrder = (prefix = ""): string =>
  `COALESCE(${prefix}disc, 1), ${prefix}track IS NULL, ${prefix}track, COALESCE(${prefix}cue_start_ms, 0), ${prefix}path COLLATE NOCASE`;

const libraryOrder = (prefix = ""): string =>
  `json_extract(${prefix}album, '$.name') IS NULL, COALESCE(json_extract(${prefix}album, '$.name'), '') COLLATE NOCASE, ${trackOrder(prefix)}`;

const albumPhysicalSource = (row: Pick<TrackRow, "path" | "cue_path" | "cue_audio_path">): string =>
  row.cue_path ?? row.cue_audio_path ?? row.path;

const parseJsonSafe = <T>(raw: string | null | undefined): T | undefined => {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
};

const rowToTrack = (
  row: TrackRow,
  override?: ClassicalMetadataPatch | null,
): Track => {
  const quality: AudioQuality | undefined =
    row.codec != null
      ? {
          codec: row.codec,
          sampleRate: row.sample_rate ?? 0,
          bitRate: row.bit_rate ?? 0,
          channels: row.channels ?? 0,
          bitsPerSample: row.bits_per_sample ?? 0,
        }
      : undefined;

  const album = row.album ? (JSON.parse(row.album) as Album) : undefined;
  if (album?.name) album.id = createLocalAlbumId(album.name, albumPhysicalSource(row));
  const disc =
    row.disc ??
    inferDiscNumberFromPath(row.cue_audio_path ?? row.cue_path ?? row.path) ??
    inferDiscNumberFromPath(row.cue_path ?? row.path);

  const track: Track = {
    id: row.id,
    source: "local",
    path: row.path,
    cuePath: row.cue_path ?? undefined,
    cueAudioPath: row.cue_audio_path ?? undefined,
    cueStartMs: row.cue_start_ms ?? undefined,
    cueEndMs: row.cue_end_ms ?? undefined,
    cueStartFrame75: row.cue_start_frame75 ?? undefined,
    cueEndFrame75: row.cue_end_frame75 ?? undefined,
    title: row.title,
    track: row.track ?? undefined,
    disc,
    artists: JSON.parse(row.artists) as Artist[],
    album,
    duration: row.duration,
    cover: row.cover ?? undefined,
    fileSize: row.file_size ?? undefined,
    mtime: row.file_mtime ?? undefined,
    ctime: row.file_ctime ?? undefined,
    quality,
  };

  if (row.composer) track.composer = row.composer;
  if (row.work_id) track.workId = row.work_id;
  if (row.work_title) track.workTitle = row.work_title;
  if (row.movement_title) track.movementTitle = row.movement_title;
  if (row.movement_number != null) track.movementNumber = row.movement_number;
  if (row.movement_total != null) track.movementTotal = row.movement_total;
  if (row.conductor) track.conductor = row.conductor;
  if (row.ensemble) track.ensemble = row.ensemble;
  if (row.disc_subtitle) track.discSubtitle = row.disc_subtitle;
  if (row.label) track.label = row.label;
  if (row.catalog_number) track.catalogNumber = row.catalog_number;
  if (row.recording_date) track.recordingDate = row.recording_date;
  if (row.genre) track.genre = row.genre;

  return override ? applyOverrideToTrack(track, override) : track;
};

const rowsToTracks = (rows: TrackRow[]): Track[] => {
  if (rows.length === 0) return [];
  const overrides = getAllEffectiveTrackPatches();
  if (overrides.size === 0) return rows.map((row) => rowToTrack(row));
  return rows.map((row) => rowToTrack(row, overrides.get(row.id)));
};

const rowToMaterial = (row: AlbumMaterialRow): AlbumMaterialItem => ({
  id: row.id,
  albumId: row.album_id,
  path: row.path,
  name: row.name,
  kind: row.kind,
  tier: row.tier,
  size: row.size,
  mtime: row.mtime,
});

export const getAllTracks = (): Track[] => {
  const rows = getDb()
    .prepare(`SELECT * FROM tracks ORDER BY ${libraryOrder()}`)
    .all() as TrackRow[];
  return rowsToTracks(rows);
};

export const hasTrackPath = (filePath: string): boolean => {
  if (!filePath) return false;
  const row = getDb().prepare("SELECT 1 FROM tracks WHERE path = ? LIMIT 1").get(filePath);
  return Boolean(row);
};

export const getKnownTrackPaths = (paths: string[]): Set<string> => {
  const unique = [...new Set(paths.filter(Boolean))];
  const known = new Set<string>();
  if (unique.length === 0) return known;
  const database = getDb();
  for (let start = 0; start < unique.length; start += 200) {
    const chunk = unique.slice(start, start + 200);
    const placeholders = chunk.map(() => "?").join(",");
    const rows = database
      .prepare(`SELECT path FROM tracks WHERE path IN (${placeholders})`)
      .all(...chunk) as { path: string }[];
    for (const row of rows) known.add(row.path);
  }
  return known;
};

export const getTracksByPhysicalPaths = (paths: string[]): Track[] => {
  const requested = [...new Set(paths.map((value) => path.resolve(value)))];
  if (requested.length === 0) return [];
  const result = new Map<string, Track>();
  const database = getDb();

  for (let start = 0; start < requested.length; start += 200) {
    const chunk = requested.slice(start, start + 200);
    const values = chunk.map(() => "(?)").join(",");
    const rows = database
      .prepare(
        `WITH requested(path) AS (VALUES ${values})
         SELECT * FROM (
           SELECT t.* FROM requested r JOIN tracks t ON t.path = r.path
           UNION
           SELECT t.* FROM requested r JOIN tracks t ON t.cue_path = r.path
           UNION
           SELECT t.* FROM requested r JOIN tracks t ON t.cue_audio_path = r.path
           UNION
           SELECT t.* FROM requested r JOIN tracks t
             ON t.path >= r.path || '|Track' AND t.path < r.path || '|Tracl'
           WHERE lower(substr(r.path, -4)) = '.iso'
         )
         ORDER BY ${trackOrder()}`,
      )
      .all(...chunk) as TrackRow[];
    for (const track of rowsToTracks(rows)) {
      result.set(track.id, track);
    }
  }
  return [...result.values()];
};

const excludeCueContainer = (col = "path"): string =>
  `${col} NOT IN (SELECT cue_audio_path FROM tracks WHERE cue_audio_path IS NOT NULL)`;

export const getTrackCount = (): number => {
  const row = getDb()
    .prepare(`SELECT COUNT(*) as count FROM tracks WHERE ${excludeCueContainer()}`)
    .get() as { count: number };
  return row.count;
};

export const getRandomTrack = (): Track | null => {
  const row = getDb()
    .prepare(`SELECT * FROM tracks WHERE ${excludeCueContainer()} ORDER BY RANDOM() LIMIT 1`)
    .get() as TrackRow | undefined;
  return row ? rowToTrack(row, getEffectiveTrackPatch(row.id)) : null;
};

export const getRandomTracks = (limit: number): Track[] => {
  const safe = Math.max(0, Math.min(limit | 0, 500));
  if (safe === 0) return [];
  const rows = getDb()
    .prepare(`SELECT * FROM tracks WHERE ${excludeCueContainer()} ORDER BY RANDOM() LIMIT ?`)
    .all(safe) as TrackRow[];
  return rowsToTracks(rows);
};

export interface FileRecord {
  path: string;
  mtime: number;
  size: number;
  cover: string | null;
  metadataVersion: number;
}

const directoryCondition = (column: "path" | "cue_path", dirs: string[]) => {
  const prefixes = [...new Set(dirs.map((dir) => path.resolve(dir)))].map((dir) =>
    dir.endsWith(path.sep) ? dir : dir + path.sep,
  );
  return {
    where: prefixes.map(() => `(${column} >= ? AND ${column} < ?)`).join(" OR ") || "0",
    params: prefixes.flatMap((prefix) => [
      prefix,
      prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1),
    ]),
  };
};

export const getFileRecords = (dirs: string[]): FileRecord[] => {
  const { where, params } = directoryCondition("path", dirs);
  const rows = getDb()
    .prepare(
      `SELECT path, cue_path AS cuePath, COALESCE(file_mtime, 0) as mtime, file_size as size, cover, COALESCE(metadata_version, 1) AS metadataVersion
       FROM tracks WHERE ${where}`,
    )
    .all(...params) as (FileRecord & { cuePath: string | null })[];
  return rows.flatMap(({ cuePath, ...record }) => (cuePath === null ? [record] : []));
};

export const getCoverSourcePath = (cover: string): string | null => {
  const row = getDb()
    .prepare(
      `SELECT path, cue_audio_path
       FROM tracks
       WHERE cover = ?
       ORDER BY cue_audio_path IS NOT NULL, scanned_at
       LIMIT 1`,
    )
    .get(cover) as Pick<TrackRow, "path" | "cue_audio_path"> | undefined;
  return row ? (row.cue_audio_path ?? row.path) : null;
};

export interface UpsertTrack {
  id: string;
  path: string;
  cuePath?: string;
  cueAudioPath?: string;
  cueStartMs?: number;
  cueEndMs?: number;
  cueStartFrame75?: number;
  cueEndFrame75?: number;
  title: string;
  track?: number;
  disc?: number;
  artists: Artist[];
  album?: Album;
  duration: number;
  cover?: string;
  codec?: string;
  sampleRate?: number;
  bitRate?: number;
  channels?: number;
  bitsPerSample?: number;
  fileSize: number;
  mtime: number;
  ctime: number;
  composer?: string;
  workId?: string;
  workTitle?: string;
  movementTitle?: string;
  movementNumber?: number;
  movementTotal?: number;
  conductor?: string;
  ensemble?: string;
  performers?: string[];
  discSubtitle?: string;
  label?: string;
  catalogNumber?: string;
  recordingDate?: string;
  genre?: string;
  metadataVersion?: number;
  classicalExtra?: TrackClassicalExtra;
}

export const upsertTracks = (tracks: UpsertTrack[]): void => {
  if (tracks.length === 0) return;
  const d = getDb();
  const stmt = d.prepare(`
    INSERT OR REPLACE INTO tracks
      (id, path, cue_path, cue_audio_path, cue_start_ms, cue_end_ms, cue_start_frame75, cue_end_frame75,
       title, track, disc, artists, album, duration, cover, codec, sample_rate, bit_rate, channels, bits_per_sample,
       file_size, file_mtime, file_ctime, scanned_at,
       composer, work_id, work_title, movement_title, movement_number, movement_total,
       conductor, ensemble, performers_json, disc_subtitle, label, catalog_number, recording_date, genre,
       metadata_version, classical_extra_json)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const getAddedAt = d.prepare(
    "SELECT scanned_at AS addedAt FROM tracks WHERE id = ? OR path = ? LIMIT 1",
  );
  const now = Date.now();
  const tx = d.transaction(() => {
    for (const t of tracks) {
      const existing = getAddedAt.get(t.id, t.path) as { addedAt: number } | undefined;
      const hasExtra = t.classicalExtra && Object.values(t.classicalExtra).some((v) => v !== undefined);
      stmt.run(
        t.id,
        t.path,
        t.cuePath ?? null,
        t.cueAudioPath ?? null,
        t.cueStartMs ?? null,
        t.cueEndMs ?? null,
        t.cueStartFrame75 ?? null,
        t.cueEndFrame75 ?? null,
        t.title,
        t.track ?? null,
        t.disc ?? null,
        JSON.stringify(t.artists),
        t.album ? JSON.stringify(t.album) : null,
        t.duration,
        t.cover ?? null,
        t.codec ?? null,
        t.sampleRate ?? null,
        t.bitRate ?? null,
        t.channels ?? null,
        t.bitsPerSample ?? null,
        t.fileSize,
        t.mtime,
        t.ctime,
        existing?.addedAt ?? now,
        t.composer ?? null,
        t.workId ?? null,
        t.workTitle ?? null,
        t.movementTitle ?? null,
        t.movementNumber ?? null,
        t.movementTotal ?? null,
        t.conductor ?? null,
        t.ensemble ?? null,
        t.performers && t.performers.length > 0 ? JSON.stringify(t.performers) : null,
        t.discSubtitle ?? null,
        t.label ?? null,
        t.catalogNumber ?? null,
        t.recordingDate ?? null,
        t.genre ?? null,
        t.metadataVersion ?? CURRENT_METADATA_VERSION,
        hasExtra ? JSON.stringify(t.classicalExtra) : null,
      );
    }
  });
  tx();
  invalidateLibraryProjectionCache();
};

export const getCueTrackPathsByDirs = (dirs: string[]): string[] => {
  const { where, params } = directoryCondition("cue_path", dirs);
  const rows = getDb()
    .prepare(`SELECT path FROM tracks WHERE ${where}`)
    .all(...params) as {
    path: string;
  }[];
  return rows.map((row) => row.path);
};

export const getCueTracksByDirs = (dirs: string[]): Track[] => {
  const { where, params } = directoryCondition("cue_path", dirs);
  const rows = getDb()
    .prepare(`SELECT * FROM tracks WHERE ${where}`)
    .all(...params) as TrackRow[];
  return rowsToTracks(rows);
};

const deleteTracksWhere = (whereClause: string, paramSets: readonly string[][]): void => {
  const database = getDb();
  const removeMemberships = database.prepare(
    `DELETE FROM playlist_tracks
     WHERE playlist_id IN (SELECT id FROM playlists WHERE type = 'local')
       AND track_id IN (SELECT id FROM tracks WHERE ${whereClause})`,
  );
  const removeLikes = database.prepare(
    `DELETE FROM library_likes WHERE track_id IN (SELECT id FROM tracks WHERE ${whereClause})`,
  );
  const removeOverrides = database.prepare(
    `DELETE FROM metadata_overrides
     WHERE target_type = 'track'
       AND target_id IN (SELECT id FROM tracks WHERE ${whereClause})`,
  );
  const removeSidecars = database.prepare(
    `DELETE FROM sidecar_metadata
     WHERE track_id IN (SELECT id FROM tracks WHERE ${whereClause})`,
  );
  const removeTracks = database.prepare(`DELETE FROM tracks WHERE ${whereClause}`);
  database.transaction(() => {
    for (const args of paramSets) {
      removeMemberships.run(...args);
      removeLikes.run(...args);
      removeOverrides.run(...args);
      removeSidecars.run(...args);
      removeTracks.run(...args);
    }
  })();
  invalidateLibraryProjectionCache();
};

export const deleteTracksByPaths = (paths: string[]): void => {
  if (paths.length === 0) return;
  deleteTracksWhere(
    "path = ? OR cue_audio_path = ? OR cue_path = ?",
    paths.map((p) => [p, p, p]),
  );
};

export const deleteTracksByDir = (dir: string): void => {
  const prefix = dir.endsWith("/") || dir.endsWith("\\") ? dir : dir + path.sep;
  const pattern = prefix.replace(/[\\%_]/g, "\\$&") + "%";
  deleteTracksWhere(
    "path LIKE ? ESCAPE '\\' OR cue_path LIKE ? ESCAPE '\\' OR cue_audio_path LIKE ? ESCAPE '\\'",
    [[pattern, pattern, pattern]],
  );
  getDb()
    .prepare("DELETE FROM album_materials WHERE path LIKE ? ESCAPE '\\'")
    .run(pattern);
  invalidateLibraryProjectionCache();
};

export const getAlbumMaterials = (albumId: string): AlbumMaterialItem[] => {
  const rows = getDb()
    .prepare(
      `SELECT id, album_id, path, name, kind, tier, size, mtime
       FROM album_materials
       WHERE album_id = ?
       ORDER BY CASE WHEN tier = 'primary' THEN 0 ELSE 1 END,
                CASE kind
                  WHEN 'booklet_pdf' THEN 0
                  WHEN 'scan_image' THEN 1
                  WHEN 'liner_text' THEN 2
                  WHEN 'rip_log' THEN 3
                  ELSE 4
                END,
                name COLLATE NOCASE`,
    )
    .all(albumId) as AlbumMaterialRow[];
  return rows.map(rowToMaterial);
};

export const replaceAlbumMaterialsForAlbums = (
  byAlbum: ReadonlyMap<string, AlbumMaterialItem[]>,
): void => {
  if (byAlbum.size === 0) return;
  const database = getDb();
  const clearAlbum = database.prepare("DELETE FROM album_materials WHERE album_id = ?");
  const upsert = database.prepare(`
    INSERT OR REPLACE INTO album_materials
      (id, album_id, path, name, kind, tier, size, mtime)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  database.transaction(() => {
    for (const [albumId, items] of byAlbum) {
      clearAlbum.run(albumId);
      for (const item of items) {
        upsert.run(
          item.id,
          albumId,
          item.path,
          item.name,
          item.kind,
          item.tier,
          item.size,
          item.mtime,
        );
      }
    }
  })();
  invalidateLibraryProjectionCache();
};

const matchesQuery = (
  haystack: string | undefined,
  normalizedQuery: string,
  catalogQuery: string | undefined,
): boolean => {
  if (!haystack) return false;
  if (normalizeSearchText(haystack).includes(normalizedQuery)) return true;
  if (catalogQuery) {
    const token = extractCatalogToken(haystack);
    if (token && normalizeCatalogToken(token).includes(catalogQuery)) return true;
  }
  return false;
};

const trackMatchesSearch = (
  track: Track,
  normalizedQuery: string,
  catalogQuery: string | undefined,
  canonicalQueryComposer: string | undefined,
): boolean => {
  if (matchesQuery(track.title, normalizedQuery, catalogQuery)) return true;
  if (matchesQuery(track.album?.name, normalizedQuery, catalogQuery)) return true;
  if (matchesQuery(track.album?.artist, normalizedQuery, catalogQuery)) return true;
  if (matchesQuery(track.composer, normalizedQuery, catalogQuery)) return true;
  if (matchesQuery(track.workTitle, normalizedQuery, catalogQuery)) return true;
  if (matchesQuery(track.movementTitle, normalizedQuery, catalogQuery)) return true;
  if (matchesQuery(track.conductor, normalizedQuery, catalogQuery)) return true;
  if (matchesQuery(track.ensemble, normalizedQuery, catalogQuery)) return true;
  if (matchesQuery(track.discSubtitle, normalizedQuery, catalogQuery)) return true;
  if (matchesQuery(track.label, normalizedQuery, catalogQuery)) return true;
  if (matchesQuery(track.catalogNumber, normalizedQuery, catalogQuery)) return true;
  if (track.artists.some((artist) => matchesQuery(artist.name, normalizedQuery, catalogQuery))) {
    return true;
  }
  if (canonicalQueryComposer) {
    if (canonicalizeComposer(track.composer) === canonicalQueryComposer) return true;
    if (track.artists.some((artist) => canonicalizeComposer(artist.name) === canonicalQueryComposer)) {
      return true;
    }
  }
  return false;
};

export const searchTracks = (query: string): Track[] => {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return [];

  const catalogToken = extractCatalogToken(query);
  const catalogQuery = catalogToken ? normalizeCatalogToken(catalogToken) : undefined;
  const canonicalQueryComposer = canonicalizeComposer(query);

  const ftsIds = searchTrackIdsViaFts(query) ?? [];
  const ftsRank = new Map(ftsIds.map((id, idx) => [id, idx]));

  const rows = getDb()
    .prepare(`SELECT * FROM tracks WHERE ${excludeCueContainer()} ORDER BY ${libraryOrder()}`)
    .all() as TrackRow[];
  const matched = rowsToTracks(rows).filter(
    (track) =>
      ftsRank.has(track.id) ||
      trackMatchesSearch(track, normalizedQuery, catalogQuery, canonicalQueryComposer),
  );

  // FTS5 命中按相关性排前，并保留中文/词中子串命中避免回归
  if (ftsRank.size > 0) {
    matched.sort((a, b) => {
      const ra = ftsRank.get(a.id);
      const rb = ftsRank.get(b.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return 0;
    });
  }
  return matched;
};

const formatYearRange = (years: Set<number>): string | undefined => {
  if (years.size === 0) return undefined;
  let min = Infinity;
  let max = -Infinity;
  for (const year of years) {
    if (year < min) min = year;
    if (year > max) max = year;
  }
  return min === max ? String(min) : `${min}–${max}`;
};

const extractYear = (value: string | undefined): number | undefined => {
  if (!value) return undefined;
  const match = value.trim().match(/^(\d{4})/);
  if (!match) return undefined;
  const year = Number(match[1]);
  return Number.isInteger(year) && year > 0 ? year : undefined;
};

export const getAlbumList = (): AlbumSummary[] => {
  const cached = getCachedProjection<AlbumSummary[]>("albumList:default", { persistent: true });
  if (cached) return cached;
  const database = getDb();
  const rows = database
    .prepare(
      `SELECT id, path, cue_path, cue_audio_path, disc, album, artists, cover, scanned_at,
              composer, label, recording_date
       FROM tracks
       WHERE album IS NOT NULL AND json_valid(album)
         AND json_extract(album, '$.name') IS NOT NULL
         AND ${excludeCueContainer()}`,
    )
    .all() as Pick<
    TrackRow,
    | "id"
    | "path"
    | "cue_path"
    | "cue_audio_path"
    | "disc"
    | "album"
    | "artists"
    | "cover"
    | "scanned_at"
    | "composer"
    | "label"
    | "recording_date"
  >[];
  const overrides = getAllEffectiveTrackPatches();
  const boxMemberships = getAlbumBoxSetMembershipMap();

  const bookletAlbums = new Set(
    (
      database
        .prepare("SELECT DISTINCT album_id FROM album_materials WHERE kind = 'booklet_pdf'")
        .all() as { album_id: string }[]
    ).map((row) => row.album_id),
  );

  const albumIds = new Map<string, string>();
  const albums = new Map<
    string,
    {
      id: string;
      name: string;
      cover?: string;
      artists: Map<string, string>;
      composers: Map<string, string>;
      discs: Set<number>;
      years: Set<number>;
      label?: string;
      trackCount: number;
      year?: number;
      addedAt: number;
    }
  >();
  for (const row of rows) {
    if (!row.album) continue;
    const album = JSON.parse(row.album) as Album;
    if (!album.name) continue;
    const sourcePath = albumPhysicalSource(row);
    const key = localAlbumKey(album.name, sourcePath);
    let id = albumIds.get(key);
    if (id === undefined) {
      id = createLocalAlbumIdFromKey(key);
      albumIds.set(key, id);
    }
    const existing = albums.get(id) ?? {
      id,
      name: album.name,
      cover: undefined,
      artists: new Map<string, string>(),
      composers: new Map<string, string>(),
      discs: new Set<number>(),
      years: new Set<number>(),
      label: undefined,
      trackCount: 0,
      year: undefined,
      addedAt: row.scanned_at,
    };
    if (!existing.cover && row.cover) existing.cover = row.cover;
    existing.trackCount++;
    existing.addedAt = Math.min(existing.addedAt, row.scanned_at);
    const disc =
      row.disc ??
      inferDiscNumberFromPath(row.cue_audio_path ?? row.cue_path ?? row.path) ??
      inferDiscNumberFromPath(row.cue_path ?? row.path) ??
      1;
    existing.discs.add(disc);
    if (album.year != null) {
      existing.year = Math.max(existing.year ?? 0, album.year);
      existing.years.add(album.year);
    }
    const override = overrides.get(row.id);
    const effectiveRecDate =
      override?.recordingDate !== undefined
        ? (override.recordingDate ?? undefined)
        : (row.recording_date ?? undefined);
    const effectiveLabel =
      override?.label !== undefined ? (override.label ?? undefined) : (row.label ?? undefined);
    const effectiveComposer =
      override?.composer !== undefined
        ? (override.composer ?? undefined)
        : (row.composer ?? undefined);
    const recYear = extractYear(effectiveRecDate);
    if (recYear != null) existing.years.add(recYear);
    if (!existing.label && effectiveLabel?.trim()) existing.label = effectiveLabel.trim();
    if (effectiveComposer?.trim()) {
      const name = effectiveComposer.trim();
      existing.composers.set(name.toLocaleLowerCase(), name);
    }
    const albumArtists = album.artist
      ? [{ name: album.artist }]
      : (JSON.parse(row.artists) as Artist[]);
    for (const artist of albumArtists) {
      const name = artist.name.trim();
      if (name) existing.artists.set(name.toLocaleLowerCase(), name);
    }
    albums.set(id, existing);
  }
  const result = [...albums.values()].map(({ artists, composers, discs, years, label, ...album }) => {
    const summary: AlbumSummary = {
      ...album,
      artist: [...artists.values()].join(" / "),
    };
    if (discs.size > 0) summary.discCount = discs.size;
    const yearRange = formatYearRange(years);
    if (yearRange) summary.yearRange = yearRange;
    if (label) summary.label = label;
    if (bookletAlbums.has(album.id)) summary.hasBooklet = true;
    if (composers.size > 0) {
      summary.composerSummary = [...composers.values()].slice(0, 3).join(" / ");
    }
    const box = boxMemberships.get(album.id);
    if (box) {
      summary.boxSetId = box.boxSetId;
      summary.boxSetTitle = box.boxSetTitle;
      summary.boxSetDiscOrder = box.discOrder;
    }
    return summary;
  });
  return setCachedProjection("albumList:default", result, { persistent: true });
};

export const getArtistList = (): ArtistSummary[] => {
  const rows = getDb()
    .prepare(
      `SELECT
         json_extract(a.value, '$.name') AS name,
         COUNT(DISTINCT t.id) AS trackCount,
         MAX(CASE WHEN t.cover IS NOT NULL THEN t.cover END) AS cover
       FROM tracks t, json_each(t.artists) a
       WHERE json_extract(a.value, '$.name') IS NOT NULL
         AND TRIM(json_extract(a.value, '$.name')) != ''
         AND ${excludeCueContainer("t.path")}
       GROUP BY name`,
    )
    .all() as { name: string; trackCount: number; cover: string | null }[];
  return rows.map((row) => ({
    name: row.name,
    trackCount: row.trackCount,
    cover: row.cover ?? undefined,
  }));
};

const compareAlbumTracks = (a: Track, b: Track): number => {
  const discDiff = (a.disc ?? 1) - (b.disc ?? 1);
  if (discDiff) return discDiff;
  if (a.track == null && b.track != null) return 1;
  if (a.track != null && b.track == null) return -1;
  const trackDiff = (a.track ?? 0) - (b.track ?? 0);
  if (trackDiff) return trackDiff;
  const cueDiff = (a.cueStartMs ?? 0) - (b.cueStartMs ?? 0);
  if (cueDiff) return cueDiff;
  return (a.path ?? "").localeCompare(b.path ?? "", undefined, { numeric: true });
};

export const getAlbumTracks = (albumId: string, albumName?: string): Track[] => {
  const database = getDb();
  const requestedName = albumName?.trim();
  const queryByName = (name: string): TrackRow[] =>
    database
      .prepare(
        `SELECT * FROM tracks
         WHERE json_valid(album) AND json_extract(album, '$.name') = ?
           AND ${excludeCueContainer()}`,
      )
      .all(name) as TrackRow[];

  if (requestedName) {
    const matched = rowsToTracks(queryByName(requestedName))
      .filter((track) => track.album?.id === albumId)
      .sort(compareAlbumTracks);
    if (matched.length > 0) return matched;
  }

  const byExactName = rowsToTracks(queryByName(albumId)).sort(compareAlbumTracks);
  if (byExactName.length > 0) return byExactName;

  const byStoredId = rowsToTracks(
    database
      .prepare(
        `SELECT * FROM tracks
         WHERE json_valid(album) AND json_extract(album, '$.id') = ?
           AND ${excludeCueContainer()}`,
      )
      .all(albumId) as TrackRow[],
  )
    .filter((track) => track.album?.id === albumId)
    .sort(compareAlbumTracks);
  if (byStoredId.length > 0) return byStoredId;

  // 兜底：部分历史数据写入时 album JSON 未持久化 id，按目录回算匹配
  const allRows = database
    .prepare(
      `SELECT * FROM tracks
       WHERE album IS NOT NULL AND json_valid(album) AND ${excludeCueContainer()}`,
    )
    .all() as TrackRow[];
  return rowsToTracks(allRows)
    .filter((track) => track.album?.id === albumId)
    .sort(compareAlbumTracks);
};

const formatTrackQualityBadge = (track: Track): string | undefined => {
  const q = track.quality;
  if (!q?.codec) return undefined;
  const codec = q.codec.toLowerCase();
  if (codec.includes("dsd") || codec.includes("sacd") || codec.includes("dst")) {
    const rate = q.sampleRate;
    const mult = rate >= 2_822_400 ? Math.round(rate / 44_100) : 64;
    const prefix = codec.startsWith("sacd") ? "SACD " : "";
    return `${prefix}DSD${mult}`;
  }
  const codecLabel = codec.replace(/^pcm_.*/, "PCM").toUpperCase();
  const srKhz = q.sampleRate ? `${Number((q.sampleRate / 1000).toFixed(1))}kHz` : "";
  const bits = q.bitsPerSample ? `${q.bitsPerSample}bit` : "";
  const spec = [bits, srKhz].filter(Boolean).join("/");
  return spec ? `${codecLabel} ${spec}` : codecLabel;
};

export const getAlbumClassicalDetail = (
  albumId: string,
  albumName?: string,
): AlbumClassicalDetail => {
  const tracks = getAlbumTracks(albumId, albumName);
  const resolvedAlbumId = tracks[0]?.album?.id ?? albumId;

  const discSubtitles: Record<number, string> = {};
  const discMap = new Map<number, { trackCount: number; durationMs: number; subtitle?: string }>();
  const years = new Set<number>();
  const formats = new Set<string>();
  let label: string | undefined;
  let catalogNumber: string | undefined;

  for (const track of tracks) {
    const disc = track.disc ?? 1;
    const entry = discMap.get(disc) ?? { trackCount: 0, durationMs: 0, subtitle: undefined };
    entry.trackCount++;
    entry.durationMs += track.duration;
    if (!entry.subtitle && track.discSubtitle?.trim()) {
      entry.subtitle = track.discSubtitle.trim();
      discSubtitles[disc] = entry.subtitle;
    }
    discMap.set(disc, entry);

    if (track.album?.year) years.add(track.album.year);
    const recYear = extractYear(track.recordingDate);
    if (recYear) years.add(recYear);

    const badge = formatTrackQualityBadge(track);
    if (badge) formats.add(badge);

    if (!label && track.label?.trim()) label = track.label.trim();
    if (!catalogNumber && track.catalogNumber?.trim()) catalogNumber = track.catalogNumber.trim();
  }

  const discs: AlbumDiscInfo[] = [...discMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([disc, info]) => ({
      disc,
      subtitle: info.subtitle,
      trackCount: info.trackCount,
      durationMs: info.durationMs,
    }));

  const { works, hasClassicalGrouping } = groupAlbumWorks(tracks);
  const materials = getAlbumMaterials(resolvedAlbumId);
  const box = getAlbumBoxSetMembershipMap().get(resolvedAlbumId);

  return {
    albumId: resolvedAlbumId,
    discSubtitles,
    discs,
    works,
    hasClassicalGrouping,
    yearRange: formatYearRange(years),
    formats: [...formats],
    label,
    catalogNumber,
    materials,
    ...(box
      ? {
          boxSetId: box.boxSetId,
          boxSetTitle: box.boxSetTitle,
          boxSetDiscOrder: box.discOrder,
        }
      : {}),
  };
};

export const getTrackClassicalMeta = (trackId: string): TrackClassicalMeta | null => {
  const row = getDb().prepare("SELECT * FROM tracks WHERE id = ? LIMIT 1").get(trackId) as
    | TrackRow
    | undefined;
  if (!row) return null;

  const override = getEffectiveTrackPatch(row.id);
  const track = rowToTrack(row, override);
  const performers = parseJsonSafe<string[]>(row.performers_json) ?? [];
  const extra = parseJsonSafe<TrackClassicalExtra>(row.classical_extra_json);
  const splitNonEmpty = (value: string | null | undefined): string[] =>
    value ? value.split(/\s*[;/]\s*/).map((v) => v.trim()).filter(Boolean) : [];

  const materials = track.album?.id ? getAlbumMaterials(track.album.id) : [];

  const baseMeta: TrackClassicalMeta = {
    trackId: row.id,
    composers: extra?.composers ?? splitNonEmpty(row.composer),
    conductors: extra?.conductors ?? splitNonEmpty(row.conductor),
    ensembles: extra?.ensembles ?? splitNonEmpty(row.ensemble),
    performers,
    genres: extra?.genres ?? splitNonEmpty(row.genre),
    workId: row.work_id ?? undefined,
    workTitle: row.work_title ?? undefined,
    grouping: extra?.grouping,
    movementTitle: row.movement_title ?? undefined,
    movementNumber: row.movement_number ?? undefined,
    movementTotal: row.movement_total ?? undefined,
    discSubtitle: row.disc_subtitle ?? undefined,
    trackTotal: extra?.trackTotal,
    discTotal: extra?.discTotal,
    label: row.label ?? undefined,
    catalogNumber: row.catalog_number ?? undefined,
    recordingDate: row.recording_date ?? undefined,
    originalYear: extra?.originalYear,
    comment: extra?.comment,
    mbWorkId: extra?.mbWorkId,
    mbRecordingId: extra?.mbRecordingId,
    mbReleaseId: extra?.mbReleaseId,
    mbReleaseGroupId: extra?.mbReleaseGroupId,
    materials,
  };
  return override ? applyOverrideToTrackClassicalMeta(baseMeta, override) : baseMeta;
};

export const getLocalMetadataStatus = (): LocalMetadataStatus => {
  const cached = getCachedProjection<LocalMetadataStatus>("metadataStatus:default");
  if (cached) return cached;
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS totalTracks,
              COALESCE(SUM(CASE WHEN COALESCE(metadata_version, 1) < ? THEN 1 ELSE 0 END), 0) AS staleTracks
       FROM tracks
       WHERE ${excludeCueContainer()}`,
    )
    .get(CURRENT_METADATA_VERSION) as { totalTracks: number; staleTracks: number };
  return setCachedProjection("metadataStatus:default", {
    currentVersion: CURRENT_METADATA_VERSION,
    totalTracks: row.totalTracks,
    staleTracks: row.staleTracks,
    needsRefresh: row.staleTracks > 0,
    ...(lastScanIoErrors > 0 || lastScanPermissionErrors > 0
      ? {
          lastScanIoErrors,
          lastScanPermissionErrors,
          lastScanIoErrorSamples: [...lastScanIoErrorSamples],
        }
      : {}),
  });
};

export const quickSearchLocalLibrary = (query: string, limit = 8): LocalQuickSearchResult => {
  const normalizedQuery = normalizeSearchText(query);
  const safeLimit = Math.max(1, Math.min(limit | 0, 50));
  if (!normalizedQuery) return { composers: [], works: [], albums: [], tracks: [] };

  const catalogToken = extractCatalogToken(query);
  const catalogQuery = catalogToken ? normalizeCatalogToken(catalogToken) : undefined;
  const canonicalQueryComposer = canonicalizeComposer(query);
  const ftsIds = searchTrackIdsViaFts(query);
  const ftsRank = ftsIds && ftsIds.length > 0 ? new Map(ftsIds.map((id, idx) => [id, idx])) : null;

  const allTracks = getAllTracks();
  const cueContainers = new Set<string>();
  for (const track of allTracks) {
    if (track.cueAudioPath) cueContainers.add(track.cueAudioPath);
  }
  const visible = allTracks.filter((track) => !track.path || !cueContainers.has(track.path));

  const composerStats = new Map<
    string,
    { name: string; trackCount: number; albums: Set<string> }
  >();
  const tracksByAlbum = new Map<string, { albumName: string; tracks: Track[] }>();
  const matchedTracks: Track[] = [];

  for (const track of visible) {
    if (track.composer?.trim()) {
      const display = track.composer.trim();
      const canonical = canonicalizeComposer(display);
      const key = (canonical ?? display).toLocaleLowerCase();
      const matchesComposer =
        matchesQuery(display, normalizedQuery, undefined) ||
        (canonical != null && matchesQuery(canonical, normalizedQuery, undefined)) ||
        (canonicalQueryComposer != null && canonical === canonicalQueryComposer);
      if (matchesComposer) {
        const current = composerStats.get(key) ?? {
          name: canonical ?? display,
          trackCount: 0,
          albums: new Set<string>(),
        };
        current.trackCount++;
        if (track.album?.id) current.albums.add(track.album.id);
        composerStats.set(key, current);
      }
    }

    if (track.album?.id && track.album.name) {
      const bucket = tracksByAlbum.get(track.album.id) ?? {
        albumName: track.album.name,
        tracks: [],
      };
      bucket.tracks.push(track);
      tracksByAlbum.set(track.album.id, bucket);
    }

    const matchedByFts = ftsRank !== null && ftsRank.has(track.id);
    if (
      matchedByFts ||
      trackMatchesSearch(track, normalizedQuery, catalogQuery, canonicalQueryComposer)
    ) {
      matchedTracks.push(track);
    }
  }

  if (ftsRank !== null) {
    matchedTracks.sort((a, b) => {
      const ra = ftsRank.get(a.id);
      const rb = ftsRank.get(b.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return 0;
    });
  }
  matchedTracks.splice(safeLimit);

  const composers = [...composerStats.values()]
    .sort((a, b) => b.trackCount - a.trackCount || a.name.localeCompare(b.name))
    .slice(0, safeLimit)
    .map((item) => ({
      name: item.name,
      trackCount: item.trackCount,
      albumCount: item.albums.size,
    }));

  const works: LocalQuickSearchResult["works"] = [];
  for (const [albumId, bucket] of tracksByAlbum) {
    if (works.length >= safeLimit) break;
    bucket.tracks.sort(compareAlbumTracks);
    const { works: albumWorks } = groupAlbumWorks(bucket.tracks);
    for (const work of albumWorks) {
      if (works.length >= safeLimit) break;
      const matched =
        matchesQuery(work.title, normalizedQuery, catalogQuery) ||
        matchesQuery(work.composer, normalizedQuery, catalogQuery) ||
        matchesQuery(work.catalogNumber, normalizedQuery, catalogQuery) ||
        (canonicalQueryComposer != null &&
          canonicalizeComposer(work.composer) === canonicalQueryComposer);
      if (!matched) continue;
      works.push({
        id: work.workId,
        title: work.title,
        composer: work.composer,
        catalogNumber: work.catalogNumber,
        albumId,
        albumName: bucket.albumName,
        trackCount: work.trackIds.length,
        trackIds: work.trackIds,
      });
    }
  }

  const albums = getAlbumList()
    .filter(
      (album) =>
        matchesQuery(album.name, normalizedQuery, catalogQuery) ||
        matchesQuery(album.artist, normalizedQuery, catalogQuery) ||
        matchesQuery(album.composerSummary, normalizedQuery, catalogQuery) ||
        matchesQuery(album.label, normalizedQuery, catalogQuery) ||
        (canonicalQueryComposer != null &&
          album.composerSummary
            ?.split(" / ")
            .some((name) => canonicalizeComposer(name) === canonicalQueryComposer) === true),
    )
    .slice(0, safeLimit);

  return {
    composers,
    works,
    albums,
    tracks: matchedTracks,
  };
};

export const getArtistTracks = (artistName: string): Track[] => {
  const rows = getDb()
    .prepare(
      `SELECT * FROM tracks t
       WHERE EXISTS (
         SELECT 1 FROM json_each(t.artists) a
         WHERE LOWER(json_extract(a.value, '$.name')) = LOWER(?)
       ) AND ${excludeCueContainer("t.path")}
       ORDER BY ${libraryOrder("t.")}`,
    )
    .all(artistName) as TrackRow[];
  return rowsToTracks(rows);
};

export const getLibraryStats = (): LibraryStats => {
  const d = getDb();
  const aggregate = d
    .prepare(
      `SELECT COUNT(*) AS trackCount,
              COALESCE(SUM(duration), 0) AS totalDurationMs,
              COALESCE(SUM(file_size), 0) AS totalFileSize
       FROM tracks
       WHERE ${excludeCueContainer()}`,
    )
    .get() as { trackCount: number; totalDurationMs: number; totalFileSize: number };

  const albumCount = getAlbumList().length;

  const artistRow = d
    .prepare(
      `SELECT COUNT(DISTINCT json_extract(a.value, '$.name')) AS count
       FROM tracks t, json_each(t.artists) a
       WHERE json_extract(a.value, '$.name') IS NOT NULL
         AND TRIM(json_extract(a.value, '$.name')) != ''
         AND ${excludeCueContainer("t.path")}`,
    )
    .get() as { count: number };

  const codecs = d
    .prepare(
      `SELECT COALESCE(codec, '') AS codec, COUNT(*) AS count
       FROM tracks
       WHERE ${excludeCueContainer()}
       GROUP BY codec
       ORDER BY count DESC, codec`,
    )
    .all() as { codec: string; count: number }[];

  return {
    trackCount: aggregate.trackCount,
    albumCount,
    artistCount: artistRow.count,
    totalDurationMs: aggregate.totalDurationMs,
    totalFileSize: aggregate.totalFileSize,
    codecs,
  };
};

export const getTracksByIds = (ids: string[]): Track[] => {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => "?").join(",");
  const rows = getDb()
    .prepare(`SELECT * FROM tracks WHERE id IN (${placeholders})`)
    .all(...ids) as TrackRow[];
  return rowsToTracks(rows);
};
