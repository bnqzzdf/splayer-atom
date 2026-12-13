
import { getDb, isDbOpen } from "./index";
import { libraryLog } from "@main/utils/logger";
import {
  canonicalizeComposer,
  classifyEnsembleHeuristic,
  computeCanonicalPersonId,
  extractCatalogToken,
  normalizeSearchText,
} from "@main/utils/classicalGrouping";
import { classifyAudioFormatBucket } from "./classicalIndex";
import type { Artist, AudioQuality, Track } from "@shared/types/player";
import type { AudioFormatBucket, ClassicalPersonRole } from "@shared/types/library";
import type {
  PlayEventInput,
  FavoriteEventInput,
  PlayStatsSummary,
  StatsSortMode,
  TopTrack,
  RecentTrackHistoryItem,
  RecentAlbum,
  RecentWorkHistoryItem,
  DailyPlayStats,
  HourlyPlayStats,
  TopAlbum,
  TopArtist,
  TopComposerStat,
  TopWorkStat,
  TopPerformerStat,
  FormatDistributionItem,
} from "@shared/types/stats";

const WORK_SESSION_GAP_MS = 3 * 60 * 60 * 1000;

const ensurePlayHistoryColumns = (): void => {
  if (!isDbOpen()) return;
  const database = getDb();
  const cols = database.prepare("PRAGMA table_info(play_history)").all() as { name: string }[];
  if (cols.length === 0) return;
  const existing = new Set(cols.map((col) => col.name));
  const additions: Array<[string, string]> = [
    ["work_id", "TEXT"],
    ["recording_id", "TEXT"],
    ["composer", "TEXT"],
    ["conductor", "TEXT"],
    ["completed", "INTEGER NOT NULL DEFAULT 1"],
  ];
  for (const [name, ddl] of additions) {
    if (!existing.has(name)) {
      database.exec(`ALTER TABLE play_history ADD COLUMN ${name} ${ddl}`);
    }
  }
  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_play_history_work_id ON play_history(work_id);
    CREATE INDEX IF NOT EXISTS idx_play_history_composer ON play_history(composer);
    CREATE INDEX IF NOT EXISTS idx_play_history_completed ON play_history(completed);
  `);
};

const deriveRecordingId = (track: Track): string | null => {
  const workId = track.workId?.trim();
  const albumId = track.album?.id?.trim();
  if (!workId || !albumId) return null;
  const disc = track.disc ?? 1;
  try {
    const row = getDb()
      .prepare(
        `SELECT id FROM work_recordings
         WHERE work_id = ? AND album_id = ? AND disc = ?
         LIMIT 1`,
      )
      .get(workId, albumId, disc) as { id: string } | undefined;
    if (row?.id) return row.id;
  } catch {
    // 兼容未建 work_recordings 表的旧库
  }
  return `${workId}:${albumId}:${disc}`;
};

export const insertPlayEvent = (event: PlayEventInput): void => {
  if (!isDbOpen()) return;
  try {
    ensurePlayHistoryColumns();
    const workId = event.track.workId?.trim() || null;
    const recordingId = deriveRecordingId(event.track);
    const composer = event.track.composer?.trim() || null;
    const conductor = event.track.conductor?.trim() || null;
    const completed = event.completed === false ? 0 : 1;
    getDb()
      .prepare(
        `INSERT INTO play_history
           (track_id, source, started_at, listened_ms, track_json, work_id, recording_id, composer, conductor, completed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.track.id,
        event.track.source,
        event.startedAt,
        event.listenedMs,
        JSON.stringify(event.track),
        workId,
        recordingId,
        composer,
        conductor,
        completed,
      );
  } catch (error) {
    libraryLog.error("写入播放记录失败:", error);
  }
};

export const insertFavoriteEvent = (event: FavoriteEventInput): void => {
  if (!isDbOpen()) return;
  try {
    getDb()
      .prepare(
        `INSERT INTO favorite_history (track_id, source, action, at, track_json)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        event.track.id,
        event.track.source,
        event.action,
        Date.now(),
        JSON.stringify(event.track),
      );
  } catch (error) {
    libraryLog.error("写入收藏记录失败:", error);
  }
};

const dayStartMs = (now: number): number => {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

const weekStartMs = (now: number): number => {
  const date = new Date(now);
  const daysFromMonday = (date.getDay() + 6) % 7;
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysFromMonday);
  return monday.getTime();
};

const dayKey = (date: Date): string => {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const computeStreak = (descDays: string[]): number => {
  if (descDays.length === 0) return 0;
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (descDays[0] !== dayKey(today) && descDays[0] !== dayKey(yesterday)) return 0;
  const present = new Set(descDays);
  const cursor = new Date(today);
  if (descDays[0] !== dayKey(today)) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (present.has(dayKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
};

const EMPTY_SUMMARY: PlayStatsSummary = {
  todayListenedMs: 0,
  weekListenedMs: 0,
  lastWeekListenedMs: 0,
  totalListenedMs: 0,
  weekPlayCount: 0,
  totalPlayCount: 0,
  weekFavoriteAdds: 0,
  streakDays: 0,
};

export const getStatsSummary = (): PlayStatsSummary => {
  try {
    ensurePlayHistoryColumns();
    const db = getDb();
    const now = Date.now();
    const dayStart = dayStartMs(now);
    const weekStart = weekStartMs(now);
    const lastWeekStart = weekStart - 7 * 24 * 60 * 60 * 1000;

    const scalar = (sql: string, ...params: number[]): number =>
      (db.prepare(sql).get(...params) as { value: number }).value;

    const listenedSince =
      "SELECT COALESCE(SUM(listened_ms), 0) AS value FROM play_history WHERE started_at >= ?";
    const playCountSince =
      "SELECT COALESCE(SUM(COALESCE(completed, 1)), 0) AS value FROM play_history WHERE started_at >= ?";

    const dayRows = db
      .prepare(
        "SELECT DISTINCT date(started_at / 1000, 'unixepoch', 'localtime') AS day FROM play_history ORDER BY day DESC",
      )
      .all() as { day: string }[];

    return {
      todayListenedMs: scalar(listenedSince, dayStart),
      weekListenedMs: scalar(listenedSince, weekStart),
      lastWeekListenedMs: scalar(
        "SELECT COALESCE(SUM(listened_ms), 0) AS value FROM play_history WHERE started_at >= ? AND started_at < ?",
        lastWeekStart,
        weekStart,
      ),
      totalListenedMs: scalar(listenedSince, 0),
      weekPlayCount: scalar(playCountSince, weekStart),
      totalPlayCount: scalar(playCountSince, 0),
      weekFavoriteAdds: scalar(
        "SELECT COUNT(*) AS value FROM favorite_history WHERE action = 'add' AND at >= ?",
        weekStart,
      ),
      streakDays: computeStreak(dayRows.map((row) => row.day)),
    };
  } catch (error) {
    libraryLog.error("读取播放统计失败:", error);
    return EMPTY_SUMMARY;
  }
};

export const getTopTracks = (limit: number, sort: StatsSortMode = "plays"): TopTrack[] => {
  try {
    ensurePlayHistoryColumns();
    const orderBy =
      sort === "duration"
        ? "listened_total DESC, plays DESC, MAX(started_at) DESC"
        : "plays DESC, listened_total DESC, MAX(started_at) DESC";
    const rows = getDb()
      .prepare(
        `SELECT track_json,
                COALESCE(SUM(COALESCE(completed, 1)), 0) AS plays,
                COALESCE(SUM(listened_ms), 0) AS listened_total
         FROM play_history
         WHERE source != 'streaming'
         GROUP BY source, track_id
         ORDER BY ${orderBy}
         LIMIT ?`,
      )
      .all(limit) as { track_json: string; plays: number; listened_total: number }[];
    return rows.map((row) => ({
      track: JSON.parse(row.track_json) as Track,
      playCount: row.plays,
    }));
  } catch (error) {
    libraryLog.error("读取最常播放失败:", error);
    return [];
  }
};

export const getRecentTracks = (limit = 100): RecentTrackHistoryItem[] => {
  try {
    ensurePlayHistoryColumns();
    const rows = getDb()
      .prepare(
        `SELECT track_json, started_at, listened_ms, COALESCE(completed, 1) AS completed
         FROM (
           SELECT track_json, started_at, listened_ms, completed,
                  ROW_NUMBER() OVER (PARTITION BY source, track_id ORDER BY started_at DESC, id DESC) AS rn
           FROM play_history
           WHERE source != 'streaming'
         )
         WHERE rn = 1
         ORDER BY started_at DESC
         LIMIT ?`,
      )
      .all(limit) as {
      track_json: string;
      started_at: number;
      listened_ms: number;
      completed: number;
    }[];
    return rows.map((row) => ({
      track: JSON.parse(row.track_json) as Track,
      playedAt: row.started_at,
      listenedMs: row.listened_ms,
      completed: row.completed !== 0,
    }));
  } catch (error) {
    libraryLog.error("读取最近播放失败:", error);
    return [];
  }
};

export const getRecentAlbums = (limit: number): RecentAlbum[] => {
  try {
    const rows = getDb()
      .prepare(
        `SELECT track_json, started_at
         FROM (
           SELECT track_json, started_at,
                  ROW_NUMBER() OVER (
                    PARTITION BY source,
                      COALESCE(
                        json_extract(track_json, '$.album.id'),
                        LOWER(json_extract(track_json, '$.album.name'))
                      )
                    ORDER BY started_at DESC, id DESC
                  ) AS rn
           FROM play_history
           WHERE source != 'streaming'
             AND TRIM(COALESCE(json_extract(track_json, '$.album.name'), '')) != ''
         )
         WHERE rn = 1
         ORDER BY started_at DESC
         LIMIT ?`,
      )
      .all(limit) as { track_json: string; started_at: number }[];
    return rows.map((row) => ({
      track: JSON.parse(row.track_json) as Track,
      playedAt: row.started_at,
    }));
  } catch (error) {
    libraryLog.error("读取最近播放专辑失败:", error);
    return [];
  }
};

export const getPlayHistoryDaily = (days: number): DailyPlayStats[] => {
  try {
    const startMs = dayStartMs(Date.now()) - (days - 1) * 24 * 60 * 60 * 1000;
    const rows = getDb()
      .prepare(
        `SELECT date(started_at / 1000, 'unixepoch', 'localtime') AS day,
                COUNT(*) AS playCount
         FROM play_history
         WHERE started_at >= ?
         GROUP BY day
         ORDER BY day ASC`,
      )
      .all(startMs) as { day: string; playCount: number }[];
    return rows.map((row) => ({ day: row.day, playCount: row.playCount }));
  } catch (error) {
    libraryLog.error("读取每日播放统计失败:", error);
    return [];
  }
};

export const getPlayHistoryHourly = (): HourlyPlayStats[] => {
  try {
    const rows = getDb()
      .prepare(
        `SELECT CAST(strftime('%H', started_at / 1000, 'unixepoch', 'localtime') AS INTEGER) AS hour,
                COUNT(*) AS playCount
         FROM play_history
         GROUP BY hour
         ORDER BY hour ASC`,
      )
      .all() as HourlyPlayStats[];
    const countByHour = new Map(rows.map((row) => [row.hour, row.playCount]));
    return Array.from({ length: 24 }, (_, hour) => ({
      hour,
      playCount: countByHour.get(hour) ?? 0,
    }));
  } catch (error) {
    libraryLog.error("读取分时播放统计失败:", error);
    return [];
  }
};

export const getTopAlbums = (limit: number, sort: StatsSortMode = "plays"): TopAlbum[] => {
  try {
    ensurePlayHistoryColumns();
    const orderBy =
      sort === "duration"
        ? "listened_total DESC, plays DESC, MAX(started_at) DESC"
        : "plays DESC, listened_total DESC, MAX(started_at) DESC";
    const rows = getDb()
      .prepare(
        `SELECT track_json,
                COALESCE(SUM(COALESCE(completed, 1)), 0) AS plays,
                COALESCE(SUM(listened_ms), 0) AS listened_total
         FROM play_history
         WHERE source != 'streaming'
           AND TRIM(COALESCE(json_extract(track_json, '$.album.name'), '')) != ''
         GROUP BY source,
                  COALESCE(
                    json_extract(track_json, '$.album.id'),
                    json_extract(track_json, '$.album.name')
                  )
         ORDER BY ${orderBy}
         LIMIT ?`,
      )
      .all(limit) as {
      plays: number;
      listened_total: number;
      track_json: string;
    }[];
    return rows.map((row) => ({
      track: JSON.parse(row.track_json) as Track,
      playCount: row.plays,
    }));
  } catch (error) {
    libraryLog.error("读取最常播放专辑失败:", error);
    return [];
  }
};

export const getTopArtists = (limit: number): TopArtist[] => {
  try {
    const rows = getDb()
      .prepare(
        `SELECT track_json, artist.value AS artist_json, COUNT(*) AS plays
         FROM play_history, json_each(play_history.track_json, '$.artists') artist
         WHERE play_history.source != 'streaming'
           AND TRIM(COALESCE(json_extract(artist.value, '$.name'), '')) != ''
         GROUP BY play_history.source,
                  COALESCE(
                    json_extract(artist.value, '$.id'),
                    LOWER(json_extract(artist.value, '$.name'))
                  )
         ORDER BY plays DESC, MAX(started_at) DESC
         LIMIT ?`,
      )
      .all(limit) as {
      plays: number;
      track_json: string;
      artist_json: string;
    }[];
    return rows.map((row) => ({
      artist: JSON.parse(row.artist_json) as Artist,
      track: JSON.parse(row.track_json) as Track,
      playCount: row.plays,
    }));
  } catch (error) {
    libraryLog.error("读取最常播放歌手失败:", error);
    return [];
  }
};

interface EnrichedPlayHistoryRow {
  id: number;
  track_id: string;
  source: string;
  started_at: number;
  listened_ms: number;
  track_json: string;
  work_id: string | null;
  recording_id: string | null;
  composer: string | null;
  conductor: string | null;
  completed: number | null;
  live_composer: string | null;
  live_work_id: string | null;
  live_work_title: string | null;
  live_conductor: string | null;
  live_ensemble: string | null;
  live_cover: string | null;
}

const loadEnrichedPlayHistory = (limit?: number): EnrichedPlayHistoryRow[] => {
  ensurePlayHistoryColumns();
  const limitClause = limit != null ? "LIMIT ?" : "";
  const sql = `
    SELECT ph.id, ph.track_id, ph.source, ph.started_at, ph.listened_ms, ph.track_json,
           ph.work_id, ph.recording_id, ph.composer, ph.conductor, ph.completed,
           t.composer AS live_composer,
           t.work_id AS live_work_id,
           t.work_title AS live_work_title,
           t.conductor AS live_conductor,
           t.ensemble AS live_ensemble,
           t.cover AS live_cover
    FROM play_history ph
    LEFT JOIN tracks t ON ph.source = 'local' AND t.id = ph.track_id
    WHERE ph.source != 'streaming'
    ORDER BY ph.started_at DESC, ph.id DESC
    ${limitClause}
  `;
  const stmt = getDb().prepare(sql);
  return (limit != null ? stmt.all(limit) : stmt.all()) as EnrichedPlayHistoryRow[];
};

const parseTrackJson = (raw: string): Track | null => {
  try {
    return JSON.parse(raw) as Track;
  } catch {
    return null;
  }
};

const splitNames = (value: string | null | undefined): string[] =>
  value
    ? value
        .split(/\s*[;/]\s*/)
        .map((part) => part.trim())
        .filter(Boolean)
    : [];

const loadKnownPeopleIds = (): Set<string> => {
  try {
    const rows = getDb().prepare("SELECT id FROM people").all() as { id: string }[];
    return new Set(rows.map((row) => row.id));
  } catch {
    return new Set();
  }
};

const sortByStatsMode = <T extends { listenedMs: number; completedCount: number; playCount: number }>(
  items: T[],
  sort: StatsSortMode,
): T[] =>
  items.sort((a, b) => {
    if (sort === "plays") {
      return (
        b.completedCount - a.completedCount ||
        b.listenedMs - a.listenedMs ||
        b.playCount - a.playCount
      );
    }
    return (
      b.listenedMs - a.listenedMs ||
      b.completedCount - a.completedCount ||
      b.playCount - a.playCount
    );
  });

export const getTopComposers = (
  limit: number,
  sort: StatsSortMode = "duration",
): TopComposerStat[] => {
  try {
    const rows = loadEnrichedPlayHistory();
    const knownPeople = loadKnownPeopleIds();
    const buckets = new Map<
      string,
      {
        composerId?: string;
        name: string;
        playCount: number;
        completedCount: number;
        listenedMs: number;
        works: Set<string>;
        cover?: string;
      }
    >();

    for (const row of rows) {
      const track = parseTrackJson(row.track_json);
      const rawComposer = row.live_composer ?? row.composer ?? track?.composer;
      const names = splitNames(rawComposer);
      if (names.length === 0) continue;
      const completed = row.completed === 0 ? 0 : 1;
      const workKey = row.live_work_id ?? row.work_id ?? track?.workId ?? track?.workTitle ?? track?.title;
      const cover = row.live_cover ?? track?.cover;

      const seenInRow = new Set<string>();
      for (const rawName of names) {
        const canonical = canonicalizeComposer(rawName) ?? rawName;
        const personId = computeCanonicalPersonId(canonical);
        const key = personId || normalizeSearchText(canonical);
        if (!key || seenInRow.has(key)) continue;
        seenInRow.add(key);

        const existing = buckets.get(key) ?? {
          composerId: knownPeople.has(personId) ? personId : undefined,
          name: canonical,
          playCount: 0,
          completedCount: 0,
          listenedMs: 0,
          works: new Set<string>(),
          cover: undefined,
        };
        existing.playCount += 1;
        existing.completedCount += completed;
        existing.listenedMs += row.listened_ms;
        if (workKey) existing.works.add(workKey);
        if (!existing.cover && cover) existing.cover = cover;
        buckets.set(key, existing);
      }
    }

    const result: TopComposerStat[] = [...buckets.values()].map(({ works, ...entry }) => ({
      ...entry,
      workCount: works.size,
    }));
    return sortByStatsMode(result, sort).slice(0, limit);
  } catch (error) {
    libraryLog.error("读取最常播放作曲家失败:", error);
    return [];
  }
};

export const getTopWorks = (limit: number, sort: StatsSortMode = "duration"): TopWorkStat[] => {
  try {
    const rows = loadEnrichedPlayHistory();
    const workMetaById = new Map<
      string,
      { title: string; composer?: string; catalogNumber?: string }
    >();
    try {
      const workRows = getDb()
        .prepare(
          `SELECT w.id, w.title, w.catalog_number, p.name AS composer_name
           FROM works w
           LEFT JOIN people p ON p.id = w.composer_id`,
        )
        .all() as Array<{
        id: string;
        title: string;
        catalog_number: string | null;
        composer_name: string | null;
      }>;
      for (const w of workRows) {
        workMetaById.set(w.id, {
          title: w.title,
          composer: w.composer_name ?? undefined,
          catalogNumber: w.catalog_number ?? undefined,
        });
      }
    } catch {
      // works 表不存在时回退至 play_history 快照字段
    }

    const buckets = new Map<string, TopWorkStat>();
    for (const row of rows) {
      const track = parseTrackJson(row.track_json);
      const workId = (row.live_work_id ?? row.work_id ?? track?.workId)?.trim() || undefined;
      const workMeta = workId ? workMetaById.get(workId) : undefined;
      const workTitle =
        workMeta?.title ??
        (row.live_work_title ?? track?.workTitle)?.trim() ??
        undefined;
      if (!workId && !workTitle) continue;

      const rawComposer = workMeta?.composer ?? row.live_composer ?? row.composer ?? track?.composer;
      const composer = rawComposer ? (canonicalizeComposer(rawComposer) ?? rawComposer) : undefined;
      const title = workTitle ?? track?.title ?? workId!;
      const catalogNumber = workMeta?.catalogNumber ?? extractCatalogToken(title);
      const key = workId ?? `${normalizeSearchText(composer ?? "")}::${normalizeSearchText(title)}`;
      const completed = row.completed === 0 ? 0 : 1;
      const cover = row.live_cover ?? track?.cover;

      const existing = buckets.get(key) ?? {
        ...(workId && workMetaById.has(workId) ? { workId } : workId ? { workId } : {}),
        title,
        ...(composer ? { composer } : {}),
        ...(catalogNumber ? { catalogNumber } : {}),
        playCount: 0,
        completedCount: 0,
        listenedMs: 0,
        cover: undefined,
      };
      existing.playCount += 1;
      existing.completedCount += completed;
      existing.listenedMs += row.listened_ms;
      if (!existing.cover && cover) existing.cover = cover;
      buckets.set(key, existing);
    }

    return sortByStatsMode([...buckets.values()], sort).slice(0, limit);
  } catch (error) {
    libraryLog.error("读取最常播放作品失败:", error);
    return [];
  }
};

const matchesPerformerRoleFilter = (
  candidate: ClassicalPersonRole,
  filter: ClassicalPersonRole | "all" | undefined,
): boolean => {
  if (!filter || filter === "all") return candidate !== "composer";
  if (filter === "ensemble" || filter === "orchestra") {
    return candidate === "ensemble" || candidate === "orchestra";
  }
  if (filter === "soloist" || filter === "performer") {
    return candidate === "soloist" || candidate === "performer";
  }
  return candidate === filter;
};

export const getTopPerformers = (
  limit: number,
  sort: StatsSortMode = "duration",
  role?: ClassicalPersonRole | "all",
): TopPerformerStat[] => {
  try {
    const rows = loadEnrichedPlayHistory();
    const knownPeople = loadKnownPeopleIds();

    const creditsByTrack = new Map<
      string,
      Array<{ personId: string; name: string; role: ClassicalPersonRole }>
    >();
    try {
      const creditRows = getDb()
        .prepare(
          `SELECT tc.track_id, tc.role, p.id AS person_id, p.name
           FROM track_credits tc
           INNER JOIN people p ON p.id = tc.person_id
           WHERE tc.role != 'composer'`,
        )
        .all() as Array<{
        track_id: string;
        role: ClassicalPersonRole;
        person_id: string;
        name: string;
      }>;
      for (const credit of creditRows) {
        const list = creditsByTrack.get(credit.track_id) ?? [];
        list.push({ personId: credit.person_id, name: credit.name, role: credit.role });
        creditsByTrack.set(credit.track_id, list);
      }
    } catch {
      // track_credits 不可用时回退至快照字段
    }

    const buckets = new Map<string, TopPerformerStat>();

    for (const row of rows) {
      const track = parseTrackJson(row.track_json);
      const completed = row.completed === 0 ? 0 : 1;
      const cover = row.live_cover ?? track?.cover;
      const entries: Array<{ personId?: string; name: string; role: ClassicalPersonRole }> = [];

      const indexedCredits = row.source === "local" ? creditsByTrack.get(row.track_id) : undefined;
      if (indexedCredits && indexedCredits.length > 0) {
        entries.push(...indexedCredits);
      } else {
        const composerNames = new Set(
          splitNames(row.live_composer ?? row.composer ?? track?.composer).map((n) =>
            normalizeSearchText(canonicalizeComposer(n) ?? n),
          ),
        );
        const conductors = splitNames(row.live_conductor ?? row.conductor ?? track?.conductor);
        const ensembles = splitNames(row.live_ensemble ?? track?.ensemble);
        const assigned = new Set<string>(composerNames);

        for (const name of conductors) {
          const norm = normalizeSearchText(name);
          if (!norm) continue;
          assigned.add(norm);
          const pid = computeCanonicalPersonId(name);
          entries.push({
            personId: knownPeople.has(pid) ? pid : undefined,
            name,
            role: "conductor",
          });
        }
        for (const name of ensembles) {
          const norm = normalizeSearchText(name);
          if (!norm) continue;
          assigned.add(norm);
          const pid = computeCanonicalPersonId(name);
          entries.push({
            personId: knownPeople.has(pid) ? pid : undefined,
            name,
            role: classifyEnsembleHeuristic(name) ?? "ensemble",
          });
        }
        for (const artist of track?.artists ?? []) {
          const name = artist.name.trim();
          const norm = normalizeSearchText(name);
          if (!norm || assigned.has(norm)) continue;
          assigned.add(norm);
          const pid = computeCanonicalPersonId(name);
          entries.push({
            personId: knownPeople.has(pid) ? pid : undefined,
            name,
            role: classifyEnsembleHeuristic(name) ?? "soloist",
          });
        }
      }

      const seenInRow = new Set<string>();
      for (const entry of entries) {
        if (!matchesPerformerRoleFilter(entry.role, role)) continue;
        const key = `${entry.personId ?? normalizeSearchText(entry.name)}::${entry.role}`;
        if (!key || seenInRow.has(key)) continue;
        seenInRow.add(key);

        const existing = buckets.get(key) ?? {
          ...(entry.personId ? { performerId: entry.personId } : {}),
          name: entry.name,
          role: entry.role,
          playCount: 0,
          completedCount: 0,
          listenedMs: 0,
          cover: undefined,
        };
        existing.playCount += 1;
        existing.completedCount += completed;
        existing.listenedMs += row.listened_ms;
        if (!existing.cover && cover) existing.cover = cover;
        buckets.set(key, existing);
      }
    }

    return sortByStatsMode([...buckets.values()], sort).slice(0, limit);
  } catch (error) {
    libraryLog.error("读取最常播放演绎者失败:", error);
    return [];
  }
};

const FORMAT_BUCKET_ORDER: readonly AudioFormatBucket[] = ["dsd", "hires", "cd", "lossy"];

export const getFormatDistribution = (): FormatDistributionItem[] => {
  const buckets = new Map<AudioFormatBucket, FormatDistributionItem>(
    FORMAT_BUCKET_ORDER.map((bucket) => [
      bucket,
      { bucket, trackCount: 0, playCount: 0, listenedMs: 0 },
    ]),
  );
  try {
    const db = getDb();
    const trackRows = db
      .prepare(
        `SELECT codec, sample_rate, bit_rate, channels, bits_per_sample
         FROM tracks
         WHERE path NOT IN (SELECT cue_audio_path FROM tracks WHERE cue_audio_path IS NOT NULL)`,
      )
      .all() as Array<{
      codec: string | null;
      sample_rate: number | null;
      bit_rate: number | null;
      channels: number | null;
      bits_per_sample: number | null;
    }>;
    for (const row of trackRows) {
      const quality: AudioQuality | undefined = row.codec
        ? {
            codec: row.codec,
            sampleRate: row.sample_rate ?? 0,
            bitRate: row.bit_rate ?? 0,
            channels: row.channels ?? 0,
            bitsPerSample: row.bits_per_sample ?? 0,
          }
        : undefined;
      const bucket = classifyAudioFormatBucket({ quality });
      buckets.get(bucket)!.trackCount += 1;
    }

    const playRows = db
      .prepare(
        `SELECT ph.listened_ms, ph.track_json,
                t.codec, t.sample_rate, t.bit_rate, t.channels, t.bits_per_sample
         FROM play_history ph
         LEFT JOIN tracks t ON ph.source = 'local' AND t.id = ph.track_id
         WHERE ph.source != 'streaming'`,
      )
      .all() as Array<{
      listened_ms: number;
      track_json: string;
      codec: string | null;
      sample_rate: number | null;
      bit_rate: number | null;
      channels: number | null;
      bits_per_sample: number | null;
    }>;
    for (const row of playRows) {
      const track = parseTrackJson(row.track_json);
      const quality: AudioQuality | undefined = row.codec
        ? {
            codec: row.codec,
            sampleRate: row.sample_rate ?? 0,
            bitRate: row.bit_rate ?? 0,
            channels: row.channels ?? 0,
            bitsPerSample: row.bits_per_sample ?? 0,
          }
        : track?.quality;
      const bucket = classifyAudioFormatBucket({ quality });
      const entry = buckets.get(bucket)!;
      entry.playCount += 1;
      entry.listenedMs += row.listened_ms;
    }
  } catch (error) {
    libraryLog.error("读取音频格式分布失败:", error);
  }
  return FORMAT_BUCKET_ORDER.map((bucket) => buckets.get(bucket)!);
};

export const getRecentWorks = (limit = 50): RecentWorkHistoryItem[] => {
  try {
    const rows = loadEnrichedPlayHistory(Math.max(limit * 12, 300));
    const sessions: Array<{
      key: string;
      workId?: string;
      workTitle: string;
      composer?: string;
      albumId?: string;
      albumName?: string;
      cover?: string;
      conductor?: string;
      lastPlayedAt: number;
      earliestPlayedAt: number;
      listenedMs: number;
      trackMap: Map<string, { track: Track; firstSeenAt: number }>;
    }> = [];

    for (const row of rows) {
      const track = parseTrackJson(row.track_json);
      if (!track) continue;

      const workId = (row.live_work_id ?? row.work_id ?? track.workId)?.trim() || undefined;
      const rawWorkTitle = (row.live_work_title ?? track.workTitle)?.trim() || undefined;
      const albumId = track.album?.id?.trim() || undefined;
      const albumName = track.album?.name?.trim() || undefined;
      const rawComposer = (row.live_composer ?? row.composer ?? track.composer)?.trim() || undefined;
      const composer = rawComposer ? (canonicalizeComposer(rawComposer) ?? rawComposer) : undefined;
      const conductor = (row.live_conductor ?? row.conductor ?? track.conductor)?.trim() || undefined;
      const cover = row.live_cover ?? track.cover;

      const workTitle = rawWorkTitle ?? albumName ?? track.title;
      const key = workId
        ? `work:${workId}:${albumId ?? albumName ?? ""}`
        : rawWorkTitle
          ? `title:${normalizeSearchText(composer ?? "")}:${normalizeSearchText(rawWorkTitle)}:${albumId ?? albumName ?? ""}`
          : albumId || albumName
            ? `album:${albumId ?? albumName}`
            : `track:${row.source}:${track.id}`;

      const enrichedTrack: Track = {
        ...track,
        ...(workId ? { workId } : {}),
        ...(rawWorkTitle ? { workTitle: rawWorkTitle } : {}),
        ...(composer ? { composer } : {}),
        ...(conductor ? { conductor } : {}),
        ...(cover ? { cover } : {}),
      };

      const prev = sessions[sessions.length - 1];
      if (
        prev &&
        prev.key === key &&
        !key.startsWith("track:") &&
        prev.earliestPlayedAt - row.started_at <= WORK_SESSION_GAP_MS
      ) {
        prev.listenedMs += row.listened_ms;
        prev.earliestPlayedAt = Math.min(prev.earliestPlayedAt, row.started_at);
        if (!prev.cover && cover) prev.cover = cover;
        if (!prev.conductor && conductor) prev.conductor = conductor;
        if (!prev.composer && composer) prev.composer = composer;
        const existingTrack = prev.trackMap.get(track.id);
        if (!existingTrack) {
          prev.trackMap.set(track.id, { track: enrichedTrack, firstSeenAt: row.started_at });
        } else {
          existingTrack.firstSeenAt = Math.min(existingTrack.firstSeenAt, row.started_at);
        }
      } else {
        const trackMap = new Map<string, { track: Track; firstSeenAt: number }>();
        trackMap.set(track.id, { track: enrichedTrack, firstSeenAt: row.started_at });
        sessions.push({
          key,
          workId,
          workTitle,
          composer,
          albumId,
          albumName,
          cover,
          conductor,
          lastPlayedAt: row.started_at,
          earliestPlayedAt: row.started_at,
          listenedMs: row.listened_ms,
          trackMap,
        });
      }
    }

    return sessions.slice(0, limit).map((session) => {
      const tracks = [...session.trackMap.values()]
        .sort((a, b) => {
          const discDiff = (a.track.disc ?? 1) - (b.track.disc ?? 1);
          if (discDiff !== 0) return discDiff;
          const mvtDiff =
            (a.track.movementNumber ?? a.track.track ?? Number.MAX_SAFE_INTEGER) -
            (b.track.movementNumber ?? b.track.track ?? Number.MAX_SAFE_INTEGER);
          if (mvtDiff !== 0) return mvtDiff;
          return a.firstSeenAt - b.firstSeenAt;
        })
        .map((entry) => entry.track);
      return {
        id: `${session.key}:${session.lastPlayedAt}`,
        ...(session.workId ? { workId: session.workId } : {}),
        workTitle: session.workTitle,
        ...(session.composer ? { composer: session.composer } : {}),
        ...(session.albumId ? { albumId: session.albumId } : {}),
        ...(session.albumName ? { albumName: session.albumName } : {}),
        ...(session.cover ? { cover: session.cover } : {}),
        ...(session.conductor ? { conductor: session.conductor } : {}),
        lastPlayedAt: session.lastPlayedAt,
        listenedMs: session.listenedMs,
        trackCount: tracks.length,
        tracks,
      };
    });
  } catch (error) {
    libraryLog.error("读取最近播放作品失败:", error);
    return [];
  }
};
