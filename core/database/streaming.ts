import type { Album, Artist, Playlist, Track } from "@shared/types/player";
import { getDb } from "@main/database";

const tables = ["remote_tracks", "remote_albums", "remote_artists", "remote_playlists"] as const;
type RemoteTable = (typeof tables)[number];

interface DataRow {
  data: string;
}

const decodeRows = <T>(rows: DataRow[]): T[] => rows.map(({ data }) => JSON.parse(data) as T);

const readAll = <T>(table: RemoteTable, serverId: string): T[] => {
  const order = table === "remote_tracks" ? "title" : "name";
  const rows = getDb()
    .prepare(
      `SELECT data FROM ${table} WHERE server_id = ? ORDER BY ${order} COLLATE NOCASE, remote_id`,
    )
    .all(serverId) as DataRow[];
  return decodeRows<T>(rows);
};

const namedEntityTable = <T extends { id?: string; name: string }>(
  table: Exclude<RemoteTable, "remote_tracks">,
) => ({
  upsert: (serverId: string, generation: number, items: readonly T[]): void => {
    const records = items.filter((item) => item.id);
    if (records.length === 0) return;
    const statement = getDb().prepare(`
      INSERT INTO ${table} (server_id, remote_id, data, name, generation, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(server_id, remote_id) DO UPDATE SET
        data = excluded.data,
        name = excluded.name,
        generation = excluded.generation,
        updated_at = excluded.updated_at
    `);
    const now = Date.now();
    getDb().transaction(() => {
      for (const item of records) {
        statement.run(serverId, item.id, JSON.stringify(item), item.name, generation, now);
      }
    })();
  },
  get: (serverId: string): T[] => readAll<T>(table, serverId),
});

export const { upsert: upsertAlbums, get: getAlbums } = namedEntityTable<Album>("remote_albums");
export const { upsert: upsertArtists, get: getArtists } =
  namedEntityTable<Artist>("remote_artists");
export const { upsert: upsertPlaylists, get: getPlaylists } =
  namedEntityTable<Playlist>("remote_playlists");

export const upsertTracks = (
  serverId: string,
  generation: number,
  tracks: readonly Track[],
): void => {
  if (tracks.length === 0) return;
  const statement = getDb().prepare(`
    INSERT INTO remote_tracks
      (server_id, remote_id, data, title, search_text, generation, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(server_id, remote_id) DO UPDATE SET
      data = excluded.data,
      title = excluded.title,
      search_text = excluded.search_text,
      generation = excluded.generation,
      updated_at = excluded.updated_at
  `);
  const now = Date.now();
  getDb().transaction(() => {
    for (const track of tracks) {
      const searchText = [
        track.title,
        track.album?.name,
        ...track.artists.map((artist) => artist.name),
      ]
        .filter(Boolean)
        .join("\n");
      statement.run(
        serverId,
        track.originalId,
        JSON.stringify(track),
        track.title,
        searchText,
        generation,
        now,
      );
    }
  })();
};

export const getTracks = (serverId: string): Track[] => readAll<Track>("remote_tracks", serverId);

export const searchTracks = (serverId: string, query: string): Track[] => {
  const escaped = query
    .trim()
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
  if (!escaped) return [];
  const rows = getDb()
    .prepare(
      `SELECT data FROM remote_tracks
       WHERE server_id = ? AND search_text LIKE ? ESCAPE '\\'
       ORDER BY title COLLATE NOCASE, remote_id`,
    )
    .all(serverId, `%${escaped}%`) as DataRow[];
  return decodeRows<Track>(rows);
};

export const deleteStaleLibrary = (serverId: string, generation: number): void => {
  for (const table of tables) {
    getDb()
      .prepare(`DELETE FROM ${table} WHERE server_id = ? AND generation <> ?`)
      .run(serverId, generation);
  }
};

export const deleteLibraryByServer = (serverId: string): void => {
  for (const table of ["remote_playlists", "remote_tracks", "remote_albums", "remote_artists"]) {
    getDb().prepare(`DELETE FROM ${table} WHERE server_id = ?`).run(serverId);
  }
};
