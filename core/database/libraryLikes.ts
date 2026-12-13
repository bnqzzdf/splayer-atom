import type {
  AlbumSummary,
  ComposerSummary,
  LibraryFavoriteEntityType,
  LibraryFavoriteItem,
  LocalFavoritesSnapshot,
  PerformerSummary,
  WorkRecordingItem,
  WorkSummary,
} from "@shared/types/library";
import type { Track } from "@shared/types/player";
import { getDb, isDbOpen } from "./index";
import { getAlbumList, getTracksByIds } from "./queries";
import {
  ensureClassicalIndexes,
  getComposers,
  getPerformers,
  getWorks,
} from "./classicalIndex";

export const LIBRARY_FAVORITE_ENTITY_TYPES: readonly LibraryFavoriteEntityType[] = [
  "track",
  "work",
  "recording",
  "composer",
  "album",
  "performer",
];

export const isLibraryFavoriteEntityType = (
  value: unknown,
): value is LibraryFavoriteEntityType =>
  typeof value === "string" &&
  (LIBRARY_FAVORITE_ENTITY_TYPES as readonly string[]).includes(value);

const ensureLibraryFavoritesTable = (): void => {
  if (!isDbOpen()) return;
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS library_favorites (
      entity_type TEXT NOT NULL CHECK(entity_type IN ('track','work','recording','composer','album','performer')),
      entity_id TEXT NOT NULL,
      liked_at INTEGER NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    );
    CREATE INDEX IF NOT EXISTS idx_library_favorites_type
      ON library_favorites(entity_type, liked_at DESC);
  `);
};

const syncLegacyLikesIntoFavorites = (): void => {
  const database = getDb();
  database.exec(`
    INSERT OR IGNORE INTO library_favorites (entity_type, entity_id, liked_at)
    SELECT 'track', l.track_id, l.liked_at
    FROM library_likes l
    INNER JOIN tracks t ON t.id = l.track_id
  `);
  database.exec(`
    DELETE FROM library_favorites
    WHERE entity_type = 'track'
      AND entity_id NOT IN (SELECT track_id FROM library_likes)
  `);
};

export const getLibraryLikedTrackIds = (): string[] =>
  (
    getDb()
      .prepare(
        `SELECT l.track_id
         FROM library_likes l
         INNER JOIN tracks t ON t.id = l.track_id
         ORDER BY l.liked_at DESC`,
      )
      .all() as { track_id: string }[]
  ).map((row) => row.track_id);

export const setLibraryTrackLiked = (trackId: string, liked: boolean): void => {
  if (!trackId) throw new Error("trackId_required");
  const database = getDb();
  const exists = database.prepare("SELECT 1 FROM tracks WHERE id = ?").get(trackId);
  if (!exists) throw new Error("LIBRARY_TRACK_NOT_FOUND");
  ensureLibraryFavoritesTable();
  const now = Date.now();
  database.transaction(() => {
    if (liked) {
      database
        .prepare(
          `INSERT INTO library_likes (track_id, liked_at) VALUES (?, ?)
           ON CONFLICT(track_id) DO UPDATE SET liked_at = excluded.liked_at`,
        )
        .run(trackId, now);
      database
        .prepare(
          `INSERT INTO library_favorites (entity_type, entity_id, liked_at) VALUES ('track', ?, ?)
           ON CONFLICT(entity_type, entity_id) DO UPDATE SET liked_at = excluded.liked_at`,
        )
        .run(trackId, now);
    } else {
      database.prepare("DELETE FROM library_likes WHERE track_id = ?").run(trackId);
      database
        .prepare("DELETE FROM library_favorites WHERE entity_type = 'track' AND entity_id = ?")
        .run(trackId);
    }
  })();
};

export const importLibraryLikedTrackIds = (trackIds: string[]): void => {
  const database = getDb();
  ensureLibraryFavoritesTable();
  const insertLike = database.prepare(
    `INSERT OR IGNORE INTO library_likes (track_id, liked_at)
     SELECT id, ? FROM tracks WHERE id = ?`,
  );
  const insertFav = database.prepare(
    `INSERT OR IGNORE INTO library_favorites (entity_type, entity_id, liked_at)
     SELECT 'track', id, ? FROM tracks WHERE id = ?`,
  );
  const now = Date.now();
  database.transaction((ids: string[]) => {
    ids.forEach((trackId, index) => {
      const ts = now - index;
      insertLike.run(ts, trackId);
      insertFav.run(ts, trackId);
    });
  })([...new Set(trackIds.filter(Boolean))]);
};

export const setEntityFavorite = (
  entityType: LibraryFavoriteEntityType,
  entityId: string,
  liked: boolean,
): LibraryFavoriteItem[] => {
  const trimmedId = entityId.trim();
  if (!trimmedId) throw new Error("entityId_required");
  if (entityType === "track") {
    setLibraryTrackLiked(trimmedId, liked);
    return getEntityFavorites();
  }
  ensureLibraryFavoritesTable();
  const database = getDb();
  if (liked) {
    database
      .prepare(
        `INSERT INTO library_favorites (entity_type, entity_id, liked_at) VALUES (?, ?, ?)
         ON CONFLICT(entity_type, entity_id) DO UPDATE SET liked_at = excluded.liked_at`,
      )
      .run(entityType, trimmedId, Date.now());
  } else {
    database
      .prepare("DELETE FROM library_favorites WHERE entity_type = ? AND entity_id = ?")
      .run(entityType, trimmedId);
  }
  return getEntityFavorites();
};

export const getEntityFavorites = (type?: LibraryFavoriteEntityType): LibraryFavoriteItem[] => {
  if (!isDbOpen()) return [];
  ensureLibraryFavoritesTable();
  syncLegacyLikesIntoFavorites();
  const database = getDb();
  const rows = (
    type
      ? database
          .prepare(
            `SELECT f.entity_type, f.entity_id, f.liked_at
             FROM library_favorites f
             WHERE f.entity_type = ?
               AND (f.entity_type != 'track' OR EXISTS (SELECT 1 FROM tracks t WHERE t.id = f.entity_id))
             ORDER BY f.liked_at DESC, f.entity_id`,
          )
          .all(type)
      : database
          .prepare(
            `SELECT f.entity_type, f.entity_id, f.liked_at
             FROM library_favorites f
             WHERE f.entity_type != 'track' OR EXISTS (SELECT 1 FROM tracks t WHERE t.id = f.entity_id)
             ORDER BY f.liked_at DESC, f.entity_type, f.entity_id`,
          )
          .all()
  ) as Array<{ entity_type: LibraryFavoriteEntityType; entity_id: string; liked_at: number }>;

  return rows.map((row) => ({
    entityType: row.entity_type,
    entityId: row.entity_id,
    likedAt: row.liked_at,
  }));
};

const parseJsonSafe = <T>(raw: string | null | undefined): T | undefined => {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
};

const loadFavoriteRecordings = (recordingIds: string[]): WorkRecordingItem[] => {
  if (recordingIds.length === 0) return [];
  ensureClassicalIndexes();
  const placeholders = recordingIds.map(() => "?").join(",");
  const rows = getDb()
    .prepare(`SELECT * FROM work_recordings WHERE id IN (${placeholders})`)
    .all(...recordingIds) as Array<{
    id: string;
    work_id: string;
    album_id: string;
    album_name: string;
    disc: number;
    disc_subtitle: string | null;
    year: number | null;
    recording_date: string | null;
    label: string | null;
    catalog_number: string | null;
    cover: string | null;
    track_count: number;
    duration_ms: number;
    format_summary: string | null;
    formats_json: string;
    is_box_set: number;
    conductors_json: string;
    ensembles_json: string;
    soloists_json: string;
    track_ids_json: string;
  }>;
  if (rows.length === 0) return [];
  const allTrackIds = rows.flatMap((row) => parseJsonSafe<string[]>(row.track_ids_json) ?? []);
  const trackById = new Map(getTracksByIds(allTrackIds).map((track) => [track.id, track]));
  const byId = new Map<string, WorkRecordingItem>();
  for (const row of rows) {
    const trackIds = parseJsonSafe<string[]>(row.track_ids_json) ?? [];
    const tracks = trackIds
      .map((id) => trackById.get(id))
      .filter((track): track is Track => track !== undefined);
    byId.set(row.id, {
      id: row.id,
      workId: row.work_id,
      albumId: row.album_id,
      albumName: row.album_name,
      disc: row.disc,
      discSubtitle: row.disc_subtitle ?? undefined,
      year: row.year ?? undefined,
      recordingDate: row.recording_date ?? undefined,
      label: row.label ?? undefined,
      catalogNumber: row.catalog_number ?? undefined,
      cover: row.cover ?? undefined,
      trackCount: row.track_count,
      durationMs: row.duration_ms,
      formatBadge: row.format_summary ?? undefined,
      formats: parseJsonSafe<string[]>(row.formats_json) ?? [],
      isBoxSet: row.is_box_set === 1,
      conductors: parseJsonSafe<string[]>(row.conductors_json) ?? [],
      ensembles: parseJsonSafe<string[]>(row.ensembles_json) ?? [],
      soloists: parseJsonSafe<string[]>(row.soloists_json) ?? [],
      tracks,
    });
  }
  return recordingIds
    .map((id) => byId.get(id))
    .filter((item): item is WorkRecordingItem => item !== undefined);
};

const orderByIds = <T extends { id: string }>(items: readonly T[], ids: readonly string[]): T[] => {
  const byId = new Map(items.map((item) => [item.id, item]));
  return ids.map((id) => byId.get(id)).filter((item): item is T => item !== undefined);
};

export const getLocalFavoritesSnapshot = (
  type?: LibraryFavoriteEntityType,
): LocalFavoritesSnapshot => {
  const items = getEntityFavorites(type);
  const idsByType = new Map<LibraryFavoriteEntityType, string[]>();
  for (const entityType of LIBRARY_FAVORITE_ENTITY_TYPES) {
    idsByType.set(entityType, []);
  }
  for (const item of items) {
    idsByType.get(item.entityType)?.push(item.entityId);
  }

  const trackIds = idsByType.get("track") ?? [];
  const workIds = idsByType.get("work") ?? [];
  const recordingIds = idsByType.get("recording") ?? [];
  const composerIds = idsByType.get("composer") ?? [];
  const albumIds = idsByType.get("album") ?? [];
  const performerIds = idsByType.get("performer") ?? [];

  const tracks: Track[] =
    trackIds.length > 0 ? orderByIds(getTracksByIds(trackIds), trackIds) : [];
  const albums: AlbumSummary[] =
    albumIds.length > 0 ? orderByIds(getAlbumList(), albumIds) : [];
  const works: WorkSummary[] = workIds.length > 0 ? orderByIds(getWorks(), workIds) : [];
  const recordings: WorkRecordingItem[] = loadFavoriteRecordings(recordingIds);
  const composers: ComposerSummary[] =
    composerIds.length > 0 ? orderByIds(getComposers(), composerIds) : [];
  const performers: PerformerSummary[] =
    performerIds.length > 0 ? orderByIds(getPerformers(), performerIds) : [];

  return {
    tracks,
    works,
    recordings,
    composers,
    albums,
    performers,
    items,
  };
};
