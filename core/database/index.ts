import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { libraryLog } from "@main/utils/logger";
import { databaseDir } from "@main/utils/paths";
import { migrate } from "./migration";
import { ensureClassicalIndexes, rebuildClassicalIndexes } from "./classicalIndex";
import { resetMemoryProjectionCache } from "./projectionCache";

const dbPath = path.join(databaseDir, "library.db");

let db: Database.Database | null = null;

export const getDb = (): Database.Database => {
  if (!db) throw new Error("Database not initialized");
  return db;
};

export const isDbOpen = (): boolean => db !== null;

export const initDatabase = (): void => {
  resetMemoryProjectionCache();
  fs.mkdirSync(databaseDir, { recursive: true });
  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");

  const cols = db.prepare("PRAGMA table_info(lyric_cache)").all() as { name: string }[];
  if (cols.length > 0 && !cols.some((c) => c.name === "data")) {
    db.exec("DROP TABLE lyric_cache");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS tracks (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL UNIQUE,
      cue_path TEXT,
      cue_audio_path TEXT,
      cue_start_ms INTEGER,
      cue_end_ms INTEGER,
      cue_start_frame75 INTEGER,
      cue_end_frame75 INTEGER,
      title TEXT NOT NULL,
      track INTEGER,
      disc INTEGER,
      artists TEXT NOT NULL DEFAULT '[]',
      album TEXT,
      duration INTEGER NOT NULL,
      cover TEXT,
      codec TEXT,
      sample_rate INTEGER,
      bit_rate INTEGER,
      channels INTEGER,
      bits_per_sample INTEGER,
      file_size INTEGER NOT NULL,
      file_mtime INTEGER,
      file_ctime INTEGER,
      scanned_at INTEGER NOT NULL,
      composer TEXT,
      work_id TEXT,
      work_title TEXT,
      movement_title TEXT,
      movement_number INTEGER,
      movement_total INTEGER,
      conductor TEXT,
      ensemble TEXT,
      performers_json TEXT,
      disc_subtitle TEXT,
      label TEXT,
      catalog_number TEXT,
      recording_date TEXT,
      genre TEXT,
      metadata_version INTEGER NOT NULL DEFAULT 1,
      classical_extra_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tracks_title ON tracks(title);
    CREATE INDEX IF NOT EXISTS idx_tracks_album ON tracks(album);

    CREATE TABLE IF NOT EXISTS album_materials (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL,
      path TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      tier TEXT NOT NULL,
      size INTEGER NOT NULL,
      mtime INTEGER NOT NULL,
      UNIQUE(album_id, path)
    );
    CREATE INDEX IF NOT EXISTS idx_album_materials_album_id ON album_materials(album_id);

    CREATE TABLE IF NOT EXISTS people (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      sort_name TEXT NOT NULL,
      period TEXT,
      birth_year INTEGER,
      death_year INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_people_normalized_name ON people(normalized_name);

    CREATE TABLE IF NOT EXISTS person_aliases (
      alias_normalized TEXT PRIMARY KEY,
      person_id TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_person_aliases_person_id ON person_aliases(person_id);

    CREATE TABLE IF NOT EXISTS track_credits (
      track_id TEXT NOT NULL,
      person_id TEXT NOT NULL,
      role TEXT NOT NULL,
      instrument TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (track_id, person_id, role, instrument)
    );
    CREATE INDEX IF NOT EXISTS idx_track_credits_role_person ON track_credits(role, person_id);
    CREATE INDEX IF NOT EXISTS idx_track_credits_person ON track_credits(person_id, role);
    CREATE INDEX IF NOT EXISTS idx_track_credits_track ON track_credits(track_id);

    CREATE TABLE IF NOT EXISTS works (
      id TEXT PRIMARY KEY,
      composer_id TEXT,
      title TEXT NOT NULL,
      normalized_title TEXT NOT NULL,
      catalog_type TEXT,
      catalog_number TEXT,
      catalog_sort_key TEXT,
      form_genre TEXT,
      period TEXT,
      source TEXT NOT NULL DEFAULT 'tag'
    );
    CREATE INDEX IF NOT EXISTS idx_works_composer ON works(composer_id);
    CREATE INDEX IF NOT EXISTS idx_works_catalog ON works(composer_id, catalog_type, catalog_number);

    CREATE TABLE IF NOT EXISTS work_recordings (
      id TEXT PRIMARY KEY,
      work_id TEXT NOT NULL,
      album_id TEXT NOT NULL,
      album_name TEXT NOT NULL,
      disc INTEGER NOT NULL DEFAULT 1,
      disc_subtitle TEXT,
      year INTEGER,
      recording_date TEXT,
      label TEXT,
      catalog_number TEXT,
      cover TEXT,
      track_count INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      format_summary TEXT,
      formats_json TEXT NOT NULL DEFAULT '[]',
      is_box_set INTEGER NOT NULL DEFAULT 0,
      conductors_json TEXT NOT NULL DEFAULT '[]',
      ensembles_json TEXT NOT NULL DEFAULT '[]',
      soloists_json TEXT NOT NULL DEFAULT '[]',
      track_ids_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS idx_work_recordings_work ON work_recordings(work_id);
    CREATE INDEX IF NOT EXISTS idx_work_recordings_album ON work_recordings(album_id);

    CREATE VIRTUAL TABLE IF NOT EXISTS library_fts USING fts5(
      track_id UNINDEXED,
      title,
      work_title,
      catalog_number,
      composer_names,
      performer_names,
      album_title,
      disc_subtitle,
      label,
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE TABLE IF NOT EXISTS metadata_overrides (
      target_type TEXT NOT NULL CHECK(target_type IN ('track','album','disc','work')),
      target_id TEXT NOT NULL,
      patch_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (target_type, target_id)
    );

    CREATE TABLE IF NOT EXISTS sidecar_metadata (
      track_id TEXT PRIMARY KEY,
      source_path TEXT NOT NULL,
      source_mtime INTEGER NOT NULL,
      patch_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS box_sets (
      id TEXT PRIMARY KEY,
      target_key TEXT NOT NULL,
      root_dir TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      sort_title TEXT NOT NULL,
      cover TEXT,
      label TEXT,
      catalog_number TEXT,
      year_range TEXT,
      disc_count INTEGER NOT NULL DEFAULT 0,
      album_count INTEGER NOT NULL DEFAULT 0,
      track_count INTEGER NOT NULL DEFAULT 0,
      total_duration_ms INTEGER NOT NULL DEFAULT 0,
      formats_json TEXT NOT NULL DEFAULT '[]',
      composer_summary TEXT,
      source TEXT NOT NULL DEFAULT 'auto-dir',
      has_booklet INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_box_sets_sort_title ON box_sets(sort_title);

    CREATE TABLE IF NOT EXISTS box_set_discs (
      box_set_id TEXT NOT NULL,
      album_id TEXT NOT NULL,
      title TEXT NOT NULL,
      disc_order INTEGER NOT NULL,
      disc_label TEXT,
      dir_name TEXT,
      section_title TEXT,
      section_order INTEGER NOT NULL DEFAULT 0,
      cover TEXT,
      year INTEGER,
      track_count INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      composer_summary TEXT,
      work_count INTEGER NOT NULL DEFAULT 0,
      formats_json TEXT NOT NULL DEFAULT '[]',
      PRIMARY KEY (box_set_id, album_id)
    );
    CREATE INDEX IF NOT EXISTS idx_box_set_discs_album ON box_set_discs(album_id);
    CREATE INDEX IF NOT EXISTS idx_box_set_discs_order ON box_set_discs(box_set_id, disc_order);

    CREATE TABLE IF NOT EXISTS box_set_overrides (
      target_key TEXT PRIMARY KEY,
      action TEXT NOT NULL CHECK(action IN ('include','exclude','rename')),
      title TEXT,
      album_ids_json TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS library_favorites (
      entity_type TEXT NOT NULL CHECK(entity_type IN ('track','work','recording','composer','album','performer')),
      entity_id TEXT NOT NULL,
      liked_at INTEGER NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    );
    CREATE INDEX IF NOT EXISTS idx_library_favorites_type_at
      ON library_favorites(entity_type, liked_at DESC);

    CREATE TABLE IF NOT EXISTS library_likes (
      track_id TEXT PRIMARY KEY,
      liked_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_library_likes_at ON library_likes(liked_at DESC);

    CREATE TABLE IF NOT EXISTS account_sessions (
      platform TEXT PRIMARY KEY,
      cookies TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lyric_cache (
      platform TEXT NOT NULL,
      platform_id TEXT NOT NULL,
      data TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      PRIMARY KEY (platform, platform_id)
    );

    CREATE TABLE IF NOT EXISTS lyric_match_cache (
      fingerprint TEXT NOT NULL,
      platform TEXT NOT NULL,
      platform_id TEXT NOT NULL,
      extra TEXT,
      matched_at INTEGER NOT NULL,
      PRIMARY KEY (fingerprint, platform)
    );

    CREATE TABLE IF NOT EXISTS lyric_ttml_cache (
      platform TEXT NOT NULL,
      id TEXT NOT NULL,
      content TEXT,
      fetched_at INTEGER NOT NULL,
      PRIMARY KEY (platform, id)
    );

    CREATE TABLE IF NOT EXISTS song_cache (
      cache_key TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      filename TEXT NOT NULL,
      size INTEGER NOT NULL,
      mime TEXT,
      cached_at INTEGER NOT NULL,
      last_used_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_song_cache_last_used ON song_cache(last_used_at);
    CREATE INDEX IF NOT EXISTS idx_song_cache_source ON song_cache(source);

    CREATE TABLE IF NOT EXISTS play_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      track_id TEXT NOT NULL,
      source TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      listened_ms INTEGER NOT NULL,
      track_json TEXT NOT NULL,
      work_id TEXT,
      recording_id TEXT,
      composer TEXT,
      conductor TEXT,
      completed INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS idx_play_history_started ON play_history(started_at);
    CREATE INDEX IF NOT EXISTS idx_play_history_track ON play_history(source, track_id);

    CREATE TABLE IF NOT EXISTS favorite_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      track_id TEXT NOT NULL,
      source TEXT NOT NULL,
      action TEXT NOT NULL,
      at INTEGER NOT NULL,
      track_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_favorite_history_at ON favorite_history(at);

    CREATE TABLE IF NOT EXISTS download_tasks (
      task_id TEXT PRIMARY KEY,
      track_json TEXT NOT NULL,
      quality_level TEXT NOT NULL,
      status TEXT NOT NULL,
      received INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL DEFAULT 0,
      file_path TEXT,
      error_code TEXT,
      tag_warning INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      finished_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_download_tasks_created ON download_tasks(created_at);

    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK(type = 'local'),
      title TEXT NOT NULL,
      description TEXT,
      cover TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_playlists_type
      ON playlists(type, updated_at DESC);

    CREATE TABLE IF NOT EXISTS playlist_tracks (
      playlist_id TEXT NOT NULL,
      track_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      added_at INTEGER NOT NULL,
      group_id TEXT,
      PRIMARY KEY (playlist_id, track_id)
    );
    CREATE INDEX IF NOT EXISTS idx_playlist_tracks_position
      ON playlist_tracks(playlist_id, position);

    CREATE TABLE IF NOT EXISTS remote_tracks (
      server_id TEXT NOT NULL,
      remote_id TEXT NOT NULL,
      data TEXT NOT NULL,
      title TEXT NOT NULL,
      search_text TEXT NOT NULL,
      generation INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (server_id, remote_id)
    );
    CREATE INDEX IF NOT EXISTS idx_remote_tracks_title
      ON remote_tracks(server_id, title);
    CREATE INDEX IF NOT EXISTS idx_remote_tracks_generation
      ON remote_tracks(server_id, generation);

    CREATE TABLE IF NOT EXISTS remote_albums (
      server_id TEXT NOT NULL,
      remote_id TEXT NOT NULL,
      data TEXT NOT NULL,
      name TEXT NOT NULL,
      generation INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (server_id, remote_id)
    );
    CREATE INDEX IF NOT EXISTS idx_remote_albums_name
      ON remote_albums(server_id, name);
    CREATE INDEX IF NOT EXISTS idx_remote_albums_generation
      ON remote_albums(server_id, generation);

    CREATE TABLE IF NOT EXISTS remote_artists (
      server_id TEXT NOT NULL,
      remote_id TEXT NOT NULL,
      data TEXT NOT NULL,
      name TEXT NOT NULL,
      generation INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (server_id, remote_id)
    );
    CREATE INDEX IF NOT EXISTS idx_remote_artists_name
      ON remote_artists(server_id, name);
    CREATE INDEX IF NOT EXISTS idx_remote_artists_generation
      ON remote_artists(server_id, generation);

    CREATE TABLE IF NOT EXISTS remote_playlists (
      server_id TEXT NOT NULL,
      remote_id TEXT NOT NULL,
      data TEXT NOT NULL,
      name TEXT NOT NULL,
      generation INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (server_id, remote_id)
    );
    CREATE INDEX IF NOT EXISTS idx_remote_playlists_name
      ON remote_playlists(server_id, name);
    CREATE INDEX IF NOT EXISTS idx_remote_playlists_generation
      ON remote_playlists(server_id, generation);

    CREATE TABLE IF NOT EXISTS library_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS library_projection_cache (
      cache_key TEXT PRIMARY KEY,
      library_version TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

  `);
  const migration = migrate(db);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_tracks_cue_path ON tracks(cue_path);
    CREATE INDEX IF NOT EXISTS idx_tracks_cue_audio_path ON tracks(cue_audio_path);
    CREATE INDEX IF NOT EXISTS idx_tracks_composer ON tracks(composer);
    CREATE INDEX IF NOT EXISTS idx_tracks_work_id ON tracks(work_id);
    CREATE INDEX IF NOT EXISTS idx_tracks_metadata_version ON tracks(metadata_version);
    CREATE INDEX IF NOT EXISTS idx_track_credits_person ON track_credits(person_id, role);
    CREATE INDEX IF NOT EXISTS idx_album_materials_album_id ON album_materials(album_id);
    CREATE INDEX IF NOT EXISTS idx_library_favorites_type_at ON library_favorites(entity_type, liked_at DESC);
    CREATE INDEX IF NOT EXISTS idx_play_history_work_id ON play_history(work_id);
    CREATE INDEX IF NOT EXISTS idx_play_history_composer ON play_history(composer);
    CREATE INDEX IF NOT EXISTS idx_play_history_completed ON play_history(completed);
    CREATE INDEX IF NOT EXISTS idx_box_sets_sort_title ON box_sets(sort_title);
    CREATE INDEX IF NOT EXISTS idx_box_set_discs_album ON box_set_discs(album_id);
    CREATE INDEX IF NOT EXISTS idx_box_set_discs_order ON box_set_discs(box_set_id, disc_order);
  `);
  // 从 v16 及以前升级到 v17 时重建古典索引，修复多层大套装 CD 顺序与官方分辑归集
  if (migration.previousVersion > 0 && migration.previousVersion < 17) {
    rebuildClassicalIndexes();
  } else {
    ensureClassicalIndexes();
  }
  libraryLog.info(`数据库已初始化: ${dbPath}`);
};

export const closeDatabase = (): void => {
  resetMemoryProjectionCache();
  if (db) {
    db.close();
    db = null;
    libraryLog.info("数据库已关闭");
  }
};

export {
  CURRENT_METADATA_VERSION,
  getAllTracks,
  getTracksByPhysicalPaths,
  hasTrackPath,
  getKnownTrackPaths,
  getTrackCount,
  getFileRecords,
  getCoverSourcePath,
  getCueTrackPathsByDirs,
  getCueTracksByDirs,
  upsertTracks,
  deleteTracksByPaths,
  searchTracks,
  deleteTracksByDir,
  getAlbumList,
  getArtistList,
  getAlbumTracks,
  getAlbumMaterials,
  replaceAlbumMaterialsForAlbums,
  getAlbumClassicalDetail,
  getTrackClassicalMeta,
  getLocalMetadataStatus,
  setLastScanIoErrors,
  quickSearchLocalLibrary,
  getArtistTracks,
  getTracksByIds,
  getRandomTrack,
  getRandomTracks,
  getLibraryStats,
} from "./queries";

export {
  rebuildClassicalIndexes,
  ensureClassicalIndexes,
  warmLibraryProjectionCache,
  searchTrackIdsViaFts,
  classifyAudioFormatBucket,
  getComposers,
  getComposerDetail,
  getPerformers,
  getPerformerDetail,
  getWorks,
  getWorkDetail,
  getWorkNavigationInfo,
  type WorkNavigationInfo,
  getLibraryFacets,
  getFilteredAlbums,
  getFilteredTracks,
  getBoxSets,
  getBoxSetDetail,
  getAlbumBoxSetMembershipMap,
  applyBoxSetOverride,
} from "./classicalIndex";

export { getLibraryDataVersion, invalidateLibraryProjectionCache } from "./projectionCache";

export {
  getTrackOverride,
  getAllTrackOverrides,
  saveTrackOverrides,
  deleteTrackOverride,
  applyOverrideToTrack,
  applyOverrideToTrackClassicalMeta,
  getMetadataAudit,
} from "./metadataOverrides";

export {
  SIDECAR_FILENAME,
  parseAtomSidecarJson,
  matchSidecarEntriesToTracks,
  getTrackSidecarPatch,
  getAllTrackSidecarPatches,
  mergeSidecarAndOverride,
  getEffectiveTrackPatch,
  getAllEffectiveTrackPatches,
  replaceSidecarMetadataForTracks,
  exportAlbumSidecarMetadata,
  importAlbumSidecarMetadata,
} from "./sidecarMetadata";

export type { FileRecord, TrackClassicalExtra, UpsertTrack } from "./queries";
