import { createHash } from "node:crypto";
import type { Album, Artist, Track } from "@shared/types/player";
import type {
  AlbumSummary,
  AudioFormatBucket,
  ClassicalPersonRole,
  ComposerDetail,
  ComposerSummary,
  ContainerFilter,
  LibraryFacetOption,
  LibraryFacets,
  LibraryFilterParams,
  PerformerDetail,
  PerformerSummary,
  WorkDetail,
  WorkRecordingItem,
  WorkSummary,
} from "@shared/types/library";
import {
  classifyEnsembleHeuristic,
  computeCanonicalPersonId,
  computePersonSortName,
  computeWorkId,
  extractCatalogToken,
  groupAlbumWorks,
  inferWorkFormGenre,
  lookupComposerInfo,
  normalizeCatalogToken,
  normalizeSearchText,
  normalizeWorkTitleForMerge,
  parseCatalogParts,
  parsePerformerRoleText,
} from "@main/utils/classicalGrouping";
import {
  createLocalAlbumId,
  inferDiscNumberFromPath,
} from "@main/utils/localAlbum";
import { sacdIsoPathFromVirtual } from "@main/utils/localPhysicalSource";
import { getDb } from "./index";
import {
  getAlbumList,
  getAllTracks,
  getTracksByIds,
  type TrackClassicalExtra,
} from "./queries";
import { applyOverrideToTrack, getAllTrackOverrides } from "./metadataOverrides";

interface RawTrackIndexRow {
  id: string;
  path: string;
  cue_path: string | null;
  cue_audio_path: string | null;
  cue_start_ms: number | null;
  cue_end_ms: number | null;
  cue_start_frame75: number | null;
  cue_end_frame75: number | null;
  title: string;
  track: number | null;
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
  composer: string | null;
  work_id: string | null;
  work_title: string | null;
  movement_title: string | null;
  movement_number: number | null;
  movement_total: number | null;
  conductor: string | null;
  ensemble: string | null;
  performers_json: string | null;
  disc_subtitle: string | null;
  label: string | null;
  catalog_number: string | null;
  recording_date: string | null;
  genre: string | null;
  classical_extra_json: string | null;
}

interface PersonRecord {
  id: string;
  name: string;
  normalizedName: string;
  sortName: string;
  period?: string;
  birthYear?: number;
  deathYear?: number;
  aliases: Set<string>;
}

interface CreditRecord {
  trackId: string;
  personId: string;
  role: ClassicalPersonRole;
  instrument: string;
  position: number;
}

interface WorkRecord {
  id: string;
  composerId?: string;
  title: string;
  normalizedTitle: string;
  catalogType?: string;
  catalogNumber?: string;
  catalogSortKey?: string;
  formGenre?: string;
  period?: string;
  source: "tag" | "heuristic";
}

interface WorkRecordingRecord {
  id: string;
  workId: string;
  albumId: string;
  albumName: string;
  disc: number;
  discSubtitle?: string;
  year?: number;
  recordingDate?: string;
  label?: string;
  catalogNumber?: string;
  cover?: string;
  trackCount: number;
  durationMs: number;
  formatSummary?: string;
  formats: string[];
  isBoxSet: boolean;
  conductors: string[];
  ensembles: string[];
  soloists: string[];
  trackIds: string[];
}

const excludeCueContainer = (col = "path"): string =>
  `${col} NOT IN (SELECT cue_audio_path FROM tracks WHERE cue_audio_path IS NOT NULL)`;

const parseJsonSafe = <T>(raw: string | null | undefined): T | undefined => {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
};

const splitDisplayNames = (raw: string | null | undefined): string[] => {
  if (!raw) return [];
  return raw
    .split(/\s*[;/]\s*/)
    .map((v) => v.trim())
    .filter(Boolean);
};

const extractYear = (value: string | undefined): number | undefined => {
  if (!value) return undefined;
  const match = value.trim().match(/^(\d{4})/);
  if (!match) return undefined;
  const year = Number(match[1]);
  return Number.isInteger(year) && year > 0 ? year : undefined;
};

const yearToDecade = (year: number | undefined): string | undefined => {
  if (!year || year < 1000) return undefined;
  return `${Math.floor(year / 10) * 10}s`;
};

const LOSSLESS_CODECS = new Set([
  "flac",
  "wav",
  "aiff",
  "aif",
  "alac",
  "ape",
  "wavpack",
  "wv",
  "tta",
  "tak",
]);

export const classifyAudioFormatBucket = (track: Pick<Track, "quality">): AudioFormatBucket => {
  const q = track.quality;
  if (!q?.codec) return "lossy";
  const codec = q.codec.toLowerCase();
  if (codec.includes("dsd") || codec.includes("sacd") || codec.includes("dst")) return "dsd";
  const isLossless = LOSSLESS_CODECS.has(codec) || codec.startsWith("pcm_");
  if (!isLossless) return "lossy";
  if ((q.bitsPerSample && q.bitsPerSample > 16) || (q.sampleRate && q.sampleRate > 48_000)) {
    return "hires";
  }
  return "cd";
};

const formatQualityBadge = (track: Pick<Track, "quality">): string | undefined => {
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

const hasDiacritics = (value: string): boolean => value !== value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");

const rawRowToTrack = (row: RawTrackIndexRow): Track => {
  const sourcePath = row.cue_path ?? row.cue_audio_path ?? row.path;
  const album = parseJsonSafe<Album>(row.album);
  if (album?.name) album.id = createLocalAlbumId(album.name, sourcePath);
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
    artists: parseJsonSafe<Artist[]>(row.artists) ?? [],
    album,
    duration: row.duration,
    cover: row.cover ?? undefined,
    fileSize: row.file_size,
    mtime: row.file_mtime ?? undefined,
    ctime: row.file_ctime ?? undefined,
    quality:
      row.codec != null
        ? {
            codec: row.codec,
            sampleRate: row.sample_rate ?? 0,
            bitRate: row.bit_rate ?? 0,
            channels: row.channels ?? 0,
            bitsPerSample: row.bits_per_sample ?? 0,
          }
        : undefined,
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
  return track;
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

const inferPeriodFromGenre = (genre: string | undefined): string | undefined => {
  if (!genre) return undefined;
  const lower = genre.toLowerCase();
  if (/medieval|中世纪/.test(lower)) return "Medieval";
  if (/renaissance|文艺复兴/.test(lower)) return "Renaissance";
  if (/baroque|巴洛克/.test(lower)) return "Baroque";
  if (/romantic|浪漫/.test(lower)) return "Romantic";
  if (/contemporary|现代|当代/.test(lower)) return "Contemporary";
  if (/20th|二十世纪|印象/.test(lower)) return "20th Century";
  return undefined;
};

const ROLE_PRIORITY: Record<ClassicalPersonRole, number> = {
  conductor: 0,
  orchestra: 1,
  ensemble: 2,
  soloist: 3,
  performer: 4,
  album_artist: 5,
  composer: 6,
};

export const rebuildClassicalIndexes = (): void => {
  const database = getDb();
  const rows = database
    .prepare(`SELECT * FROM tracks WHERE ${excludeCueContainer()}`)
    .all() as RawTrackIndexRow[];

  const people = new Map<string, PersonRecord>();
  const credits: CreditRecord[] = [];
  const creditDedup = new Set<string>();
  const works = new Map<string, WorkRecord>();
  const recordings: WorkRecordingRecord[] = [];
  const trackCanonicalWorkId = new Map<string, string>();
  const trackCreditsByTrack = new Map<string, CreditRecord[]>();

  const registerPerson = (rawName: string): PersonRecord | null => {
    const trimmed = rawName.trim();
    if (!trimmed) return null;
    const dict = lookupComposerInfo(trimmed);
    const id = computeCanonicalPersonId(trimmed);
    const displayName = dict ? dict.name : trimmed;
    const normalizedName = normalizeSearchText(displayName);
    if (!normalizedName) return null;

    let person = people.get(id);
    if (!person) {
      person = {
        id,
        name: displayName,
        normalizedName,
        sortName: dict ? dict.sortName : computePersonSortName(displayName),
        period: dict?.period,
        birthYear: dict?.birthYear,
        deathYear: dict?.deathYear,
        aliases: new Set<string>([normalizedName]),
      };
      if (dict) {
        for (const alias of dict.aliases) {
          const normAlias = normalizeSearchText(alias);
          if (normAlias) person.aliases.add(normAlias);
        }
      }
      people.set(id, person);
    } else if (!dict && hasDiacritics(trimmed) && !hasDiacritics(person.name)) {
      person.name = trimmed;
      person.sortName = computePersonSortName(trimmed);
    }

    const rawNorm = normalizeSearchText(trimmed);
    if (rawNorm) person.aliases.add(rawNorm);
    return person;
  };

  const addCredit = (
    trackId: string,
    rawName: string,
    role: ClassicalPersonRole,
    instrument = "",
    position = 0,
  ): PersonRecord | null => {
    const person = registerPerson(rawName);
    if (!person) return null;
    const cleanInstrument = instrument.trim();
    const dedupKey = `${trackId}\0${person.id}\0${role}\0${cleanInstrument.toLowerCase()}`;
    if (creditDedup.has(dedupKey)) return person;
    creditDedup.add(dedupKey);
    const record: CreditRecord = {
      trackId,
      personId: person.id,
      role,
      instrument: cleanInstrument,
      position,
    };
    credits.push(record);
    const bucket = trackCreditsByTrack.get(trackId) ?? [];
    bucket.push(record);
    trackCreditsByTrack.set(trackId, bucket);
    return person;
  };

  const overrides = getAllTrackOverrides();
  const parsedTracks = rows.map((row) => {
    const override = overrides.get(row.id);
    const track = applyOverrideToTrack(rawRowToTrack(row), override);
    const basePerformers = parseJsonSafe<string[]>(row.performers_json) ?? [];
    const performers =
      override?.performers !== undefined ? (override.performers ?? []) : basePerformers;
    const extra = parseJsonSafe<TrackClassicalExtra>(row.classical_extra_json);
    return { row, override, track, performers, extra };
  });

  const byAlbum = new Map<
    string,
    { albumName: string; discs: Set<number>; items: typeof parsedTracks }
  >();
  const trackItemById = new Map<string, (typeof parsedTracks)[number]>();

  for (const item of parsedTracks) {
    trackItemById.set(item.track.id, item);
    const albumId = item.track.album?.id ?? `unassigned:${item.track.id}`;
    const albumName = item.track.album?.name ?? "";
    const bucket = byAlbum.get(albumId) ?? { albumName, discs: new Set<number>(), items: [] };
    bucket.discs.add(item.track.disc ?? 1);
    bucket.items.push(item);
    byAlbum.set(albumId, bucket);

    const assignedPeopleOnTrack = new Set<string>();
    let position = 0;

    const composerNames =
      item.override?.composer !== undefined
        ? splitDisplayNames(item.override.composer)
        : item.extra?.composers && item.extra.composers.length > 0
          ? item.extra.composers
          : splitDisplayNames(item.row.composer);
    for (const name of composerNames) {
      const person = addCredit(item.track.id, name, "composer", "", position++);
      if (person) assignedPeopleOnTrack.add(person.id);
    }

    const conductorNames =
      item.override?.conductor !== undefined
        ? splitDisplayNames(item.override.conductor)
        : item.extra?.conductors && item.extra.conductors.length > 0
          ? item.extra.conductors
          : splitDisplayNames(item.row.conductor);
    for (const name of conductorNames) {
      const person = addCredit(item.track.id, name, "conductor", "", position++);
      if (person) assignedPeopleOnTrack.add(person.id);
    }

    const ensembleNames =
      item.override?.ensemble !== undefined
        ? splitDisplayNames(item.override.ensemble)
        : item.extra?.ensembles && item.extra.ensembles.length > 0
          ? item.extra.ensembles
          : splitDisplayNames(item.row.ensemble);
    for (const name of ensembleNames) {
      const role = classifyEnsembleHeuristic(name) ?? "ensemble";
      const person = addCredit(item.track.id, name, role, "", position++);
      if (person) assignedPeopleOnTrack.add(person.id);
    }

    for (const rawPerf of item.performers) {
      const parsed = parsePerformerRoleText(rawPerf);
      if (!parsed.name) continue;
      const role = parsed.explicitRole ?? "performer";
      const person = addCredit(item.track.id, parsed.name, role, parsed.instrument ?? "", position++);
      if (person) assignedPeopleOnTrack.add(person.id);
    }

    for (const artist of item.track.artists) {
      const name = artist.name.trim();
      if (!name) continue;
      const candidateId = computeCanonicalPersonId(name);
      if (assignedPeopleOnTrack.has(candidateId)) continue;
      const ensembleRole = classifyEnsembleHeuristic(name);
      const role: ClassicalPersonRole = ensembleRole ?? "performer";
      const person = addCredit(item.track.id, name, role, "", position++);
      if (person) assignedPeopleOnTrack.add(person.id);
    }

    const albumArtist = item.track.album?.artist?.trim();
    if (albumArtist) {
      const candidateId = computeCanonicalPersonId(albumArtist);
      if (!assignedPeopleOnTrack.has(candidateId)) {
        addCredit(item.track.id, albumArtist, "album_artist", "", position++);
      }
    }
  }

  for (const [albumId, bucket] of byAlbum) {
    bucket.items.sort((a, b) => compareAlbumTracks(a.track, b.track));
    const orderedTracks = bucket.items.map((item) => item.track);
    const isBoxSet = bucket.discs.size >= 4;
    const { works: albumWorks } = groupAlbumWorks(orderedTracks);

    for (const group of albumWorks) {
      const groupItems = group.trackIds
        .map((id) => trackItemById.get(id))
        .filter((item): item is (typeof parsedTracks)[number] => item !== undefined);
      if (groupItems.length === 0) continue;

      let composerPerson: PersonRecord | null = null;
      if (group.composer) {
        composerPerson = registerPerson(group.composer);
      } else {
        for (const gi of groupItems) {
          const existingComposer = (trackCreditsByTrack.get(gi.track.id) ?? []).find(
            (c) => c.role === "composer",
          );
          if (existingComposer) {
            composerPerson = people.get(existingComposer.personId) ?? null;
            break;
          }
        }
      }

      if (composerPerson) {
        for (const gi of groupItems) {
          addCredit(gi.track.id, composerPerson.name, "composer", "", 0);
        }
      }

      const catalogParts = parseCatalogParts(group.catalogNumber ?? group.title);
      const canonicalWorkId = computeWorkId(
        composerPerson?.name ?? group.composer,
        group.title,
        catalogParts?.display ?? group.catalogNumber,
      );

      for (const gi of groupItems) {
        trackCanonicalWorkId.set(gi.track.id, canonicalWorkId);
      }

      const formGenre = inferWorkFormGenre(group.title);
      const period =
        composerPerson?.period ??
        groupItems.map((gi) => inferPeriodFromGenre(gi.track.genre)).find(Boolean);

      const existingWork = works.get(canonicalWorkId);
      if (!existingWork) {
        works.set(canonicalWorkId, {
          id: canonicalWorkId,
          composerId: composerPerson?.id,
          title: group.title,
          normalizedTitle: normalizeWorkTitleForMerge(group.title, composerPerson?.name),
          catalogType: catalogParts?.catalogType,
          catalogNumber: catalogParts?.catalogNumber,
          catalogSortKey: catalogParts?.catalogSortKey,
          formGenre,
          period,
          source: group.source,
        });
      } else {
        if (existingWork.source === "heuristic" && group.source === "tag") {
          existingWork.source = "tag";
          existingWork.title = group.title;
        }
        if (!existingWork.composerId && composerPerson?.id) {
          existingWork.composerId = composerPerson.id;
        }
        if (!existingWork.catalogType && catalogParts) {
          existingWork.catalogType = catalogParts.catalogType;
          existingWork.catalogNumber = catalogParts.catalogNumber;
          existingWork.catalogSortKey = catalogParts.catalogSortKey;
        }
        if (!existingWork.formGenre && formGenre) existingWork.formGenre = formGenre;
        if (!existingWork.period && period) existingWork.period = period;
      }

      const conductors = new Set<string>();
      const ensembles = new Set<string>();
      const soloists = new Set<string>();
      const formats = new Set<string>();
      let discSubtitle: string | undefined;
      let year: number | undefined;
      let recordingDate: string | undefined;
      let label: string | undefined;
      let catalogNumber: string | undefined;
      let cover: string | undefined;

      for (const gi of groupItems) {
        const trackCredits = trackCreditsByTrack.get(gi.track.id) ?? [];
        for (const credit of trackCredits) {
          const person = people.get(credit.personId);
          if (!person) continue;
          if (credit.role === "conductor") conductors.add(person.name);
          else if (credit.role === "orchestra" || credit.role === "ensemble") {
            ensembles.add(person.name);
          } else if (credit.role === "soloist") {
            soloists.add(credit.instrument ? `${person.name} (${credit.instrument})` : person.name);
          }
        }
        const badge = formatQualityBadge(gi.track);
        if (badge) formats.add(badge);
        if (!discSubtitle && gi.track.discSubtitle) discSubtitle = gi.track.discSubtitle;
        if (!recordingDate && gi.track.recordingDate) recordingDate = gi.track.recordingDate;
        const candidateYear = extractYear(gi.track.recordingDate) ?? gi.track.album?.year;
        if (year == null && candidateYear != null) year = candidateYear;
        if (!label && gi.track.label) label = gi.track.label;
        if (!catalogNumber && gi.track.catalogNumber) catalogNumber = gi.track.catalogNumber;
        if (!cover && gi.track.cover) cover = gi.track.cover;
      }

      const formatList = [...formats];
      const recId = `rec_${createHash("sha256")
        .update(`${canonicalWorkId}\0${albumId}\0${group.disc}\0${group.trackIds[0]}`)
        .digest("hex")
        .slice(0, 16)}`;
      recordings.push({
        id: recId,
        workId: canonicalWorkId,
        albumId,
        albumName: bucket.albumName,
        disc: group.disc,
        discSubtitle,
        year,
        recordingDate,
        label,
        catalogNumber,
        cover,
        trackCount: group.trackIds.length,
        durationMs: group.durationMs,
        formatSummary: formatList[0],
        formats: formatList,
        isBoxSet,
        conductors: [...conductors],
        ensembles: [...ensembles],
        soloists: [...soloists],
        trackIds: group.trackIds,
      });
    }
  }

  database.transaction(() => {
    database.exec(`
      DELETE FROM people;
      DELETE FROM person_aliases;
      DELETE FROM track_credits;
      DELETE FROM works;
      DELETE FROM work_recordings;
      DELETE FROM library_fts;
    `);

    const insertPerson = database.prepare(`
      INSERT INTO people (id, name, normalized_name, sort_name, period, birth_year, death_year)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const insertAlias = database.prepare(`
      INSERT OR IGNORE INTO person_aliases (alias_normalized, person_id)
      VALUES (?, ?)
    `);
    for (const person of people.values()) {
      insertPerson.run(
        person.id,
        person.name,
        person.normalizedName,
        person.sortName,
        person.period ?? null,
        person.birthYear ?? null,
        person.deathYear ?? null,
      );
      for (const alias of person.aliases) {
        insertAlias.run(alias, person.id);
      }
    }

    const insertCredit = database.prepare(`
      INSERT OR IGNORE INTO track_credits (track_id, person_id, role, instrument, position)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const credit of credits) {
      insertCredit.run(
        credit.trackId,
        credit.personId,
        credit.role,
        credit.instrument,
        credit.position,
      );
    }

    const insertWork = database.prepare(`
      INSERT INTO works (id, composer_id, title, normalized_title, catalog_type, catalog_number, catalog_sort_key, form_genre, period, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const work of works.values()) {
      insertWork.run(
        work.id,
        work.composerId ?? null,
        work.title,
        work.normalizedTitle,
        work.catalogType ?? null,
        work.catalogNumber ?? null,
        work.catalogSortKey ?? null,
        work.formGenre ?? null,
        work.period ?? null,
        work.source,
      );
    }

    const insertRecording = database.prepare(`
      INSERT INTO work_recordings
        (id, work_id, album_id, album_name, disc, disc_subtitle, year, recording_date, label, catalog_number,
         cover, track_count, duration_ms, format_summary, formats_json, is_box_set,
         conductors_json, ensembles_json, soloists_json, track_ids_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const rec of recordings) {
      insertRecording.run(
        rec.id,
        rec.workId,
        rec.albumId,
        rec.albumName,
        rec.disc,
        rec.discSubtitle ?? null,
        rec.year ?? null,
        rec.recordingDate ?? null,
        rec.label ?? null,
        rec.catalogNumber ?? null,
        rec.cover ?? null,
        rec.trackCount,
        rec.durationMs,
        rec.formatSummary ?? null,
        JSON.stringify(rec.formats),
        rec.isBoxSet ? 1 : 0,
        JSON.stringify(rec.conductors),
        JSON.stringify(rec.ensembles),
        JSON.stringify(rec.soloists),
        JSON.stringify(rec.trackIds),
      );
    }

    const updateTrackWorkId = database.prepare("UPDATE tracks SET work_id = ? WHERE id = ?");
    for (const [trackId, workId] of trackCanonicalWorkId) {
      updateTrackWorkId.run(workId, trackId);
    }

    const insertFts = database.prepare(`
      INSERT INTO library_fts
        (track_id, title, work_title, catalog_number, composer_names, performer_names, album_title, disc_subtitle, label)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of parsedTracks) {
      const workId = trackCanonicalWorkId.get(item.track.id) ?? item.track.workId;
      const work = workId ? works.get(workId) : undefined;
      const trackCredits = trackCreditsByTrack.get(item.track.id) ?? [];

      const composerTerms = new Set<string>();
      const performerTerms = new Set<string>();
      for (const credit of trackCredits) {
        const person = people.get(credit.personId);
        if (!person) continue;
        if (credit.role === "composer") {
          composerTerms.add(person.name);
          const dict = lookupComposerInfo(person.name);
          if (dict) {
            for (const alias of dict.aliases) composerTerms.add(alias);
          }
        } else {
          performerTerms.add(person.name);
          if (credit.instrument) performerTerms.add(credit.instrument);
        }
      }
      for (const artist of item.track.artists) {
        if (artist.name.trim()) performerTerms.add(artist.name.trim());
      }

      const catalogTerms = new Set<string>();
      for (const candidate of [
        item.track.catalogNumber,
        work?.catalogType && work?.catalogNumber ? `${work.catalogType} ${work.catalogNumber}` : undefined,
        extractCatalogToken(item.track.workTitle),
        extractCatalogToken(item.track.title),
      ]) {
        if (!candidate) continue;
        catalogTerms.add(candidate);
        catalogTerms.add(normalizeCatalogToken(candidate));
      }

      insertFts.run(
        item.track.id,
        item.track.title,
        work?.title ?? item.track.workTitle ?? "",
        [...catalogTerms].join(" "),
        [...composerTerms].join(" "),
        [...performerTerms].join(" "),
        item.track.album?.name ?? "",
        item.track.discSubtitle ?? "",
        item.track.label ?? "",
      );
    }
  })();
};

export const ensureClassicalIndexes = (): void => {
  const database = getDb();
  const trackCount = (
    database
      .prepare(`SELECT COUNT(*) AS count FROM tracks WHERE ${excludeCueContainer()}`)
      .get() as { count: number }
  ).count;
  if (trackCount === 0) return;

  const ftsCount = (
    database.prepare("SELECT COUNT(*) AS count FROM library_fts").get() as { count: number }
  ).count;
  const peopleCount = (
    database.prepare("SELECT COUNT(*) AS count FROM people").get() as { count: number }
  ).count;
  const worksCount = (
    database.prepare("SELECT COUNT(*) AS count FROM works").get() as { count: number }
  ).count;

  if (ftsCount === 0 || (peopleCount === 0 && worksCount === 0)) {
    rebuildClassicalIndexes();
  }
};

const buildFtsMatchQuery = (rawQuery: string): string | null => {
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  const catalogToken = extractCatalogToken(trimmed);
  const terms: string[] = [];

  if (catalogToken) {
    const compact = normalizeCatalogToken(catalogToken);
    if (compact) terms.push(`"${compact.replace(/"/g, "")}"*`);
  }

  const normalized = normalizeSearchText(trimmed);
  if (!normalized) return terms.length > 0 ? terms.join(" OR ") : null;

  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;

  const tokenExpr = tokens.map((token) => `"${token.replace(/"/g, "")}"*`).join(" AND ");
  if (terms.length > 0) {
    return `(${tokenExpr}) OR (${terms.join(" OR ")})`;
  }
  return tokenExpr;
};

export const searchTrackIdsViaFts = (query: string): string[] | null => {
  const database = getDb();
  const ftsCount = (
    database.prepare("SELECT COUNT(*) AS count FROM library_fts").get() as { count: number }
  ).count;
  if (ftsCount === 0) return null;

  const matchExpr = buildFtsMatchQuery(query);
  if (!matchExpr) return [];

  try {
    const rows = database
      .prepare(
        `SELECT track_id
         FROM library_fts
         WHERE library_fts MATCH ?
         ORDER BY bm25(library_fts)`,
      )
      .all(matchExpr) as { track_id: string }[];
    return rows.map((row) => row.track_id);
  } catch {
    return null;
  }
};

const loadAlbumDiscCounts = (tracks: Track[]): Map<string, number> => {
  const discsByAlbum = new Map<string, Set<number>>();
  for (const track of tracks) {
    if (!track.album?.id) continue;
    const set = discsByAlbum.get(track.album.id) ?? new Set<number>();
    set.add(track.disc ?? 1);
    discsByAlbum.set(track.album.id, set);
  }
  const counts = new Map<string, number>();
  for (const [albumId, set] of discsByAlbum) counts.set(albumId, set.size);
  return counts;
};

const trackMatchesContainer = (
  track: Track,
  container: ContainerFilter,
  albumDiscCounts: Map<string, number>,
): boolean => {
  const discCount = track.album?.id ? (albumDiscCounts.get(track.album.id) ?? 1) : 1;
  switch (container) {
    case "single":
      return discCount <= 1;
    case "multidisc":
      return discCount >= 2;
    case "boxset":
      return discCount >= 4;
    case "sacd":
      return (
        sacdIsoPathFromVirtual(track.path) != null ||
        Boolean(track.quality?.codec?.toLowerCase().startsWith("sacd"))
      );
    case "cue":
      return Boolean(track.cuePath);
  }
};

const loadTrackCreditIndex = (): {
  peopleById: Map<
    string,
    {
      id: string;
      name: string;
      normalized_name: string;
      sort_name: string;
      period: string | null;
      birth_year: number | null;
      death_year: number | null;
    }
  >;
  creditsByTrack: Map<string, Array<{ personId: string; role: ClassicalPersonRole }>>;
  trackIdsByComposer: Map<string, Set<string>>;
  trackIdsByPerson: Map<string, Set<string>>;
  trackIdsByPersonRole: Map<string, Set<string>>;
} => {
  const database = getDb();
  const peopleRows = database.prepare("SELECT * FROM people").all() as Array<{
    id: string;
    name: string;
    normalized_name: string;
    sort_name: string;
    period: string | null;
    birth_year: number | null;
    death_year: number | null;
  }>;
  const peopleById = new Map(peopleRows.map((row) => [row.id, row]));

  const creditRows = database
    .prepare("SELECT track_id, person_id, role FROM track_credits")
    .all() as Array<{ track_id: string; person_id: string; role: ClassicalPersonRole }>;

  const creditsByTrack = new Map<string, Array<{ personId: string; role: ClassicalPersonRole }>>();
  const trackIdsByComposer = new Map<string, Set<string>>();
  const trackIdsByPerson = new Map<string, Set<string>>();
  const trackIdsByPersonRole = new Map<string, Set<string>>();

  for (const row of creditRows) {
    const list = creditsByTrack.get(row.track_id) ?? [];
    list.push({ personId: row.person_id, role: row.role });
    creditsByTrack.set(row.track_id, list);

    const byPerson = trackIdsByPerson.get(row.person_id) ?? new Set<string>();
    byPerson.add(row.track_id);
    trackIdsByPerson.set(row.person_id, byPerson);

    const roleKey = `${row.person_id}\0${row.role}`;
    const byPersonRole = trackIdsByPersonRole.get(roleKey) ?? new Set<string>();
    byPersonRole.add(row.track_id);
    trackIdsByPersonRole.set(roleKey, byPersonRole);

    if (row.role === "composer") {
      const byComposer = trackIdsByComposer.get(row.person_id) ?? new Set<string>();
      byComposer.add(row.track_id);
      trackIdsByComposer.set(row.person_id, byComposer);
    }
  }

  return { peopleById, creditsByTrack, trackIdsByComposer, trackIdsByPerson, trackIdsByPersonRole };
};

const filterVisibleTracks = (
  params: LibraryFilterParams = {},
  options: { skipFacet?: keyof LibraryFilterParams } = {},
): {
  tracks: Track[];
  albumDiscCounts: Map<string, number>;
  creditIndex: ReturnType<typeof loadTrackCreditIndex>;
} => {
  ensureClassicalIndexes();
  const allTracks = getAllTracks();
  const cueContainers = new Set<string>();
  for (const track of allTracks) {
    if (track.cueAudioPath) cueContainers.add(track.cueAudioPath);
  }
  const visible = allTracks.filter((track) => !track.path || !cueContainers.has(track.path));
  const albumDiscCounts = loadAlbumDiscCounts(visible);
  const creditIndex = loadTrackCreditIndex();

  const skip = options.skipFacet;
  const ftsIds =
    params.q?.trim() && skip !== "q" ? new Set(searchTrackIdsViaFts(params.q) ?? []) : null;
  const normQuery = params.q?.trim() && skip !== "q" ? normalizeSearchText(params.q) : "";

  const filtered = visible.filter((track) => {
    if (params.composerId && skip !== "composerId") {
      if (!creditIndex.trackIdsByComposer.get(params.composerId)?.has(track.id)) return false;
    }
    if (params.performerId && skip !== "performerId") {
      const set = params.performerRole
        ? creditIndex.trackIdsByPersonRole.get(`${params.performerId}\0${params.performerRole}`)
        : creditIndex.trackIdsByPerson.get(params.performerId);
      if (!set?.has(track.id)) return false;
    } else if (params.performerRole && skip !== "performerRole") {
      const hasRole = (creditIndex.creditsByTrack.get(track.id) ?? []).some(
        (c) => c.role === params.performerRole,
      );
      if (!hasRole) return false;
    }
    if (params.period && skip !== "period") {
      const composerPeriods = (creditIndex.creditsByTrack.get(track.id) ?? [])
        .filter((c) => c.role === "composer")
        .map((c) => creditIndex.peopleById.get(c.personId)?.period)
        .filter((p): p is string => Boolean(p));
      const inferred = inferPeriodFromGenre(track.genre);
      const target = params.period.toLowerCase();
      if (
        !composerPeriods.some((p) => p.toLowerCase() === target) &&
        inferred?.toLowerCase() !== target
      ) {
        return false;
      }
    }
    if (params.label && skip !== "label") {
      if ((track.label ?? "").trim().toLowerCase() !== params.label.trim().toLowerCase()) {
        return false;
      }
    }
    if (params.format && skip !== "format") {
      if (classifyAudioFormatBucket(track) !== params.format) return false;
    }
    if (params.container && skip !== "container") {
      if (!trackMatchesContainer(track, params.container, albumDiscCounts)) return false;
    }
    if (params.decade && skip !== "decade") {
      const year = extractYear(track.recordingDate) ?? track.album?.year;
      if (yearToDecade(year) !== params.decade) return false;
    }
    if (normQuery) {
      if (ftsIds?.has(track.id)) return true;
      const hay = [
        track.title,
        track.workTitle,
        track.composer,
        track.conductor,
        track.ensemble,
        track.album?.name,
        track.discSubtitle,
        track.label,
        track.catalogNumber,
        ...track.artists.map((a) => a.name),
      ]
        .filter(Boolean)
        .join(" ");
      if (!normalizeSearchText(hay).includes(normQuery)) return false;
    }
    return true;
  });

  return { tracks: filtered, albumDiscCounts, creditIndex };
};

export const getComposers = (
  params: Pick<LibraryFilterParams, "q" | "period" | "sort" | "order"> = {},
): ComposerSummary[] => {
  ensureClassicalIndexes();
  const database = getDb();
  const rows = database
    .prepare(
      `SELECT p.id, p.name, p.sort_name, p.period, p.birth_year, p.death_year,
              COUNT(DISTINCT tc.track_id) AS track_count,
              COUNT(DISTINCT CASE WHEN t.album IS NOT NULL THEN json_extract(t.album, '$.id') END) AS album_count,
              MAX(t.cover) AS cover
       FROM people p
       JOIN track_credits tc ON tc.person_id = p.id AND tc.role = 'composer'
       JOIN tracks t ON t.id = tc.track_id
       GROUP BY p.id`,
    )
    .all() as Array<{
    id: string;
    name: string;
    sort_name: string;
    period: string | null;
    birth_year: number | null;
    death_year: number | null;
    track_count: number;
    album_count: number;
    cover: string | null;
  }>;

  const workStats = new Map<string, { workCount: number; recordingCount: number }>();
  const workRows = database
    .prepare(
      `SELECT w.composer_id,
              COUNT(DISTINCT w.id) AS work_count,
              COUNT(DISTINCT wr.id) AS recording_count
       FROM works w
       LEFT JOIN work_recordings wr ON wr.work_id = w.id
       WHERE w.composer_id IS NOT NULL
       GROUP BY w.composer_id`,
    )
    .all() as Array<{ composer_id: string; work_count: number; recording_count: number }>;
  for (const row of workRows) {
    workStats.set(row.composer_id, {
      workCount: row.work_count,
      recordingCount: row.recording_count,
    });
  }

  const aliasesByPerson = new Map<string, string[]>();
  if (params.q?.trim()) {
    const aliasRows = database
      .prepare("SELECT person_id, alias_normalized FROM person_aliases")
      .all() as Array<{ person_id: string; alias_normalized: string }>;
    for (const row of aliasRows) {
      const list = aliasesByPerson.get(row.person_id) ?? [];
      list.push(row.alias_normalized);
      aliasesByPerson.set(row.person_id, list);
    }
  }

  const normQuery = params.q?.trim() ? normalizeSearchText(params.q) : "";
  const targetPeriod = params.period?.trim().toLowerCase();

  const summaries: ComposerSummary[] = rows
    .filter((row) => {
      if (targetPeriod && (row.period ?? "").toLowerCase() !== targetPeriod) return false;
      if (normQuery) {
        const aliases = aliasesByPerson.get(row.id) ?? [];
        const matched =
          normalizeSearchText(row.name).includes(normQuery) ||
          normalizeSearchText(row.sort_name).includes(normQuery) ||
          aliases.some((alias) => alias.includes(normQuery));
        if (!matched) return false;
      }
      return true;
    })
    .map((row) => {
      const stats = workStats.get(row.id);
      return {
        id: row.id,
        name: row.name,
        sortName: row.sort_name,
        period: row.period ?? undefined,
        birthYear: row.birth_year ?? undefined,
        deathYear: row.death_year ?? undefined,
        workCount: stats?.workCount ?? 0,
        recordingCount: stats?.recordingCount ?? 0,
        albumCount: row.album_count,
        trackCount: row.track_count,
        cover: row.cover ?? undefined,
      };
    });

  const dir = params.order === "desc" ? -1 : 1;
  const sort = params.sort ?? "works";
  summaries.sort((a, b) => {
    if (sort === "name") return dir * a.sortName.localeCompare(b.sortName);
    if (sort === "birthYear") {
      return dir * ((a.birthYear ?? 9999) - (b.birthYear ?? 9999));
    }
    if (sort === "tracks") return -dir * (a.trackCount - b.trackCount) || a.sortName.localeCompare(b.sortName);
    return (
      -dir * (a.workCount - b.workCount) ||
      -(a.recordingCount - b.recordingCount) ||
      -(a.trackCount - b.trackCount) ||
      a.sortName.localeCompare(b.sortName)
    );
  });

  return summaries;
};

export const getPerformers = (
  params: {
    role?: ClassicalPersonRole;
    q?: string;
    sort?: string;
    order?: "asc" | "desc";
  } = {},
): PerformerSummary[] => {
  ensureClassicalIndexes();
  const database = getDb();
  const rows = database
    .prepare(
      `SELECT p.id, p.name, p.sort_name, tc.role, tc.track_id, t.work_id, t.cover,
              CASE WHEN t.album IS NOT NULL THEN json_extract(t.album, '$.id') END AS album_id
       FROM people p
       JOIN track_credits tc ON tc.person_id = p.id
       JOIN tracks t ON t.id = tc.track_id
       WHERE tc.role != 'composer'`,
    )
    .all() as Array<{
    id: string;
    name: string;
    sort_name: string;
    role: ClassicalPersonRole;
    track_id: string;
    work_id: string | null;
    cover: string | null;
    album_id: string | null;
  }>;

  const grouped = new Map<
    string,
    {
      id: string;
      name: string;
      sortName: string;
      roleCounts: Map<ClassicalPersonRole, number>;
      tracks: Set<string>;
      works: Set<string>;
      albums: Set<string>;
      cover?: string;
    }
  >();

  for (const row of rows) {
    if (params.role && row.role !== params.role) continue;
    const entry = grouped.get(row.id) ?? {
      id: row.id,
      name: row.name,
      sortName: row.sort_name,
      roleCounts: new Map<ClassicalPersonRole, number>(),
      tracks: new Set<string>(),
      works: new Set<string>(),
      albums: new Set<string>(),
      cover: undefined,
    };
    entry.roleCounts.set(row.role, (entry.roleCounts.get(row.role) ?? 0) + 1);
    entry.tracks.add(row.track_id);
    if (row.work_id) entry.works.add(row.work_id);
    if (row.album_id) entry.albums.add(row.album_id);
    if (!entry.cover && row.cover) entry.cover = row.cover;
    grouped.set(row.id, entry);
  }

  const normQuery = params.q?.trim() ? normalizeSearchText(params.q) : "";
  const summaries: PerformerSummary[] = [...grouped.values()]
    .filter((item) => {
      if (!normQuery) return true;
      return (
        normalizeSearchText(item.name).includes(normQuery) ||
        normalizeSearchText(item.sortName).includes(normQuery)
      );
    })
    .map((item) => {
      const roles = [...item.roleCounts.keys()].sort(
        (a, b) => ROLE_PRIORITY[a] - ROLE_PRIORITY[b],
      );
      const primaryRole =
        params.role ??
        [...item.roleCounts.entries()].sort(
          (a, b) => b[1] - a[1] || ROLE_PRIORITY[a[0]] - ROLE_PRIORITY[b[0]],
        )[0]?.[0] ??
        "performer";
      return {
        id: item.id,
        name: item.name,
        sortName: item.sortName,
        roles,
        primaryRole,
        workCount: item.works.size,
        albumCount: item.albums.size,
        trackCount: item.tracks.size,
        cover: item.cover,
      };
    });

  const dir = params.order === "desc" ? -1 : 1;
  const sort = params.sort ?? "tracks";
  summaries.sort((a, b) => {
    if (sort === "name") return dir * a.sortName.localeCompare(b.sortName);
    if (sort === "works") return -dir * (a.workCount - b.workCount) || a.sortName.localeCompare(b.sortName);
    return (
      -dir * (a.trackCount - b.trackCount) ||
      -(a.albumCount - b.albumCount) ||
      a.sortName.localeCompare(b.sortName)
    );
  });

  return summaries;
};

const loadWorkSummaries = (filterTrackIds?: Set<string>): WorkSummary[] => {
  ensureClassicalIndexes();
  const database = getDb();
  const workRows = database
    .prepare(
      `SELECT w.id, w.composer_id, p.name AS composer_name, w.title, w.catalog_type,
              w.catalog_number, w.catalog_sort_key, w.form_genre, w.period
       FROM works w
       LEFT JOIN people p ON p.id = w.composer_id`,
    )
    .all() as Array<{
    id: string;
    composer_id: string | null;
    composer_name: string | null;
    title: string;
    catalog_type: string | null;
    catalog_number: string | null;
    catalog_sort_key: string | null;
    form_genre: string | null;
    period: string | null;
  }>;

  const recRows = database.prepare("SELECT * FROM work_recordings").all() as Array<{
    id: string;
    work_id: string;
    album_id: string;
    cover: string | null;
    track_count: number;
    formats_json: string;
    conductors_json: string;
    ensembles_json: string;
    track_ids_json: string;
  }>;

  const recsByWork = new Map<string, typeof recRows>();
  for (const rec of recRows) {
    if (filterTrackIds) {
      const trackIds = parseJsonSafe<string[]>(rec.track_ids_json) ?? [];
      if (!trackIds.some((id) => filterTrackIds.has(id))) continue;
    }
    const list = recsByWork.get(rec.work_id) ?? [];
    list.push(rec);
    recsByWork.set(rec.work_id, list);
  }

  const summaries: WorkSummary[] = [];
  for (const row of workRows) {
    const recs = recsByWork.get(row.id) ?? [];
    if (filterTrackIds && recs.length === 0) continue;
    const albums = new Set<string>();
    const conductors = new Set<string>();
    const ensembles = new Set<string>();
    const formats = new Set<string>();
    let trackCount = 0;
    let cover: string | undefined;

    for (const rec of recs) {
      albums.add(rec.album_id);
      trackCount += rec.track_count;
      if (!cover && rec.cover) cover = rec.cover;
      for (const c of parseJsonSafe<string[]>(rec.conductors_json) ?? []) conductors.add(c);
      for (const e of parseJsonSafe<string[]>(rec.ensembles_json) ?? []) ensembles.add(e);
      for (const f of parseJsonSafe<string[]>(rec.formats_json) ?? []) formats.add(f);
    }

    const displayCatalog =
      row.catalog_type && row.catalog_number
        ? `${row.catalog_type} ${row.catalog_number}`
        : (row.catalog_number ?? undefined);

    summaries.push({
      id: row.id,
      composerId: row.composer_id ?? undefined,
      composerName: row.composer_name ?? undefined,
      title: row.title,
      catalogType: row.catalog_type ?? undefined,
      catalogNumber: displayCatalog,
      catalogSortKey: row.catalog_sort_key ?? undefined,
      formGenre: row.form_genre ?? undefined,
      period: row.period ?? undefined,
      recordingCount: recs.length,
      albumCount: albums.size,
      trackCount,
      cover,
      conductors: [...conductors],
      ensembles: [...ensembles],
      formats: [...formats],
    });
  }

  return summaries;
};

const hasActiveFilters = (params: LibraryFilterParams = {}): boolean =>
  Boolean(
    params.composerId ||
      params.performerId ||
      params.performerRole ||
      params.period ||
      params.label ||
      params.format ||
      params.container ||
      params.decade ||
      params.q?.trim(),
  );

export const getWorks = (params: LibraryFilterParams = {}): WorkSummary[] => {
  const filterSet = hasActiveFilters(params)
    ? new Set(filterVisibleTracks(params).tracks.map((t) => t.id))
    : undefined;
  const summaries = loadWorkSummaries(filterSet);

  const dir = params.order === "desc" ? -1 : 1;
  const sort = params.sort ?? "recordings";
  summaries.sort((a, b) => {
    if (sort === "catalog") {
      const aKey = a.catalogSortKey ?? `zzz:${a.title.toLowerCase()}`;
      const bKey = b.catalogSortKey ?? `zzz:${b.title.toLowerCase()}`;
      return dir * aKey.localeCompare(bKey);
    }
    if (sort === "title") return dir * a.title.localeCompare(b.title);
    return (
      -dir * (a.recordingCount - b.recordingCount) ||
      (a.catalogSortKey ?? "zzz").localeCompare(b.catalogSortKey ?? "zzz") ||
      a.title.localeCompare(b.title)
    );
  });

  return summaries;
};

export const getWorkDetail = (id: string): WorkDetail | null => {
  ensureClassicalIndexes();
  const summaries = loadWorkSummaries();
  const work = summaries.find((item) => item.id === id);
  if (!work) return null;

  const recRows = getDb()
    .prepare(
      `SELECT * FROM work_recordings
       WHERE work_id = ?
       ORDER BY year IS NULL, year DESC, album_name COLLATE NOCASE, disc`,
    )
    .all(id) as Array<{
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

  const allTrackIds = recRows.flatMap((row) => parseJsonSafe<string[]>(row.track_ids_json) ?? []);
  const trackById = new Map(getTracksByIds(allTrackIds).map((t) => [t.id, t]));

  const recordings: WorkRecordingItem[] = recRows.map((row) => {
    const trackIds = parseJsonSafe<string[]>(row.track_ids_json) ?? [];
    const tracks = trackIds
      .map((trackId) => trackById.get(trackId))
      .filter((t): t is Track => t !== undefined);
    return {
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
    };
  });

  return { work, recordings };
};

export const getComposerDetail = (id: string): ComposerDetail | null => {
  const composer = getComposers().find((item) => item.id === id);
  if (!composer) return null;

  const works = getWorks({ composerId: id, sort: "catalog" });
  const albums = getFilteredAlbums({ composerId: id });

  const database = getDb();
  const topRows = database
    .prepare(
      `SELECT tc2.person_id, COUNT(DISTINCT tc2.track_id) AS shared_tracks
       FROM track_credits tc1
       JOIN track_credits tc2 ON tc2.track_id = tc1.track_id AND tc2.role != 'composer'
       WHERE tc1.person_id = ? AND tc1.role = 'composer'
       GROUP BY tc2.person_id
       ORDER BY shared_tracks DESC
       LIMIT 12`,
    )
    .all(id) as Array<{ person_id: string; shared_tracks: number }>;

  const performerById = new Map(getPerformers().map((p) => [p.id, p]));
  const topPerformers = topRows
    .map((row) => performerById.get(row.person_id))
    .filter((p): p is PerformerSummary => p !== undefined);

  return {
    composer,
    works,
    albums,
    topPerformers,
  };
};

export const getPerformerDetail = (id: string): PerformerDetail | null => {
  const performer = getPerformers().find((item) => item.id === id);
  if (!performer) return null;

  const works = getWorks({ performerId: id });
  const albums = getFilteredAlbums({ performerId: id });

  return {
    performer,
    works,
    albums,
  };
};

export const getFilteredTracks = (params: LibraryFilterParams = {}): Track[] => {
  if (!hasActiveFilters(params)) {
    const all = getAllTracks();
    const cueContainers = new Set<string>();
    for (const track of all) {
      if (track.cueAudioPath) cueContainers.add(track.cueAudioPath);
    }
    return all.filter((track) => !track.path || !cueContainers.has(track.path));
  }
  return filterVisibleTracks(params).tracks;
};

export const getFilteredAlbums = (params: LibraryFilterParams = {}): AlbumSummary[] => {
  const albums = getAlbumList();
  if (!hasActiveFilters(params)) return albums;

  const { tracks } = filterVisibleTracks(params);
  const matchedAlbumIds = new Set(
    tracks.map((track) => track.album?.id).filter((id): id is string => Boolean(id)),
  );
  return albums.filter((album) => matchedAlbumIds.has(album.id));
};

const FORMAT_LABELS: Record<AudioFormatBucket, string> = {
  dsd: "DSD",
  hires: "Hi-Res PCM",
  cd: "CD Lossless",
  lossy: "Lossy",
};

const CONTAINER_LABELS: Record<ContainerFilter, string> = {
  single: "Single Disc",
  multidisc: "Multi-Disc",
  boxset: "Box Set",
  sacd: "SACD ISO",
  cue: "CUE Sheet",
};

const toSortedFacetOptions = (
  counts: Map<string, { label: string; count: number; role?: ClassicalPersonRole }>,
  limit = 40,
): LibraryFacetOption[] =>
  [...counts.entries()]
    .filter(([, entry]) => entry.count > 0)
    .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
    .slice(0, limit)
    .map(([value, entry]) => ({
      value,
      label: entry.label,
      count: entry.count,
      ...(entry.role ? { role: entry.role } : {}),
    }));

export const getLibraryFacets = (params: LibraryFilterParams = {}): LibraryFacets => {
  ensureClassicalIndexes();

  // 每个维度排除自身筛选条件以支持直观的多选切换，同时受其他活跃条件约束
  const buildComposerFacets = (): LibraryFacetOption[] => {
    const { tracks, creditIndex } = filterVisibleTracks(params, { skipFacet: "composerId" });
    const counts = new Map<string, { label: string; count: number }>();
    for (const track of tracks) {
      const seen = new Set<string>();
      for (const c of creditIndex.creditsByTrack.get(track.id) ?? []) {
        if (c.role !== "composer" || seen.has(c.personId)) continue;
        seen.add(c.personId);
        const person = creditIndex.peopleById.get(c.personId);
        if (!person) continue;
        const cur = counts.get(person.id) ?? { label: person.name, count: 0 };
        cur.count++;
        counts.set(person.id, cur);
      }
    }
    return toSortedFacetOptions(counts);
  };

  const buildPerformerFacets = (): LibraryFacetOption[] => {
    const { tracks, creditIndex } = filterVisibleTracks(params, { skipFacet: "performerId" });
    const counts = new Map<string, { label: string; count: number; role?: ClassicalPersonRole }>();
    for (const track of tracks) {
      const seen = new Set<string>();
      for (const c of creditIndex.creditsByTrack.get(track.id) ?? []) {
        if (c.role === "composer") continue;
        if (params.performerRole && c.role !== params.performerRole) continue;
        if (seen.has(c.personId)) continue;
        seen.add(c.personId);
        const person = creditIndex.peopleById.get(c.personId);
        if (!person) continue;
        const cur = counts.get(person.id) ?? { label: person.name, count: 0, role: c.role };
        cur.count++;
        if (cur.role && ROLE_PRIORITY[c.role] < ROLE_PRIORITY[cur.role]) cur.role = c.role;
        counts.set(person.id, cur);
      }
    }
    return toSortedFacetOptions(counts);
  };

  const buildPeriodFacets = (): LibraryFacetOption[] => {
    const { tracks, creditIndex } = filterVisibleTracks(params, { skipFacet: "period" });
    const counts = new Map<string, { label: string; count: number }>();
    for (const track of tracks) {
      const periods = new Set<string>();
      for (const c of creditIndex.creditsByTrack.get(track.id) ?? []) {
        if (c.role !== "composer") continue;
        const period = creditIndex.peopleById.get(c.personId)?.period;
        if (period) periods.add(period);
      }
      if (periods.size === 0) {
        const inferred = inferPeriodFromGenre(track.genre);
        if (inferred) periods.add(inferred);
      }
      for (const period of periods) {
        const cur = counts.get(period) ?? { label: period, count: 0 };
        cur.count++;
        counts.set(period, cur);
      }
    }
    return toSortedFacetOptions(counts, 16);
  };

  const buildLabelFacets = (): LibraryFacetOption[] => {
    const { tracks } = filterVisibleTracks(params, { skipFacet: "label" });
    const counts = new Map<string, { label: string; count: number }>();
    for (const track of tracks) {
      const label = track.label?.trim();
      if (!label) continue;
      const cur = counts.get(label) ?? { label, count: 0 };
      cur.count++;
      counts.set(label, cur);
    }
    return toSortedFacetOptions(counts);
  };

  const buildFormatFacets = (): LibraryFacetOption[] => {
    const { tracks } = filterVisibleTracks(params, { skipFacet: "format" });
    const counts = new Map<string, { label: string; count: number }>();
    for (const track of tracks) {
      const bucket = classifyAudioFormatBucket(track);
      const cur = counts.get(bucket) ?? { label: FORMAT_LABELS[bucket], count: 0 };
      cur.count++;
      counts.set(bucket, cur);
    }
    const order: AudioFormatBucket[] = ["dsd", "hires", "cd", "lossy"];
    return order
      .map((key): LibraryFacetOption | null => {
        const entry = counts.get(key);
        return entry ? { value: key, label: entry.label, count: entry.count } : null;
      })
      .filter((item): item is LibraryFacetOption => item !== null);
  };

  const buildContainerFacets = (): LibraryFacetOption[] => {
    const { tracks, albumDiscCounts } = filterVisibleTracks(params, { skipFacet: "container" });
    const keys: ContainerFilter[] = ["boxset", "multidisc", "single", "sacd", "cue"];
    const result: LibraryFacetOption[] = [];
    for (const key of keys) {
      const count = tracks.filter((t) => trackMatchesContainer(t, key, albumDiscCounts)).length;
      if (count > 0) result.push({ value: key, label: CONTAINER_LABELS[key], count });
    }
    return result;
  };

  const buildDecadeFacets = (): LibraryFacetOption[] => {
    const { tracks } = filterVisibleTracks(params, { skipFacet: "decade" });
    const counts = new Map<string, { label: string; count: number }>();
    for (const track of tracks) {
      const decade = yearToDecade(extractYear(track.recordingDate) ?? track.album?.year);
      if (!decade) continue;
      const cur = counts.get(decade) ?? { label: decade, count: 0 };
      cur.count++;
      counts.set(decade, cur);
    }
    return [...counts.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([value, entry]) => ({ value, label: entry.label, count: entry.count }));
  };

  return {
    composers: buildComposerFacets(),
    performers: buildPerformerFacets(),
    periods: buildPeriodFacets(),
    labels: buildLabelFacets(),
    formats: buildFormatFacets(),
    containers: buildContainerFacets(),
    decades: buildDecadeFacets(),
  };
};
