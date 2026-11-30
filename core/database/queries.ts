import path from "node:path";
import type { Track, Artist, Album, AudioQuality } from "@shared/types/player";
import type { AlbumSummary, ArtistSummary } from "@shared/types/library";
import type { LibraryStats } from "@shared/types/stats";
import {
  createLocalAlbumId,
  createLocalAlbumIdFromKey,
  inferDiscNumberFromPath,
  localAlbumKey,
} from "@main/utils/localAlbum";
import { getDb } from "./index";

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
}

const trackOrder = (prefix = ""): string =>
  `COALESCE(${prefix}disc, 1), ${prefix}track IS NULL, ${prefix}track, COALESCE(${prefix}cue_start_ms, 0), ${prefix}path COLLATE NOCASE`;

const libraryOrder = (prefix = ""): string =>
  `json_extract(${prefix}album, '$.name') IS NULL, COALESCE(json_extract(${prefix}album, '$.name'), '') COLLATE NOCASE, ${trackOrder(prefix)}`;

const albumPhysicalSource = (row: Pick<TrackRow, "path" | "cue_path" | "cue_audio_path">): string =>
  row.cue_path ?? row.cue_audio_path ?? row.path;

const rowToTrack = (row: TrackRow): Track => {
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

  return {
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
};

export const getAllTracks = (): Track[] => {
  const rows = getDb()
    .prepare(`SELECT * FROM tracks ORDER BY ${libraryOrder()}`)
    .all() as TrackRow[];
  return rows.map(rowToTrack);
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
    for (const row of rows) {
      const track = rowToTrack(row);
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
  return row ? rowToTrack(row) : null;
};

export const getRandomTracks = (limit: number): Track[] => {
  const safe = Math.max(0, Math.min(limit | 0, 500));
  if (safe === 0) return [];
  const rows = getDb()
    .prepare(`SELECT * FROM tracks WHERE ${excludeCueContainer()} ORDER BY RANDOM() LIMIT ?`)
    .all(safe) as TrackRow[];
  return rows.map(rowToTrack);
};

export interface FileRecord {
  path: string;
  mtime: number;
  size: number;
  cover: string | null;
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
      `SELECT path, cue_path AS cuePath, COALESCE(file_mtime, 0) as mtime, file_size as size, cover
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
}

export const upsertTracks = (tracks: UpsertTrack[]): void => {
  if (tracks.length === 0) return;
  const d = getDb();
  const stmt = d.prepare(`
    INSERT OR REPLACE INTO tracks
      (id, path, cue_path, cue_audio_path, cue_start_ms, cue_end_ms, cue_start_frame75, cue_end_frame75, title, track, disc, artists, album, duration, cover, codec, sample_rate, bit_rate, channels, bits_per_sample, file_size, file_mtime, file_ctime, scanned_at)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const getAddedAt = d.prepare(
    "SELECT scanned_at AS addedAt FROM tracks WHERE id = ? OR path = ? LIMIT 1",
  );
  const now = Date.now();
  const tx = d.transaction(() => {
    for (const t of tracks) {
      const existing = getAddedAt.get(t.id, t.path) as { addedAt: number } | undefined;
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
      );
    }
  });
  tx();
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
  return rows.map(rowToTrack);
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
  const removeTracks = database.prepare(`DELETE FROM tracks WHERE ${whereClause}`);
  database.transaction(() => {
    for (const args of paramSets) {
      removeMemberships.run(...args);
      removeLikes.run(...args);
      removeTracks.run(...args);
    }
  })();
};

export const deleteTracksByPaths = (paths: string[]): void => {
  if (paths.length === 0) return;
  deleteTracksWhere(
    "path = ? OR cue_audio_path = ? OR cue_path = ?",
    paths.map((p) => [p, p, p]),
  );
};

export const searchTracks = (query: string): Track[] => {
  const escaped = query.replace(/[%_\\]/g, "\\$&");
  const pattern = `%${escaped}%`;
  const rows = getDb()
    .prepare(
      `SELECT * FROM tracks WHERE (title LIKE ? ESCAPE '\\' OR artists LIKE ? ESCAPE '\\' OR album LIKE ? ESCAPE '\\') AND ${excludeCueContainer()}`,
    )
    .all(pattern, pattern, pattern) as TrackRow[];
  return rows.map(rowToTrack);
};

export const deleteTracksByDir = (dir: string): void => {
  const prefix = dir.endsWith("/") || dir.endsWith("\\") ? dir : dir + path.sep;
  const pattern = prefix.replace(/[\\%_]/g, "\\$&") + "%";
  deleteTracksWhere(
    "path LIKE ? ESCAPE '\\' OR cue_path LIKE ? ESCAPE '\\' OR cue_audio_path LIKE ? ESCAPE '\\'",
    [[pattern, pattern, pattern]],
  );
};

export const getAlbumList = (): AlbumSummary[] => {
  const rows = getDb()
    .prepare(
      `SELECT path, cue_path, cue_audio_path, album, artists, cover, scanned_at
       FROM tracks
       WHERE album IS NOT NULL AND json_valid(album)
         AND json_extract(album, '$.name') IS NOT NULL
         AND ${excludeCueContainer()}`,
    )
    .all() as Pick<
    TrackRow,
    "path" | "cue_path" | "cue_audio_path" | "album" | "artists" | "cover" | "scanned_at"
  >[];

  const albumIds = new Map<string, string>();
  const albums = new Map<
    string,
    {
      id: string;
      name: string;
      cover?: string;
      artists: Map<string, string>;
      trackCount: number;
      year?: number;
      addedAt: number;
    }
  >();
  for (const row of rows) {
    if (!row.album) continue;
    const album = JSON.parse(row.album) as Album;
    if (!album.name) continue;
    const key = localAlbumKey(album.name, albumPhysicalSource(row));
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
      trackCount: 0,
      year: undefined,
      addedAt: row.scanned_at,
    };
    if (!existing.cover && row.cover) existing.cover = row.cover;
    existing.trackCount++;
    existing.addedAt = Math.min(existing.addedAt, row.scanned_at);
    if (album.year != null) existing.year = Math.max(existing.year ?? 0, album.year);
    const albumArtists = album.artist
      ? [{ name: album.artist }]
      : (JSON.parse(row.artists) as Artist[]);
    for (const artist of albumArtists) {
      const name = artist.name.trim();
      if (name) existing.artists.set(name.toLocaleLowerCase(), name);
    }
    albums.set(id, existing);
  }
  return [...albums.values()].map(({ artists, ...album }) => ({
    ...album,
    artist: [...artists.values()].join(" / "),
  }));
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
  const requestedName = albumName?.trim();
  const queryByName = (name: string): TrackRow[] =>
    getDb()
      .prepare(
        `SELECT * FROM tracks
         WHERE json_valid(album) AND json_extract(album, '$.name') = ?
           AND ${excludeCueContainer()}`,
      )
      .all(name) as TrackRow[];

  if (requestedName) {
    const matched = queryByName(requestedName)
      .map(rowToTrack)
      .filter((track) => track.album?.id === albumId)
      .sort(compareAlbumTracks);
    if (matched.length > 0) return matched;
  }

  return queryByName(albumId).map(rowToTrack).sort(compareAlbumTracks);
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
  return rows.map(rowToTrack);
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
  return rows.map(rowToTrack);
};
