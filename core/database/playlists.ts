import type {
  LegacyPlaylistRecord,
  PlaylistCreateInput,
  PlaylistDetail,
  PlaylistType,
  PlaylistSummary,
  PlaylistUpdateInput,
  PlaylistWorkGroup,
} from "@shared/types/playlist";
import type { Track } from "@shared/types/player";
import { getDb, isDbOpen } from "@main/database";
import { getTracksByIds } from "@main/database/queries";

interface PlaylistRow {
  id: string;
  type: PlaylistType;
  title: string;
  description: string | null;
  cover: string | null;
  track_count: number;
  created_at: number;
  updated_at: number;
}

export interface AddPlaylistTracksOptions {
  position?: "append" | "prepend";
  groupId?: string;
}

const ensurePlaylistGroupColumn = (): void => {
  if (!isDbOpen()) return;
  const cols = getDb().prepare("PRAGMA table_info(playlist_tracks)").all() as { name: string }[];
  if (cols.length > 0 && !cols.some((col) => col.name === "group_id")) {
    getDb().exec("ALTER TABLE playlist_tracks ADD COLUMN group_id TEXT");
  }
};

const toSummary = (row: PlaylistRow): PlaylistSummary => ({
  id: row.id,
  type: row.type,
  title: row.title,
  description: row.description ?? undefined,
  cover: row.cover ?? undefined,
  trackCount: row.track_count,
  createTime: row.created_at,
  updateTime: row.updated_at,
});

const SELECT_PLAYLIST = `
  SELECT
    p.id,
    p.type,
    p.title,
    p.description,
    p.cover,
    p.created_at,
    p.updated_at,
    COUNT(pt.track_id) AS track_count
  FROM playlists p
  LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
`;

const getPlaylistSummary = (id: string): PlaylistSummary | null => {
  const row = getDb()
    .prepare(`${SELECT_PLAYLIST} WHERE p.id = ? AND p.type = 'local' GROUP BY p.id`)
    .get(id) as PlaylistRow | undefined;
  return row ? toSummary(row) : null;
};

export const getPlaylists = (): PlaylistSummary[] => {
  const rows = getDb()
    .prepare(
      `${SELECT_PLAYLIST} WHERE p.type = 'local' GROUP BY p.id ORDER BY p.created_at DESC, p.id`,
    )
    .all() as PlaylistRow[];
  return rows.map(toSummary);
};

interface PlaylistTrackEntry {
  track: Track;
  groupId?: string;
}

const playlistEntryBlockKey = (entry: PlaylistTrackEntry): string | null => {
  const explicit = entry.groupId?.trim();
  if (explicit) return `group:${explicit}`;
  const workId = entry.track.workId?.trim();
  if (!workId) return null;
  const albumKey = (entry.track.album?.id ?? entry.track.album?.name ?? "").trim().toLowerCase();
  const disc = entry.track.disc ?? 1;
  return `work:${albumKey}:${disc}:${workId}`;
};

const buildPlaylistWorkGroups = (entries: readonly PlaylistTrackEntry[]): PlaylistWorkGroup[] => {
  const groups: PlaylistWorkGroup[] = [];
  let cursor = 0;
  while (cursor < entries.length) {
    const startEntry = entries[cursor];
    const key = playlistEntryBlockKey(startEntry);
    if (!key) {
      cursor++;
      continue;
    }
    let end = cursor;
    while (end + 1 < entries.length && playlistEntryBlockKey(entries[end + 1]) === key) {
      end++;
    }
    const slice = entries.slice(cursor, end + 1);
    const groupId = startEntry.groupId?.trim() || undefined;
    const workId = slice.find((item) => item.track.workId)?.track.workId;
    const composer = slice.find((item) => item.track.composer)?.track.composer;
    const title =
      slice.find((item) => item.track.workTitle)?.track.workTitle ?? startEntry.track.title;
    const durationMs = slice.reduce((sum, item) => sum + Math.max(0, item.track.duration || 0), 0);
    groups.push({
      id: groupId ?? `plg:${key}:${cursor}`,
      ...(groupId ? { groupId } : {}),
      ...(workId ? { workId } : {}),
      ...(composer ? { composer } : {}),
      title,
      startIndex: cursor,
      trackIds: slice.map((item) => item.track.id),
      durationMs,
    });
    cursor = end + 1;
  }
  return groups;
};

export const getPlaylist = (id: string): PlaylistDetail | null => {
  ensurePlaylistGroupColumn();
  const summary = getPlaylistSummary(id);
  if (!summary) return null;
  const rows = getDb()
    .prepare(
      `SELECT pt.track_id, pt.group_id
       FROM playlist_tracks pt
       INNER JOIN tracks t ON t.id = pt.track_id
       WHERE pt.playlist_id = ?
       ORDER BY pt.position, pt.added_at, pt.track_id`,
    )
    .all(id) as { track_id: string; group_id: string | null }[];
  const fetched = getTracksByIds(rows.map((item) => item.track_id));
  const byId = new Map(fetched.map((track) => [track.id, track]));
  const entries: PlaylistTrackEntry[] = [];
  for (const row of rows) {
    const track = byId.get(row.track_id);
    if (!track) continue;
    entries.push({ track, groupId: row.group_id ?? undefined });
  }
  const workGroups = buildPlaylistWorkGroups(entries);
  return {
    ...summary,
    tracks: entries.map((entry) => entry.track),
    ...(workGroups.length > 0 ? { workGroups } : {}),
  };
};

export const createPlaylist = (input: PlaylistCreateInput): PlaylistSummary => {
  const title = input.title.trim();
  if (!title) throw new Error("歌单名称不能为空");
  if (input.type !== "local") throw new Error("歌单类型无效");
  const now = Date.now();
  const id = `pl_${crypto.randomUUID()}`;
  getDb()
    .prepare(
      `INSERT INTO playlists
        (id, type, title, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, input.type, title, input.description?.trim() || null, now, now);
  return getPlaylistSummary(id)!;
};

export const updatePlaylist = (id: string, input: PlaylistUpdateInput): PlaylistSummary | null => {
  const current = getPlaylistSummary(id);
  if (!current) return null;
  const title = input.title?.trim() ?? current.title;
  if (!title) throw new Error("歌单名称不能为空");
  getDb()
    .prepare(
      `UPDATE playlists
       SET title = ?, description = ?, cover = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      title,
      input.description === undefined ? (current.description ?? null) : input.description || null,
      input.cover === undefined ? (current.cover ?? null) : input.cover || null,
      Date.now(),
      id,
    );
  return getPlaylistSummary(id);
};

export const deletePlaylist = (id: string): void => {
  getDb().transaction(() => {
    getDb().prepare("DELETE FROM playlist_tracks WHERE playlist_id = ?").run(id);
    getDb().prepare("DELETE FROM playlists WHERE id = ?").run(id);
  })();
};

export const addPlaylistTracks = (
  id: string,
  trackIds: string[],
  options: AddPlaylistTracksOptions = {},
): number => {
  ensurePlaylistGroupColumn();
  const playlist = getPlaylistSummary(id);
  if (!playlist || playlist.type !== "local") return 0;
  const uniqueIds = [...new Set(trackIds)];
  if (uniqueIds.length === 0) return 0;
  const positionMode = options.position ?? "prepend";
  const groupId = options.groupId?.trim() || null;
  const database = getDb();
  return database.transaction(() => {
    const existing = database
      .prepare("SELECT track_id FROM playlist_tracks WHERE playlist_id = ?")
      .all(id) as { track_id: string }[];
    const existingIds = new Set(existing.map((item) => item.track_id));
    const validIds = uniqueIds.filter((trackId) => {
      if (existingIds.has(trackId)) return false;
      return Boolean(database.prepare("SELECT 1 FROM tracks WHERE id = ?").get(trackId));
    });
    if (validIds.length === 0) return 0;

    let basePosition = 0;
    if (positionMode === "append") {
      const maxRow = database
        .prepare("SELECT COALESCE(MAX(position), -1) AS maxPos FROM playlist_tracks WHERE playlist_id = ?")
        .get(id) as { maxPos: number };
      basePosition = maxRow.maxPos + 1;
    } else {
      database
        .prepare("UPDATE playlist_tracks SET position = position + ? WHERE playlist_id = ?")
        .run(validIds.length, id);
    }

    const insert = database.prepare(
      `INSERT INTO playlist_tracks (playlist_id, track_id, position, added_at, group_id)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const now = Date.now();
    validIds.forEach((trackId, offset) =>
      insert.run(id, trackId, basePosition + offset, now, groupId),
    );
    const coverRow = database
      .prepare(
        `SELECT cover FROM tracks WHERE id IN (${validIds.map(() => "?").join(",")}) AND cover IS NOT NULL LIMIT 1`,
      )
      .get(...validIds) as { cover?: string } | undefined;
    database
      .prepare("UPDATE playlists SET cover = COALESCE(?, cover), updated_at = ? WHERE id = ?")
      .run(coverRow?.cover ?? null, now, id);
    return validIds.length;
  })();
};

export const addPlaylistWork = (
  id: string,
  trackIds: string[],
  options: { groupId?: string; position?: "append" | "prepend" } = {},
): PlaylistDetail | null => {
  const playlist = getPlaylistSummary(id);
  if (!playlist || playlist.type !== "local") return null;
  const groupId = options.groupId?.trim() || `plw_${crypto.randomUUID()}`;
  addPlaylistTracks(id, trackIds, {
    position: options.position ?? "append",
    groupId,
  });
  return getPlaylist(id);
};

export const reorderPlaylistTracks = (
  id: string,
  fromIndex: number,
  toIndex: number,
  count = 1,
): PlaylistDetail | null => {
  ensurePlaylistGroupColumn();
  const playlist = getPlaylistSummary(id);
  if (!playlist || playlist.type !== "local") return null;
  const safeCount = Math.trunc(count);
  const safeFrom = Math.trunc(fromIndex);
  if (!Number.isInteger(safeCount) || safeCount < 1) {
    throw new Error("invalid_reorder_count");
  }

  const database = getDb();
  database.transaction(() => {
    const rows = database
      .prepare(
        `SELECT pt.track_id
         FROM playlist_tracks pt
         INNER JOIN tracks t ON t.id = pt.track_id
         WHERE pt.playlist_id = ?
         ORDER BY pt.position, pt.added_at, pt.track_id`,
      )
      .all(id) as { track_id: string }[];

    if (safeFrom < 0 || safeFrom + safeCount > rows.length) {
      throw new Error("reorder_index_out_of_range");
    }

    const total = rows.length;
    const moved = rows.splice(safeFrom, safeCount);
    let insertAt: number;
    if (safeCount === 1) {
      insertAt = Math.max(0, Math.min(Math.trunc(toIndex), rows.length));
    } else {
      const clampedTo = Math.max(0, Math.min(Math.trunc(toIndex), total));
      const movingDown = clampedTo > safeFrom + safeCount - 1;
      insertAt = movingDown
        ? Math.max(0, Math.min(clampedTo - safeCount, rows.length))
        : Math.max(0, Math.min(clampedTo, rows.length));
    }
    rows.splice(insertAt, 0, ...moved);

    const updatePosition = database.prepare(
      "UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?",
    );
    rows.forEach((row, position) => updatePosition.run(position, id, row.track_id));
    database.prepare("UPDATE playlists SET updated_at = ? WHERE id = ?").run(Date.now(), id);
  })();

  return getPlaylist(id);
};

export const removePlaylistTracks = (id: string, trackIds: string[]): number => {
  const playlist = getPlaylistSummary(id);
  if (!playlist || playlist.type !== "local") return 0;
  const ids = [...new Set(trackIds)];
  if (ids.length === 0) return 0;
  const database = getDb();
  return database.transaction(() => {
    const removed = database
      .prepare(
        `DELETE FROM playlist_tracks
         WHERE playlist_id = ? AND track_id IN (${ids.map(() => "?").join(",")})`,
      )
      .run(id, ...ids).changes;
    if (removed === 0) return 0;
    const remaining = database
      .prepare("SELECT track_id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position")
      .all(id) as { track_id: string }[];
    const updatePosition = database.prepare(
      "UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?",
    );
    remaining.forEach((item, position) => updatePosition.run(position, id, item.track_id));
    database
      .prepare(
        "UPDATE playlists SET cover = CASE WHEN ? = 0 THEN NULL ELSE cover END, updated_at = ? WHERE id = ?",
      )
      .run(remaining.length, Date.now(), id);
    return removed;
  })();
};

export const importLegacyPlaylists = (records: LegacyPlaylistRecord[]): void => {
  if (records.length === 0) return;
  const database = getDb();
  database.transaction(() => {
    const insertPlaylist = database.prepare(
      `INSERT OR IGNORE INTO playlists
        (id, type, title, description, cover, created_at, updated_at)
       VALUES (?, 'local', ?, ?, ?, ?, ?)`,
    );
    const insertTrack = database.prepare(
      `INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at)
       SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tracks WHERE id = ?)`,
    );
    const now = Date.now();
    for (const record of records) {
      const createdAt = record.createTime ?? now;
      const updatedAt = record.updateTime ?? createdAt;
      insertPlaylist.run(
        record.id,
        record.title,
        record.description ?? null,
        record.cover ?? null,
        createdAt,
        updatedAt,
      );
      record.trackIds.forEach((trackId, position) =>
        insertTrack.run(record.id, trackId, position, updatedAt, trackId),
      );
    }
  })();
};

export const clearPlaylists = (): void => {
  const database = getDb();
  database.transaction(() => {
    database.prepare("DELETE FROM playlist_tracks").run();
    database.prepare("DELETE FROM playlists").run();
  })();
};
