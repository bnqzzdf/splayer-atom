import type Database from "better-sqlite3";

export const DATABASE_SCHEMA_VERSION = 17;

export interface MigrationResult {
  previousVersion: number;
  currentVersion: number;
}

type TableInfoRow = { name: string };

const hasTable = (d: Database.Database, table: string): boolean =>
  Boolean(
    d
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
      .get(table),
  );

const hasColumn = (d: Database.Database, table: string, column: string): boolean => {
  const rows = d.prepare(`PRAGMA table_info(${table})`).all() as TableInfoRow[];
  return rows.some((r) => r.name === column);
};

export const migrate = (d: Database.Database): MigrationResult => {
  const version = d.pragma("user_version", { simple: true }) as number;
  if (version > DATABASE_SCHEMA_VERSION) {
    throw new Error(
      `Database schema ${version} is newer than supported ${DATABASE_SCHEMA_VERSION}`,
    );
  }

  const runMigration = d.transaction(() => {
    let v = version;

    if (v < 2) {
      if (!hasColumn(d, "tracks", "file_mtime")) {
        d.exec("ALTER TABLE tracks ADD COLUMN file_mtime INTEGER");
      }
      if (!hasColumn(d, "tracks", "file_ctime")) {
        d.exec("ALTER TABLE tracks ADD COLUMN file_ctime INTEGER");
      }
      v = 2;
    }

    if (v < 3) {
      if (!hasColumn(d, "tracks", "track")) {
        d.exec("ALTER TABLE tracks ADD COLUMN track INTEGER");
      }
      v = 3;
    }

    if (v < 4) {
      if (!hasColumn(d, "tracks", "cue_path")) {
        d.exec("ALTER TABLE tracks ADD COLUMN cue_path TEXT");
      }
      if (!hasColumn(d, "tracks", "cue_audio_path")) {
        d.exec("ALTER TABLE tracks ADD COLUMN cue_audio_path TEXT");
      }
      if (!hasColumn(d, "tracks", "cue_start_ms")) {
        d.exec("ALTER TABLE tracks ADD COLUMN cue_start_ms INTEGER");
      }
      if (!hasColumn(d, "tracks", "cue_end_ms")) {
        d.exec("ALTER TABLE tracks ADD COLUMN cue_end_ms INTEGER");
      }
      v = 4;
    }

    if (v < 5) {
      if (
        hasColumn(d, "tracks", "path") &&
        hasColumn(d, "tracks", "file_mtime") &&
        hasColumn(d, "tracks", "cue_path")
      ) {
        d.exec(`
          UPDATE tracks
          SET file_mtime = NULL
          WHERE cue_path IS NULL
            AND (
              lower(path) LIKE '%.dsf'
              OR lower(path) LIKE '%.dff'
              OR lower(path) LIKE '%.dsdiff'
            )
        `);
      }
      v = 5;
    }

    if (v < 6) {
      if (!hasColumn(d, "tracks", "cue_start_frame75")) {
        d.exec("ALTER TABLE tracks ADD COLUMN cue_start_frame75 INTEGER");
      }
      if (!hasColumn(d, "tracks", "cue_end_frame75")) {
        d.exec("ALTER TABLE tracks ADD COLUMN cue_end_frame75 INTEGER");
      }
      if (hasColumn(d, "tracks", "cue_start_ms")) {
        d.exec(`
          UPDATE tracks
          SET cue_start_frame75 = ROUND(cue_start_ms * 75.0 / 1000.0)
          WHERE cue_start_ms IS NOT NULL AND cue_start_frame75 IS NULL
        `);
      }
      if (hasColumn(d, "tracks", "cue_end_ms")) {
        d.exec(`
          UPDATE tracks AS current
          SET cue_end_frame75 = ROUND(current.cue_end_ms * 75.0 / 1000.0)
          WHERE current.cue_end_ms IS NOT NULL
            AND current.cue_end_frame75 IS NULL
            AND EXISTS (
              SELECT 1
              FROM tracks AS next
              WHERE next.cue_path = current.cue_path
                AND next.cue_audio_path = current.cue_audio_path
                AND next.cue_start_ms = current.cue_end_ms
            )
        `);
      }
      v = 6;
    }

    if (v < 7) {
      if (hasColumn(d, "tracks", "album") && hasColumn(d, "tracks", "file_mtime")) {
        d.exec(`
          UPDATE tracks
          SET file_mtime = NULL
          WHERE album IS NOT NULL
            AND json_valid(album)
            AND json_extract(album, '$.name') IS NOT NULL
            AND json_extract(album, '$.year') IS NULL
        `);
      }
      v = 7;
    }

    if (v < 8) {
      if (!hasColumn(d, "tracks", "disc")) {
        d.exec("ALTER TABLE tracks ADD COLUMN disc INTEGER");
      }
      v = 8;
    }

    if (v < 9) {
      if (hasColumn(d, "tracks", "path") && hasColumn(d, "tracks", "title")) {
        d.exec(`
          UPDATE tracks
          SET file_mtime = NULL
          WHERE cue_path IS NULL AND instr(lower(path), '.iso|track') > 0
            AND lower(replace(title, ' ', '')) GLOB 'track[0-9]*'
            AND substr(replace(title, ' ', ''), 6) NOT GLOB '*[^0-9]*'
        `);
      }
      v = 9;
    }

    if (v < 10) {
      if (
        hasColumn(d, "tracks", "path") &&
        hasColumn(d, "tracks", "title") &&
        hasColumn(d, "tracks", "album") &&
        hasColumn(d, "tracks", "artists")
      ) {
        d.exec(`
          UPDATE tracks
          SET file_mtime = NULL
          WHERE cue_path IS NULL
            AND lower(path) LIKE '%.wav'
            AND (
              instr(title, char(65533)) > 0
              OR instr(album, char(65533)) > 0
              OR instr(artists, char(65533)) > 0
            )
        `);
      }
      v = 10;
    }

    if (v < 11) {
      const classicalColumns: ReadonlyArray<readonly [string, string]> = [
        ["composer", "TEXT"],
        ["work_id", "TEXT"],
        ["work_title", "TEXT"],
        ["movement_title", "TEXT"],
        ["movement_number", "INTEGER"],
        ["movement_total", "INTEGER"],
        ["conductor", "TEXT"],
        ["ensemble", "TEXT"],
        ["performers_json", "TEXT"],
        ["disc_subtitle", "TEXT"],
        ["label", "TEXT"],
        ["catalog_number", "TEXT"],
        ["recording_date", "TEXT"],
        ["genre", "TEXT"],
        ["metadata_version", "INTEGER NOT NULL DEFAULT 1"],
        ["classical_extra_json", "TEXT"],
      ];
      for (const [column, definition] of classicalColumns) {
        if (!hasColumn(d, "tracks", column)) {
          d.exec(`ALTER TABLE tracks ADD COLUMN ${column} ${definition}`);
        }
      }
      d.exec(`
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
      `);
      v = 11;
    }

    if (v < 12) {
      d.exec(`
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
      `);
      v = 12;
    }

    if (v < 13) {
      d.exec(`
        CREATE TABLE IF NOT EXISTS metadata_overrides (
          target_type TEXT NOT NULL CHECK(target_type IN ('track','album','disc','work')),
          target_id TEXT NOT NULL,
          patch_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (target_type, target_id)
        );

        CREATE TABLE IF NOT EXISTS library_favorites (
          entity_type TEXT NOT NULL CHECK(entity_type IN ('track','work','recording','composer','album','performer')),
          entity_id TEXT NOT NULL,
          liked_at INTEGER NOT NULL,
          PRIMARY KEY (entity_type, entity_id)
        );
        CREATE INDEX IF NOT EXISTS idx_library_favorites_type_at
          ON library_favorites(entity_type, liked_at DESC);
      `);
      if (hasTable(d, "playlist_tracks") && !hasColumn(d, "playlist_tracks", "group_id")) {
        d.exec("ALTER TABLE playlist_tracks ADD COLUMN group_id TEXT");
      }
      if (hasTable(d, "play_history")) {
        const playHistoryColumns: ReadonlyArray<readonly [string, string]> = [
          ["work_id", "TEXT"],
          ["recording_id", "TEXT"],
          ["composer", "TEXT"],
          ["conductor", "TEXT"],
          ["completed", "INTEGER NOT NULL DEFAULT 1"],
        ];
        for (const [column, definition] of playHistoryColumns) {
          if (!hasColumn(d, "play_history", column)) {
            d.exec(`ALTER TABLE play_history ADD COLUMN ${column} ${definition}`);
          }
        }
        d.exec(`
          CREATE INDEX IF NOT EXISTS idx_play_history_work_id ON play_history(work_id);
          CREATE INDEX IF NOT EXISTS idx_play_history_composer ON play_history(composer);
          CREATE INDEX IF NOT EXISTS idx_play_history_completed ON play_history(completed);
        `);
      }
      v = 13;
    }

    if (v < 14) {
      d.exec(`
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

        CREATE TABLE IF NOT EXISTS sidecar_metadata (
          track_id TEXT PRIMARY KEY,
          source_path TEXT NOT NULL,
          source_mtime INTEGER NOT NULL,
          patch_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
      v = 14;
    }

    if (!hasColumn(d, "lyric_match_cache", "extra")) {
      d.exec("ALTER TABLE lyric_match_cache ADD COLUMN extra TEXT");
    }

    if (hasTable(d, "box_set_discs")) {
      if (!hasColumn(d, "box_set_discs", "section_title")) {
        d.exec("ALTER TABLE box_set_discs ADD COLUMN section_title TEXT");
      }
      if (!hasColumn(d, "box_set_discs", "section_order")) {
        d.exec("ALTER TABLE box_set_discs ADD COLUMN section_order INTEGER NOT NULL DEFAULT 0");
      }
    }

    if (v < DATABASE_SCHEMA_VERSION) v = DATABASE_SCHEMA_VERSION;
    if (v !== version) d.pragma(`user_version = ${v}`);
  });
  runMigration();
  return {
    previousVersion: version,
    currentVersion: DATABASE_SCHEMA_VERSION,
  };
};
