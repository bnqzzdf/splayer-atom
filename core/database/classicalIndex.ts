import { createHash } from "node:crypto";
import path from "node:path";
import type { Album, Artist, Track } from "@shared/types/player";
import type {
  AlbumMaterialItem,
  AlbumSummary,
  AudioFormatBucket,
  BoxSetDetail,
  BoxSetDiscItem,
  BoxSetOverrideRequest,
  BoxSetSource,
  BoxSetSummary,
  BoxSetWorkEntry,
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
  cleanCanonicalWorkTitle,
  computeCanonicalPersonId,
  computePersonSortName,
  computeWorkId,
  extractCatalogToken,
  extractMovementOrderNumber,
  groupAlbumWorks,
  inferWorkFormGenre,
  lookupComposerInfo,
  lookupConductorInfo,
  normalizeCatalogToken,
  normalizeSearchText,
  normalizeWorkTitleForMerge,
  parseCatalogParts,
  parsePerformerRoleText,
  splitClassicalCreditList,
} from "@main/utils/classicalGrouping";
import {
  detectBoxSets,
  makeBoxSetDirKey,
  makeBoxSetId,
  type BoxSetCandidateAlbum,
  type BoxSetOverrideRecord,
} from "@main/utils/boxSets";
import {
  createLocalAlbumId,
  inferDiscNumberFromPath,
  localAlbumRoot,
} from "@main/utils/localAlbum";
import { sacdIsoPathFromVirtual } from "@main/utils/localPhysicalSource";
import { publishLibraryRevision } from "@main/services/libraryRevision";
import { store } from "@main/store";
import { getDb, isDbOpen } from "./index";
import {
  getCachedProjection,
  invalidateLibraryProjectionCache,
  isClassicalIndexesVerified,
  markClassicalIndexesVerified,
  setCachedProjection,
} from "./projectionCache";
import {
  getAlbumList,
  getAlbumMaterials,
  getAllTracks,
  getTracksByIds,
  type TrackClassicalExtra,
} from "./queries";
import { applyOverrideToTrack } from "./metadataOverrides";
import { getAllEffectiveTrackPatches } from "./sidecarMetadata";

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
  titleScore: number;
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
    const composerDict = lookupComposerInfo(trimmed);
    const conductorDict = composerDict ? undefined : lookupConductorInfo(trimmed);
    const displayName = composerDict?.name ?? conductorDict?.name ?? trimmed;
    const id = computeCanonicalPersonId(displayName);
    const normalizedName = normalizeSearchText(displayName);
    if (!normalizedName) return null;

    let person = people.get(id);
    if (!person) {
      person = {
        id,
        name: displayName,
        normalizedName,
        sortName:
          composerDict?.sortName ?? conductorDict?.sortName ?? computePersonSortName(displayName),
        period: composerDict?.period,
        birthYear: composerDict?.birthYear,
        deathYear: composerDict?.deathYear,
        aliases: new Set<string>([normalizedName]),
      };
      const dictAliases = composerDict?.aliases ?? conductorDict?.aliases ?? [];
      for (const alias of dictAliases) {
        const normAlias = normalizeSearchText(alias);
        if (normAlias) person.aliases.add(normAlias);
      }
      people.set(id, person);
    } else if (
      !composerDict &&
      !conductorDict &&
      hasDiacritics(trimmed) &&
      !hasDiacritics(person.name)
    ) {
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

  const effectivePatches = getAllEffectiveTrackPatches();
  const parsedTracks = rows.map((row) => {
    const override = effectivePatches.get(row.id);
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

  const expandCredits = (values: string[], isComposer = false): string[] => {
    const result: string[] = [];
    for (const raw of values) {
      for (const piece of splitClassicalCreditList(raw, isComposer)) {
        if (piece) result.push(piece);
      }
    }
    return [...new Set(result)];
  };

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

    const rawComposerNames =
      item.override?.composer !== undefined
        ? splitDisplayNames(item.override.composer)
        : item.extra?.composers && item.extra.composers.length > 0
          ? item.extra.composers
          : splitDisplayNames(item.row.composer);
    for (const name of expandCredits(rawComposerNames, true)) {
      const person = addCredit(item.track.id, name, "composer", "", position++);
      if (person) assignedPeopleOnTrack.add(person.id);
    }

    const rawConductorNames =
      item.override?.conductor !== undefined
        ? splitDisplayNames(item.override.conductor)
        : item.extra?.conductors && item.extra.conductors.length > 0
          ? item.extra.conductors
          : splitDisplayNames(item.row.conductor);
    for (const name of expandCredits(rawConductorNames, false)) {
      const person = addCredit(item.track.id, name, "conductor", "", position++);
      if (person) assignedPeopleOnTrack.add(person.id);
    }

    const rawEnsembleNames =
      item.override?.ensemble !== undefined
        ? splitDisplayNames(item.override.ensemble)
        : item.extra?.ensembles && item.extra.ensembles.length > 0
          ? item.extra.ensembles
          : splitDisplayNames(item.row.ensemble);
    for (const name of expandCredits(rawEnsembleNames, false)) {
      const role = classifyEnsembleHeuristic(name) ?? "ensemble";
      const person = addCredit(item.track.id, name, role, "", position++);
      if (person) assignedPeopleOnTrack.add(person.id);
    }

    for (const rawPerf of item.performers) {
      for (const piece of splitClassicalCreditList(rawPerf, false)) {
        const parsed = parsePerformerRoleText(piece);
        if (!parsed.name) continue;
        const role: ClassicalPersonRole =
          parsed.explicitRole ??
          (lookupConductorInfo(parsed.name) ? "conductor" : undefined) ??
          classifyEnsembleHeuristic(parsed.name) ??
          "performer";
        const person = addCredit(
          item.track.id,
          parsed.name,
          role,
          parsed.instrument ?? "",
          position++,
        );
        if (person) assignedPeopleOnTrack.add(person.id);
      }
    }

    for (const artist of item.track.artists) {
      for (const piece of splitClassicalCreditList(artist.name, false)) {
        const parsed = parsePerformerRoleText(piece);
        const name = parsed.name.trim();
        if (!name) continue;
        const canonicalName =
          lookupComposerInfo(name)?.name ?? lookupConductorInfo(name)?.name ?? name;
        const candidateId = computeCanonicalPersonId(canonicalName);
        if (assignedPeopleOnTrack.has(candidateId)) continue;
        const role: ClassicalPersonRole =
          parsed.explicitRole ??
          (lookupConductorInfo(name) ? "conductor" : undefined) ??
          classifyEnsembleHeuristic(name) ??
          "performer";
        const person = addCredit(item.track.id, name, role, parsed.instrument ?? "", position++);
        if (person) assignedPeopleOnTrack.add(person.id);
      }
    }

    const albumArtist = item.track.album?.artist?.trim();
    if (albumArtist) {
      for (const piece of splitClassicalCreditList(albumArtist, false)) {
        const canonicalName =
          lookupComposerInfo(piece)?.name ?? lookupConductorInfo(piece)?.name ?? piece;
        const candidateId = computeCanonicalPersonId(canonicalName);
        if (!assignedPeopleOnTrack.has(candidateId)) {
          addCredit(item.track.id, piece, "album_artist", "", position++);
        }
      }
    }
  }

  const albumWorkCounts = new Map<string, number>();

  const computeWorkTitleScore = (
    source: "tag" | "heuristic",
    cleanedTitle: string,
    trackCount: number,
  ): number => {
    if (source === "tag") return 4;
    const hasColon = cleanedTitle.includes(": ") || cleanedTitle.includes("：");
    if (trackCount >= 2) return hasColon ? 2 : 3;
    return hasColon ? 0 : 1;
  };

  const extractMovementKey = (
    track: Track,
    groupTitle: string,
    composerName?: string,
  ): string => {
    const hasExplicitMovement = Boolean(track.movementTitle?.trim());
    let text = track.movementTitle?.trim() || track.title.trim();
    const colon = [": ", "：", ":"]
      .map((delim) => ({ delim, idx: text.indexOf(delim) }))
      .filter((item) => item.idx > 0 && item.idx < 48)
      .sort((a, b) => a.idx - b.idx)[0];
    if (colon) {
      const prefix = text.slice(0, colon.idx).trim();
      const rest = text.slice(colon.idx + colon.delim.length).trim();
      const isComposer =
        Boolean(lookupComposerInfo(prefix)) ||
        (Boolean(composerName) && normalizeSearchText(prefix) === normalizeSearchText(composerName!));
      if (isComposer && rest.length >= 2) text = rest;
    }
    text = text
      .replace(
        /\s*\((?:[^)]*(?:live|remaster|version|mono|stereo|\b(?:19|20)\d{2}\b)[^)]*)\)\s*$/i,
        "",
      )
      .trim();
    if (hasExplicitMovement) {
      const actMatch =
        /\b(?:Act|Akt|Atto|Acte)\s+(?:[IVX]+|\d+)\b/i.exec(track.title) ??
        /\b(?:Act|Akt|Atto|Acte)\s+(?:[IVX]+|\d+)\b/i.exec(groupTitle);
      if (actMatch && !normalizeSearchText(text).includes(normalizeSearchText(actMatch[0]))) {
        text = `${actMatch[0]} ${text}`;
      }
    }
    return normalizeSearchText(text) || track.id;
  };

  for (const [albumId, bucket] of byAlbum) {
    bucket.items.sort((a, b) => compareAlbumTracks(a.track, b.track));
    const orderedTracks = bucket.items.map((item) => item.track);
    const isBoxSet = bucket.discs.size >= 4;
    const { works: albumWorks } = groupAlbumWorks(orderedTracks);
    albumWorkCounts.set(albumId, albumWorks.length);

    interface RecordingDraft {
      workId: string;
      disc: number;
      discSubtitle?: string;
      year?: number;
      recordingDate?: string;
      label?: string;
      catalogNumber?: string;
      cover?: string;
      formats: Set<string>;
      conductors: Set<string>;
      ensembles: Set<string>;
      soloists: Set<string>;
      performers: Set<string>;
      movementKeys: Set<string>;
      trackItems: Array<(typeof parsedTracks)[number]>;
    }
    const draftsByWork = new Map<string, RecordingDraft[]>();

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

      const cleanedTitle = cleanCanonicalWorkTitle(group.title, composerPerson?.name, group.source);
      const titleScore = computeWorkTitleScore(group.source, cleanedTitle, groupItems.length);
      const formGenre = inferWorkFormGenre(cleanedTitle) ?? inferWorkFormGenre(group.title);
      const period =
        composerPerson?.period ??
        groupItems.map((gi) => inferPeriodFromGenre(gi.track.genre)).find(Boolean);

      const existingWork = works.get(canonicalWorkId);
      if (!existingWork) {
        works.set(canonicalWorkId, {
          id: canonicalWorkId,
          composerId: composerPerson?.id,
          title: cleanedTitle,
          normalizedTitle: normalizeWorkTitleForMerge(cleanedTitle, composerPerson?.name),
          catalogType: catalogParts?.catalogType,
          catalogNumber: catalogParts?.catalogNumber,
          catalogSortKey: catalogParts?.catalogSortKey,
          formGenre,
          period,
          source: group.source,
          titleScore,
        });
      } else {
        if (existingWork.source === "heuristic" && group.source === "tag") {
          existingWork.source = "tag";
        }
        const shouldReplaceTitle =
          titleScore > existingWork.titleScore ||
          (titleScore === existingWork.titleScore &&
            cleanedTitle.length >= 4 &&
            cleanedTitle.length < existingWork.title.length);
        if (shouldReplaceTitle) {
          existingWork.title = cleanedTitle;
          existingWork.normalizedTitle = normalizeWorkTitleForMerge(
            cleanedTitle,
            composerPerson?.name,
          );
          existingWork.titleScore = titleScore;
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
      const performers = new Set<string>();
      const formats = new Set<string>();
      const movementKeys = new Set<string>();
      let discSubtitle: string | undefined;
      let year: number | undefined;
      let recordingDate: string | undefined;
      let label: string | undefined;
      let catalogNumber: string | undefined;
      let cover: string | undefined;

      for (const gi of groupItems) {
        movementKeys.add(extractMovementKey(gi.track, group.title, composerPerson?.name));
        const trackCredits = trackCreditsByTrack.get(gi.track.id) ?? [];
        for (const credit of trackCredits) {
          const person = people.get(credit.personId);
          if (!person) continue;
          if (credit.role === "conductor") conductors.add(person.name);
          else if (credit.role === "orchestra" || credit.role === "ensemble") {
            ensembles.add(person.name);
          } else if (credit.role === "soloist") {
            soloists.add(credit.instrument ? `${person.name} (${credit.instrument})` : person.name);
          } else if (credit.role === "performer" && person.id !== composerPerson?.id) {
            performers.add(person.name);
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

      const workDrafts = draftsByWork.get(canonicalWorkId) ?? [];
      const mergeTarget = workDrafts.find((existing) => {
        const conductorCompatible =
          existing.conductors.size === 0 ||
          conductors.size === 0 ||
          [...conductors].some((c) => existing.conductors.has(c));
        if (!conductorCompatible) return false;
        const hasOverlap = [...movementKeys].some((key) => existing.movementKeys.has(key));
        return !hasOverlap;
      });

      if (mergeTarget) {
        const seenTrackIds = new Set(mergeTarget.trackItems.map((it) => it.track.id));
        for (const gi of groupItems) {
          if (!seenTrackIds.has(gi.track.id)) {
            mergeTarget.trackItems.push(gi);
            seenTrackIds.add(gi.track.id);
          }
        }
        mergeTarget.trackItems.sort((a, b) => compareAlbumTracks(a.track, b.track));
        mergeTarget.disc = Math.min(mergeTarget.disc, group.disc);
        if (!mergeTarget.discSubtitle && discSubtitle) mergeTarget.discSubtitle = discSubtitle;
        if (mergeTarget.year == null && year != null) mergeTarget.year = year;
        if (!mergeTarget.recordingDate && recordingDate) mergeTarget.recordingDate = recordingDate;
        if (!mergeTarget.label && label) mergeTarget.label = label;
        if (!mergeTarget.catalogNumber && catalogNumber) mergeTarget.catalogNumber = catalogNumber;
        if (!mergeTarget.cover && cover) mergeTarget.cover = cover;
        for (const c of conductors) mergeTarget.conductors.add(c);
        for (const e of ensembles) mergeTarget.ensembles.add(e);
        for (const s of soloists) mergeTarget.soloists.add(s);
        for (const p of performers) mergeTarget.performers.add(p);
        for (const f of formats) mergeTarget.formats.add(f);
        for (const k of movementKeys) mergeTarget.movementKeys.add(k);
      } else {
        workDrafts.push({
          workId: canonicalWorkId,
          disc: group.disc,
          discSubtitle,
          year,
          recordingDate,
          label,
          catalogNumber,
          cover,
          formats,
          conductors,
          ensembles,
          soloists,
          performers,
          movementKeys,
          trackItems: [...groupItems],
        });
        draftsByWork.set(canonicalWorkId, workDrafts);
      }
    }

    for (const workDrafts of draftsByWork.values()) {
      for (const draft of workDrafts) {
        if (draft.trackItems.length >= 2) {
          const singleDisc =
            new Set(draft.trackItems.map((it) => it.track.disc ?? 1)).size === 1;
          if (singleDisc) {
            const nums = draft.trackItems.map((it) => extractMovementOrderNumber(it.track));
            if (
              nums.every((n): n is number => n !== undefined) &&
              new Set(nums).size === nums.length
            ) {
              draft.trackItems.sort(
                (a, b) =>
                  extractMovementOrderNumber(a.track)! - extractMovementOrderNumber(b.track)! ||
                  compareAlbumTracks(a.track, b.track),
              );
            }
          }
        }

        const resolvedSoloists = [...draft.soloists];
        const occupiedNames = new Set<string>([
          ...[...draft.conductors].map((n) => normalizeSearchText(n)),
          ...[...draft.ensembles].map((n) => normalizeSearchText(n)),
          ...resolvedSoloists.map((s) =>
            normalizeSearchText(s.replace(/\s*\([^()]+\)\s*$/, "")),
          ),
        ]);
        const remainingSlots = Math.max(0, 6 - resolvedSoloists.length);
        if (remainingSlots > 0) {
          for (const perfName of draft.performers) {
            if (resolvedSoloists.length >= 6) break;
            const normPerf = normalizeSearchText(perfName);
            if (!normPerf || occupiedNames.has(normPerf)) continue;
            occupiedNames.add(normPerf);
            resolvedSoloists.push(perfName);
          }
        }

        const trackIds = draft.trackItems.map((it) => it.track.id);
        const durationMs = draft.trackItems.reduce((sum, it) => sum + it.track.duration, 0);
        const formatList = [...draft.formats];
        const recId = `rec_${createHash("sha256")
          .update(`${draft.workId}\0${albumId}\0${draft.disc}\0${trackIds[0]}`)
          .digest("hex")
          .slice(0, 16)}`;
        recordings.push({
          id: recId,
          workId: draft.workId,
          albumId,
          albumName: bucket.albumName,
          disc: draft.disc,
          discSubtitle: draft.discSubtitle,
          year: draft.year,
          recordingDate: draft.recordingDate,
          label: draft.label,
          catalogNumber: draft.catalogNumber,
          cover: draft.cover,
          trackCount: trackIds.length,
          durationMs,
          formatSummary: formatList[0],
          formats: formatList,
          isBoxSet,
          conductors: [...draft.conductors],
          ensembles: [...draft.ensembles],
          soloists: resolvedSoloists,
          trackIds,
        });
      }
    }
  }

  const bookletAlbums = new Set(
    (
      database
        .prepare("SELECT DISTINCT album_id FROM album_materials WHERE kind = 'booklet_pdf'")
        .all() as { album_id: string }[]
    ).map((row) => row.album_id),
  );

  const boxSetCandidates: BoxSetCandidateAlbum[] = [];
  for (const [albumId, bucket] of byAlbum) {
    if (albumId.startsWith("unassigned:") || !bucket.albumName) continue;
    const first = bucket.items[0]!;
    const rawSource = first.row.cue_path ?? first.row.cue_audio_path ?? first.row.path;
    const physicalSource = sacdIsoPathFromVirtual(rawSource) ?? rawSource;
    const albumDir = physicalSource ? localAlbumRoot(physicalSource) : "";
    const physicalDirs = new Set<string>();
    const formats = new Set<string>();
    const composers = new Map<string, string>();
    let minDiscNumber: number | undefined;
    let cover: string | undefined;
    let label: string | undefined;
    let catalogNumber: string | undefined;
    let year: number | undefined;
    let durationMs = 0;

    for (const item of bucket.items) {
      const itemSource = item.row.cue_path ?? item.row.cue_audio_path ?? item.row.path;
      const itemPhysical = sacdIsoPathFromVirtual(itemSource) ?? itemSource;
      if (itemPhysical) physicalDirs.add(path.dirname(itemPhysical));
      if (
        typeof item.track.disc === "number" &&
        Number.isInteger(item.track.disc) &&
        item.track.disc > 0 &&
        (minDiscNumber === undefined || item.track.disc < minDiscNumber)
      ) {
        minDiscNumber = item.track.disc;
      }
      durationMs += item.track.duration;
      if (!cover && item.track.cover) cover = item.track.cover;
      if (!label && item.track.label) label = item.track.label;
      if (!catalogNumber && item.track.catalogNumber) catalogNumber = item.track.catalogNumber;
      const candYear = extractYear(item.track.recordingDate) ?? item.track.album?.year;
      if (year == null && candYear != null) year = candYear;
      const badge = formatQualityBadge(item.track);
      if (badge) formats.add(badge);
      for (const credit of trackCreditsByTrack.get(item.track.id) ?? []) {
        if (credit.role !== "composer") continue;
        const p = people.get(credit.personId);
        if (p) composers.set(p.id, p.name);
      }
    }

    const sortedPhysicalDirs = [...physicalDirs].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );
    const discDir = sortedPhysicalDirs[0] ?? albumDir;

    boxSetCandidates.push({
      albumId,
      title: bucket.albumName,
      albumDir,
      discDir,
      discNumber: minDiscNumber,
      cover,
      label,
      catalogNumber,
      year,
      trackCount: bucket.items.length,
      durationMs,
      composerSummary:
        composers.size > 0 ? [...composers.values()].slice(0, 3).join(" / ") : undefined,
      workCount: albumWorkCounts.get(albumId) ?? 0,
      formats: [...formats],
      hasBooklet: bookletAlbums.has(albumId),
    });
  }

  let scanRoots: string[] = [];
  try {
    const dirs = store.get("library.scanDirs");
    if (Array.isArray(dirs)) scanRoots = dirs.filter((d): d is string => typeof d === "string");
  } catch {
    scanRoots = [];
  }

  const boxOverrideRows = database
    .prepare(
      "SELECT target_key, action, title, album_ids_json, updated_at FROM box_set_overrides",
    )
    .all() as Array<{
    target_key: string;
    action: "include" | "exclude" | "rename";
    title: string | null;
    album_ids_json: string | null;
    updated_at: number;
  }>;
  const boxOverrides: BoxSetOverrideRecord[] = boxOverrideRows.map((r) => ({
    targetKey: r.target_key,
    action: r.action,
    title: r.title ?? undefined,
    albumIds: parseJsonSafe<string[]>(r.album_ids_json),
    updatedAt: r.updated_at,
  }));

  const detectedBoxSets = detectBoxSets(boxSetCandidates, scanRoots, boxOverrides);
  const boxSetAlbumIds = new Set<string>();
  for (const box of detectedBoxSets) {
    if (bookletAlbums.has(box.summary.id)) box.summary.hasBooklet = true;
    for (const disc of box.discs) boxSetAlbumIds.add(disc.albumId);
  }
  for (const rec of recordings) {
    if (boxSetAlbumIds.has(rec.albumId)) rec.isBoxSet = true;
  }

  database.transaction(() => {
    database.exec(`
      DELETE FROM people;
      DELETE FROM person_aliases;
      DELETE FROM track_credits;
      DELETE FROM works;
      DELETE FROM work_recordings;
      DELETE FROM box_sets;
      DELETE FROM box_set_discs;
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

    const insertBoxSet = database.prepare(`
      INSERT INTO box_sets
        (id, target_key, root_dir, title, sort_title, cover, label, catalog_number, year_range,
         disc_count, album_count, track_count, total_duration_ms, formats_json, composer_summary,
         source, has_booklet)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertBoxSetDisc = database.prepare(`
      INSERT INTO box_set_discs
        (box_set_id, album_id, title, disc_order, disc_label, dir_name, section_title, section_order,
         cover, year, track_count, duration_ms, composer_summary, work_count, formats_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const box of detectedBoxSets) {
      const s = box.summary;
      insertBoxSet.run(
        s.id,
        box.targetKey,
        s.rootDir,
        s.title,
        s.sortTitle,
        s.cover ?? null,
        s.label ?? null,
        s.catalogNumber ?? null,
        s.yearRange ?? null,
        s.discCount,
        s.albumCount,
        s.trackCount,
        s.totalDurationMs,
        JSON.stringify(s.formats),
        s.composerSummary ?? null,
        s.source,
        s.hasBooklet ? 1 : 0,
      );
      for (const disc of box.discs) {
        insertBoxSetDisc.run(
          s.id,
          disc.albumId,
          disc.title,
          disc.discOrder,
          disc.discLabel ?? null,
          disc.dirName ?? null,
          disc.sectionTitle ?? null,
          disc.sectionOrder ?? 0,
          disc.cover ?? null,
          disc.year ?? null,
          disc.trackCount,
          disc.durationMs,
          disc.composerSummary ?? null,
          disc.workCount,
          JSON.stringify(disc.formats),
        );
      }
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
  invalidateLibraryProjectionCache();
  markClassicalIndexesVerified();
};

export const ensureClassicalIndexes = (): void => {
  if (isClassicalIndexesVerified()) return;
  const database = getDb();
  const trackCount = (
    database
      .prepare(`SELECT COUNT(*) AS count FROM tracks WHERE ${excludeCueContainer()}`)
      .get() as { count: number }
  ).count;
  if (trackCount === 0) {
    markClassicalIndexesVerified();
    return;
  }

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
    return;
  }
  markClassicalIndexesVerified();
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

interface VisibleTrackDataset {
  visible: Track[];
  albumDiscCounts: Map<string, number>;
  creditIndex: ReturnType<typeof loadTrackCreditIndex>;
}

const loadVisibleTrackDataset = (): VisibleTrackDataset => {
  ensureClassicalIndexes();
  const allTracks = getAllTracks();
  const cueContainers = new Set<string>();
  for (const track of allTracks) {
    if (track.cueAudioPath) cueContainers.add(track.cueAudioPath);
  }
  const visible = allTracks.filter((track) => !track.path || !cueContainers.has(track.path));
  return {
    visible,
    albumDiscCounts: loadAlbumDiscCounts(visible),
    creditIndex: loadTrackCreditIndex(),
  };
};

const filterDatasetTracks = (
  dataset: VisibleTrackDataset,
  params: LibraryFilterParams = {},
  options: { skipFacet?: keyof LibraryFilterParams } = {},
): Track[] => {
  const { visible, albumDiscCounts, creditIndex } = dataset;
  const skip = options.skipFacet;
  const ftsIds =
    params.q?.trim() && skip !== "q" ? new Set(searchTrackIdsViaFts(params.q) ?? []) : null;
  const normQuery = params.q?.trim() && skip !== "q" ? normalizeSearchText(params.q) : "";

  return visible.filter((track) => {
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
};

const filterVisibleTracks = (
  params: LibraryFilterParams = {},
  options: { skipFacet?: keyof LibraryFilterParams } = {},
): {
  tracks: Track[];
  albumDiscCounts: Map<string, number>;
  creditIndex: ReturnType<typeof loadTrackCreditIndex>;
} => {
  const dataset = loadVisibleTrackDataset();
  return {
    tracks: filterDatasetTracks(dataset, params, options),
    albumDiscCounts: dataset.albumDiscCounts,
    creditIndex: dataset.creditIndex,
  };
};

const sortComposers = (
  items: ComposerSummary[],
  sort = "works",
  order: "asc" | "desc" = "asc",
): ComposerSummary[] => {
  const dir = order === "desc" ? -1 : 1;
  items.sort((a, b) => {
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
  return items;
};

export const getComposers = (
  params: Pick<LibraryFilterParams, "q" | "period" | "sort" | "order"> = {},
): ComposerSummary[] => {
  const hasQuery = Boolean(params.q?.trim());
  const sort = params.sort ?? "works";
  const order = params.order ?? "asc";
  const targetPeriod = params.period?.trim().toLowerCase();

  if (!hasQuery) {
    const cached = getCachedProjection<ComposerSummary[]>("composers:default", {
      persistent: true,
    });
    if (cached) {
      if (!targetPeriod && sort === "works" && order === "asc") return cached;
      const copy = targetPeriod
        ? cached.filter((item) => (item.period ?? "").toLowerCase() === targetPeriod)
        : [...cached];
      return sort === "works" && order === "asc" ? copy : sortComposers(copy, sort, order);
    }
  }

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

  const allSummaries: ComposerSummary[] = rows.map((row) => {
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

  const baseDefault = sortComposers([...allSummaries], "works", "asc");
  setCachedProjection("composers:default", baseDefault, { persistent: true });

  if (!hasQuery && !targetPeriod && sort === "works" && order === "asc") {
    return baseDefault;
  }

  const aliasesByPerson = new Map<string, string[]>();
  if (hasQuery) {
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
  const filtered = baseDefault.filter((item) => {
    if (targetPeriod && (item.period ?? "").toLowerCase() !== targetPeriod) return false;
    if (normQuery) {
      const aliases = aliasesByPerson.get(item.id) ?? [];
      const matched =
        normalizeSearchText(item.name).includes(normQuery) ||
        normalizeSearchText(item.sortName).includes(normQuery) ||
        aliases.some((alias) => alias.includes(normQuery));
      if (!matched) return false;
    }
    return true;
  });

  return sort === "works" && order === "asc" ? filtered : sortComposers(filtered, sort, order);
};

const sortPerformers = (
  items: PerformerSummary[],
  sort = "tracks",
  order: "asc" | "desc" = "asc",
): PerformerSummary[] => {
  const dir = order === "desc" ? -1 : 1;
  items.sort((a, b) => {
    if (sort === "name") return dir * a.sortName.localeCompare(b.sortName);
    if (sort === "works") return -dir * (a.workCount - b.workCount) || a.sortName.localeCompare(b.sortName);
    return (
      -dir * (a.trackCount - b.trackCount) ||
      -(a.albumCount - b.albumCount) ||
      a.sortName.localeCompare(b.sortName)
    );
  });
  return items;
};

export const getPerformers = (
  params: {
    role?: ClassicalPersonRole;
    q?: string;
    sort?: string;
    order?: "asc" | "desc";
  } = {},
): PerformerSummary[] => {
  const sort = params.sort ?? "tracks";
  const order = params.order ?? "asc";
  const normQuery = params.q?.trim() ? normalizeSearchText(params.q) : "";

  if (!params.role) {
    const cached = getCachedProjection<PerformerSummary[]>("performers:default", {
      persistent: true,
    });
    if (cached) {
      if (!normQuery && sort === "tracks" && order === "asc") return cached;
      const filtered = normQuery
        ? cached.filter(
            (item) =>
              normalizeSearchText(item.name).includes(normQuery) ||
              normalizeSearchText(item.sortName).includes(normQuery),
          )
        : [...cached];
      return sort === "tracks" && order === "asc"
        ? filtered
        : sortPerformers(filtered, sort, order);
    }
  }

  ensureClassicalIndexes();
  const database = getDb();
  const roleFilterSql = params.role ? "AND tc.role = ?" : "";
  const queryArgs = params.role ? [params.role] : [];

  const personRows = database
    .prepare(
      `SELECT p.id, p.name, p.sort_name,
              COUNT(DISTINCT tc.track_id) AS track_count,
              COUNT(DISTINCT t.work_id) AS work_count,
              COUNT(DISTINCT CASE WHEN t.album IS NOT NULL THEN json_extract(t.album, '$.id') END) AS album_count,
              MAX(t.cover) AS cover
       FROM people p
       JOIN track_credits tc ON tc.person_id = p.id
       JOIN tracks t ON t.id = tc.track_id
       WHERE tc.role != 'composer' ${roleFilterSql}
       GROUP BY p.id`,
    )
    .all(...queryArgs) as Array<{
    id: string;
    name: string;
    sort_name: string;
    track_count: number;
    work_count: number;
    album_count: number;
    cover: string | null;
  }>;

  const roleRows = database
    .prepare(
      `SELECT tc.person_id, tc.role, COUNT(*) AS cnt
       FROM track_credits tc
       JOIN tracks t ON t.id = tc.track_id
       WHERE tc.role != 'composer' ${roleFilterSql}
       GROUP BY tc.person_id, tc.role`,
    )
    .all(...queryArgs) as Array<{
    person_id: string;
    role: ClassicalPersonRole;
    cnt: number;
  }>;

  const rolesByPerson = new Map<string, Array<{ role: ClassicalPersonRole; count: number }>>();
  for (const row of roleRows) {
    const list = rolesByPerson.get(row.person_id) ?? [];
    list.push({ role: row.role, count: row.cnt });
    rolesByPerson.set(row.person_id, list);
  }

  const allSummaries: PerformerSummary[] = personRows.map((row) => {
    const roleEntries = rolesByPerson.get(row.id) ?? [];
    const roles = roleEntries
      .map((item) => item.role)
      .sort((a, b) => ROLE_PRIORITY[a] - ROLE_PRIORITY[b]);
    const primaryRole =
      params.role ??
      [...roleEntries].sort(
        (a, b) => b.count - a.count || ROLE_PRIORITY[a.role] - ROLE_PRIORITY[b.role],
      )[0]?.role ??
      "performer";
    return {
      id: row.id,
      name: row.name,
      sortName: row.sort_name,
      roles,
      primaryRole,
      workCount: row.work_count,
      albumCount: row.album_count,
      trackCount: row.track_count,
      cover: row.cover ?? undefined,
    };
  });

  if (!params.role) {
    const baseDefault = sortPerformers([...allSummaries], "tracks", "asc");
    setCachedProjection("performers:default", baseDefault, { persistent: true });
    if (!normQuery && sort === "tracks" && order === "asc") return baseDefault;
    const filtered = normQuery
      ? baseDefault.filter(
          (item) =>
            normalizeSearchText(item.name).includes(normQuery) ||
            normalizeSearchText(item.sortName).includes(normQuery),
        )
      : [...baseDefault];
    return sort === "tracks" && order === "asc"
      ? filtered
      : sortPerformers(filtered, sort, order);
  }

  const filtered = normQuery
    ? allSummaries.filter(
        (item) =>
          normalizeSearchText(item.name).includes(normQuery) ||
          normalizeSearchText(item.sortName).includes(normQuery),
      )
    : allSummaries;
  return sortPerformers(filtered, sort, order);
};

interface WorkSummaryRow {
  id: string;
  composer_id: string | null;
  composer_name: string | null;
  title: string;
  catalog_type: string | null;
  catalog_number: string | null;
  catalog_sort_key: string | null;
  form_genre: string | null;
  period: string | null;
}

interface WorkRecSummaryRow {
  id: string;
  work_id: string;
  album_id: string;
  cover: string | null;
  track_count: number;
  formats_json: string;
  conductors_json: string;
  ensembles_json: string;
  track_ids_json: string;
}

const aggregateWorkSummaries = (
  workRows: WorkSummaryRow[],
  recRows: WorkRecSummaryRow[],
  filterTrackIds?: Set<string>,
): WorkSummary[] => {
  const recsByWork = new Map<string, WorkRecSummaryRow[]>();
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

const loadWorkSummaries = (filterTrackIds?: Set<string>): WorkSummary[] => {
  if (!filterTrackIds) {
    const cached =
      getCachedProjection<WorkSummary[]>("works:base") ??
      getCachedProjection<WorkSummary[]>("works:default", { persistent: true });
    if (cached) return cached;
  }
  ensureClassicalIndexes();
  const database = getDb();
  const workRows = database
    .prepare(
      `SELECT w.id, w.composer_id, p.name AS composer_name, w.title, w.catalog_type,
              w.catalog_number, w.catalog_sort_key, w.form_genre, w.period
       FROM works w
       LEFT JOIN people p ON p.id = w.composer_id`,
    )
    .all() as WorkSummaryRow[];

  const recRows = database.prepare("SELECT * FROM work_recordings").all() as WorkRecSummaryRow[];
  const summaries = aggregateWorkSummaries(workRows, recRows, filterTrackIds);
  return filterTrackIds ? summaries : setCachedProjection("works:base", summaries);
};

const sortWorkSummaries = (
  summaries: WorkSummary[],
  sort = "recordings",
  order: "asc" | "desc" = "asc",
): WorkSummary[] => {
  const dir = order === "desc" ? -1 : 1;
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

const loadPersonMatchedData = (
  personId: string,
  roleFilter?: "composer",
): { trackIds: Set<string>; albumIds: Set<string> } => {
  ensureClassicalIndexes();
  const database = getDb();
  const roleSql = roleFilter ? "AND tc.role = ?" : "";
  const queryArgs = roleFilter ? [personId, roleFilter] : [personId];
  const rows = database
    .prepare(
      `SELECT DISTINCT t.id, t.path, t.cue_path, t.cue_audio_path, t.album
       FROM track_credits tc
       JOIN tracks t ON t.id = tc.track_id
       WHERE tc.person_id = ? ${roleSql}`,
    )
    .all(...queryArgs) as Array<{
    id: string;
    path: string;
    cue_path: string | null;
    cue_audio_path: string | null;
    album: string | null;
  }>;

  const trackIds = new Set<string>();
  const albumIds = new Set<string>();
  for (const row of rows) {
    trackIds.add(row.id);
    if (!row.album) continue;
    const album = parseJsonSafe<Album>(row.album);
    if (album?.name) {
      albumIds.add(createLocalAlbumId(album.name, row.cue_path ?? row.cue_audio_path ?? row.path));
    }
  }
  return { trackIds, albumIds };
};

const loadWorkSummariesForPerson = (
  personId: string,
  matchedTrackIds: Set<string>,
  roleFilter?: "composer",
): WorkSummary[] => {
  if (matchedTrackIds.size === 0) return [];
  const database = getDb();
  const roleSql = roleFilter ? "AND tc.role = ?" : "";
  const queryArgs = roleFilter ? [personId, roleFilter] : [personId];
  const workSubquery = `
    SELECT DISTINCT t.work_id
    FROM track_credits tc
    JOIN tracks t ON t.id = tc.track_id
    WHERE tc.person_id = ? ${roleSql} AND t.work_id IS NOT NULL
  `;
  const workRows = database
    .prepare(
      `SELECT w.id, w.composer_id, p.name AS composer_name, w.title, w.catalog_type,
              w.catalog_number, w.catalog_sort_key, w.form_genre, w.period
       FROM works w
       LEFT JOIN people p ON p.id = w.composer_id
       WHERE w.id IN (${workSubquery})`,
    )
    .all(...queryArgs) as WorkSummaryRow[];

  if (workRows.length === 0) return [];
  const recRows = database
    .prepare(`SELECT * FROM work_recordings WHERE work_id IN (${workSubquery})`)
    .all(...queryArgs) as WorkRecSummaryRow[];

  return aggregateWorkSummaries(workRows, recRows, matchedTrackIds);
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
  const active = hasActiveFilters(params);
  const sort = params.sort ?? "recordings";
  const order = params.order ?? "asc";
  if (!active && sort === "recordings" && order === "asc") {
    const cached = getCachedProjection<WorkSummary[]>("works:default", { persistent: true });
    if (cached) return cached;
  }

  const onlyComposer =
    Boolean(params.composerId) &&
    !params.performerId &&
    !params.performerRole &&
    !params.period &&
    !params.label &&
    !params.format &&
    !params.container &&
    !params.decade &&
    !params.q?.trim();
  const onlyPerformer =
    Boolean(params.performerId) &&
    !params.composerId &&
    !params.performerRole &&
    !params.period &&
    !params.label &&
    !params.format &&
    !params.container &&
    !params.decade &&
    !params.q?.trim();

  let summaries: WorkSummary[];
  if (onlyComposer && params.composerId) {
    const matched = loadPersonMatchedData(params.composerId, "composer");
    summaries = loadWorkSummariesForPerson(params.composerId, matched.trackIds, "composer");
  } else if (onlyPerformer && params.performerId) {
    const matched = loadPersonMatchedData(params.performerId);
    summaries = loadWorkSummariesForPerson(params.performerId, matched.trackIds);
  } else {
    const filterSet = active
      ? new Set(filterVisibleTracks(params).tracks.map((t) => t.id))
      : undefined;
    const loaded = loadWorkSummaries(filterSet);
    summaries = filterSet ? loaded : [...loaded];
  }

  sortWorkSummaries(summaries, sort, order);

  if (!active && sort === "recordings" && order === "asc") {
    return setCachedProjection("works:default", summaries, { persistent: true });
  }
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

export interface WorkNavigationInfo {
  workId: string;
  title: string;
  composerId?: string;
  catalogNumber?: string;
  recordingCount: number;
}

export const getWorkNavigationInfo = (workId: string): WorkNavigationInfo | null => {
  const normalizedId = workId.trim();
  if (!normalizedId) return null;
  ensureClassicalIndexes();
  const row = getDb()
    .prepare(
      `SELECT w.id, w.title, w.composer_id, w.catalog_type, w.catalog_number,
              (SELECT COUNT(*) FROM work_recordings wr WHERE wr.work_id = w.id) AS recording_count
       FROM works w
       WHERE w.id = ?
       LIMIT 1`,
    )
    .get(normalizedId) as
    | {
        id: string;
        title: string;
        composer_id: string | null;
        catalog_type: string | null;
        catalog_number: string | null;
        recording_count: number;
      }
    | undefined;
  if (!row) return null;
  const catalogNumber =
    row.catalog_type && row.catalog_number
      ? `${row.catalog_type} ${row.catalog_number}`
      : (row.catalog_number ?? undefined);
  return {
    workId: row.id,
    title: row.title,
    ...(row.composer_id ? { composerId: row.composer_id } : {}),
    ...(catalogNumber ? { catalogNumber } : {}),
    recordingCount: row.recording_count,
  };
};

export const getComposerDetail = (id: string): ComposerDetail | null => {
  const cached = getCachedProjection<ComposerDetail>(`composerDetail:${id}`);
  if (cached) return cached;

  const composer = getComposers().find((item) => item.id === id);
  if (!composer) return null;

  const matched = loadPersonMatchedData(id, "composer");
  const works = sortWorkSummaries(
    loadWorkSummariesForPerson(id, matched.trackIds, "composer"),
    "catalog",
    "asc",
  );
  const albums = getAlbumList().filter((album) => matched.albumIds.has(album.id));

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

  return setCachedProjection(`composerDetail:${id}`, {
    composer,
    works,
    albums,
    topPerformers,
  });
};

export const getPerformerDetail = (id: string): PerformerDetail | null => {
  const cached = getCachedProjection<PerformerDetail>(`performerDetail:${id}`);
  if (cached) return cached;

  const performer = getPerformers().find((item) => item.id === id);
  if (!performer) return null;

  const matched = loadPersonMatchedData(id);
  const works = sortWorkSummaries(
    loadWorkSummariesForPerson(id, matched.trackIds),
    "recordings",
    "asc",
  );
  const albums = getAlbumList().filter((album) => matched.albumIds.has(album.id));

  return setCachedProjection(`performerDetail:${id}`, {
    performer,
    works,
    albums,
  });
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
  let albums = getAlbumList();
  if (params.collapseBoxSets) {
    albums = albums.filter((album) => !album.boxSetId);
  }
  if (!hasActiveFilters(params)) return albums;

  const { tracks } = filterVisibleTracks(params);
  const matchedAlbumIds = new Set(
    tracks.map((track) => track.album?.id).filter((id): id is string => Boolean(id)),
  );
  return albums.filter((album) => matchedAlbumIds.has(album.id));
};

export interface AlbumBoxSetMembership {
  boxSetId: string;
  boxSetTitle: string;
  discOrder: number;
}

export const getAlbumBoxSetMembershipMap = (): Map<string, AlbumBoxSetMembership> => {
  const map = new Map<string, AlbumBoxSetMembership>();
  if (!isDbOpen()) return map;
  const rows = getDb()
    .prepare(
      `SELECT d.album_id AS albumId, d.box_set_id AS boxSetId, b.title AS boxSetTitle, d.disc_order AS discOrder
       FROM box_set_discs d
       JOIN box_sets b ON b.id = d.box_set_id`,
    )
    .all() as Array<{
    albumId: string;
    boxSetId: string;
    boxSetTitle: string;
    discOrder: number;
  }>;
  for (const row of rows) {
    map.set(row.albumId, {
      boxSetId: row.boxSetId,
      boxSetTitle: row.boxSetTitle,
      discOrder: row.discOrder,
    });
  }
  return map;
};

interface BoxSetRow {
  id: string;
  target_key: string;
  root_dir: string;
  title: string;
  sort_title: string;
  cover: string | null;
  label: string | null;
  catalog_number: string | null;
  year_range: string | null;
  disc_count: number;
  album_count: number;
  track_count: number;
  total_duration_ms: number;
  formats_json: string;
  composer_summary: string | null;
  source: BoxSetSource;
  has_booklet: number;
}

const rowToBoxSetSummary = (row: BoxSetRow): BoxSetSummary => ({
  id: row.id,
  rootDir: row.root_dir,
  title: row.title,
  sortTitle: row.sort_title,
  cover: row.cover ?? undefined,
  label: row.label ?? undefined,
  catalogNumber: row.catalog_number ?? undefined,
  yearRange: row.year_range ?? undefined,
  discCount: row.disc_count,
  albumCount: row.album_count,
  trackCount: row.track_count,
  totalDurationMs: row.total_duration_ms,
  formats: parseJsonSafe<string[]>(row.formats_json) ?? [],
  composerSummary: row.composer_summary ?? undefined,
  source: row.source,
  hasBooklet: row.has_booklet === 1,
});

export const getBoxSets = (
  params: { q?: string; sort?: string; order?: "asc" | "desc" } = {},
): BoxSetSummary[] => {
  const q = params.q?.trim();
  const sort = params.sort ?? "title";
  const order = params.order ?? "asc";
  if (!q && sort === "title" && order === "asc") {
    const cached = getCachedProjection<BoxSetSummary[]>("boxSets:default", { persistent: true });
    if (cached) return cached;
  }

  let base = getCachedProjection<BoxSetSummary[]>("boxSets:base");
  if (!base) {
    ensureClassicalIndexes();
    const rows = getDb().prepare("SELECT * FROM box_sets").all() as BoxSetRow[];
    base = setCachedProjection("boxSets:base", rows.map(rowToBoxSetSummary));
  }

  let items = [...base];
  if (q) {
    const normQ = normalizeSearchText(q);
    items = items.filter((item) => {
      const haystack = normalizeSearchText(
        [item.title, item.label, item.catalogNumber, item.composerSummary, item.rootDir]
          .filter(Boolean)
          .join(" "),
      );
      return haystack.includes(normQ);
    });
  }

  const dir = order === "desc" ? -1 : 1;
  items.sort((a, b) => {
    if (sort === "discs" || sort === "discCount") {
      return (a.discCount - b.discCount) * dir || a.sortTitle.localeCompare(b.sortTitle);
    }
    if (sort === "tracks" || sort === "trackCount") {
      return (a.trackCount - b.trackCount) * dir || a.sortTitle.localeCompare(b.sortTitle);
    }
    if (sort === "duration" || sort === "totalDurationMs") {
      return (a.totalDurationMs - b.totalDurationMs) * dir || a.sortTitle.localeCompare(b.sortTitle);
    }
    return a.sortTitle.localeCompare(b.sortTitle) * dir;
  });

  if (!q && sort === "title" && order === "asc") {
    return setCachedProjection("boxSets:default", items, { persistent: true });
  }
  return items;
};

export const getBoxSetDetail = (id: string): BoxSetDetail | null => {
  const cached = getCachedProjection<BoxSetDetail>(`boxSetDetail:${id}`);
  if (cached) return cached;
  ensureClassicalIndexes();
  const database = getDb();
  const boxRow = database.prepare("SELECT * FROM box_sets WHERE id = ? LIMIT 1").get(id) as
    | BoxSetRow
    | undefined;
  if (!boxRow) return null;
  const boxSet = rowToBoxSetSummary(boxRow);

  const discRows = database
    .prepare(
      `SELECT album_id, title, disc_order, disc_label, dir_name, section_title, section_order,
              cover, year, track_count, duration_ms, composer_summary, work_count, formats_json
       FROM box_set_discs
       WHERE box_set_id = ?
       ORDER BY disc_order ASC, title COLLATE NOCASE ASC`,
    )
    .all(id) as Array<{
    album_id: string;
    title: string;
    disc_order: number;
    disc_label: string | null;
    dir_name: string | null;
    section_title: string | null;
    section_order: number;
    cover: string | null;
    year: number | null;
    track_count: number;
    duration_ms: number;
    composer_summary: string | null;
    work_count: number;
    formats_json: string;
  }>;

  const discs: BoxSetDiscItem[] = discRows.map((row) => ({
    albumId: row.album_id,
    title: row.title,
    discOrder: row.disc_order,
    discLabel: row.disc_label ?? undefined,
    dirName: row.dir_name ?? undefined,
    sectionTitle: row.section_title ?? undefined,
    sectionOrder: row.section_order > 0 ? row.section_order : undefined,
    cover: row.cover ?? undefined,
    year: row.year ?? undefined,
    trackCount: row.track_count,
    durationMs: row.duration_ms,
    composerSummary: row.composer_summary ?? undefined,
    workCount: row.work_count,
    formats: parseJsonSafe<string[]>(row.formats_json) ?? [],
  }));

  const discByAlbumId = new Map(discs.map((d) => [d.albumId, d]));
  const albumIds = discs.map((d) => d.albumId);

  const works: BoxSetWorkEntry[] = [];
  if (albumIds.length > 0) {
    const placeholders = albumIds.map(() => "?").join(",");
    const recRows = database
      .prepare(
        `SELECT r.work_id, r.album_id, r.album_name, r.disc, r.track_count, r.duration_ms, r.track_ids_json,
                w.title AS work_title, w.composer_id, w.catalog_type, w.catalog_number,
                p.name AS composer_name
         FROM work_recordings r
         JOIN works w ON w.id = r.work_id
         LEFT JOIN people p ON p.id = w.composer_id
         WHERE r.album_id IN (${placeholders})`,
      )
      .all(...albumIds) as Array<{
      work_id: string;
      album_id: string;
      album_name: string;
      disc: number;
      track_count: number;
      duration_ms: number;
      track_ids_json: string;
      work_title: string;
      composer_id: string | null;
      catalog_type: string | null;
      catalog_number: string | null;
      composer_name: string | null;
    }>;

    const allTrackIds = new Set<string>();
    const parsedRecs = recRows.map((row) => {
      const trackIds = parseJsonSafe<string[]>(row.track_ids_json) ?? [];
      for (const tid of trackIds) allTrackIds.add(tid);
      return { row, trackIds };
    });
    const trackMap = new Map(getTracksByIds([...allTrackIds]).map((t) => [t.id, t]));

    for (const { row, trackIds } of parsedRecs) {
      const discInfo = discByAlbumId.get(row.album_id);
      const catalogDisplay =
        row.catalog_type && row.catalog_number
          ? `${row.catalog_type} ${row.catalog_number}`
          : (row.catalog_number ?? undefined);
      const tracks = trackIds
        .map((tid) => trackMap.get(tid))
        .filter((t): t is Track => t !== undefined);
      works.push({
        workId: row.work_id,
        title: row.work_title,
        composerId: row.composer_id ?? undefined,
        composerName: row.composer_name ?? undefined,
        catalogNumber: catalogDisplay,
        albumId: row.album_id,
        albumTitle: row.album_name,
        discOrder: discInfo?.discOrder ?? row.disc,
        discLabel: discInfo?.discLabel,
        sectionTitle: discInfo?.sectionTitle,
        trackCount: row.track_count,
        durationMs: row.duration_ms,
        trackIds,
        tracks,
      });
    }

    works.sort(
      (a, b) =>
        a.discOrder - b.discOrder ||
        (a.tracks?.[0]?.track ?? 0) - (b.tracks?.[0]?.track ?? 0) ||
        a.title.localeCompare(b.title),
    );
  }

  // 盒装根目录拥有资料（总册 PDF / art 等）时不再混入上百张已在封面墙展示的分碟 cover.jpg；仅补充各分碟 PDF 册页
  const compareMaterialPaths = (a: AlbumMaterialItem, b: AlbumMaterialItem): number => {
    const rel = (item: AlbumMaterialItem): string => {
      if (boxSet.rootDir) {
        const r = path.relative(boxSet.rootDir, item.path).replace(/\\/g, "/");
        if (r && !r.startsWith("..") && !path.isAbsolute(r)) return r;
      }
      return item.name;
    };
    const relA = rel(a);
    const relB = rel(b);
    const depthA = relA.includes("/") ? 1 : 0;
    const depthB = relB.includes("/") ? 1 : 0;
    return depthA - depthB || relA.localeCompare(relB, undefined, { numeric: true });
  };

  const boxMaterials = getAlbumMaterials(id).sort(compareMaterialPaths);
  const materialsByPath = new Map<string, AlbumMaterialItem>();
  for (const item of boxMaterials) {
    materialsByPath.set(item.path, item);
  }
  for (const albumId of albumIds) {
    const discInfo = discByAlbumId.get(albumId);
    const discPrefix = discInfo?.discLabel || (discInfo ? `CD ${discInfo.discOrder}` : "");
    for (const item of getAlbumMaterials(albumId)) {
      if (boxMaterials.length > 0 && item.kind !== "booklet_pdf") continue;
      if (!materialsByPath.has(item.path)) {
        materialsByPath.set(
          item.path,
          boxMaterials.length > 0 && discPrefix && !item.name.startsWith(discPrefix)
            ? { ...item, name: `${discPrefix} · ${item.name}` }
            : item,
        );
      }
    }
  }

  const finalMaterials =
    boxMaterials.length > 0
      ? [...materialsByPath.values()]
      : [...materialsByPath.values()].sort(compareMaterialPaths);

  return setCachedProjection(`boxSetDetail:${id}`, {
    boxSet,
    discs,
    works,
    materials: finalMaterials,
  });
};

export const applyBoxSetOverride = (request: BoxSetOverrideRequest): BoxSetSummary[] => {
  ensureClassicalIndexes();
  const database = getDb();
  const now = Date.now();

  const resolveTargetKey = (): string | null => {
    const rawRoot = request.rootDir?.trim();
    const cleanIds =
      request.albumIds && request.albumIds.length > 0
        ? [...new Set(request.albumIds.map((id) => id.trim()).filter(Boolean))]
        : [];

    // 对 rename/exclude/reset 优先通过现存套装的 albumIds 精确反查 target_key（兼容 auto-series 与共享 rootDir 场景）
    if (request.action !== "include" && cleanIds.length > 0) {
      const placeholders = cleanIds.map(() => "?").join(",");
      const matchedBox = database
        .prepare(
          `SELECT b.target_key, COUNT(*) AS hit_count, b.album_count
           FROM box_sets b
           JOIN box_set_discs d ON d.box_set_id = b.id
           WHERE d.album_id IN (${placeholders})
           GROUP BY b.id
           ORDER BY hit_count DESC
           LIMIT 1`,
        )
        .get(...cleanIds) as
        | { target_key: string; hit_count: number; album_count: number }
        | undefined;
      if (matchedBox && matchedBox.hit_count === cleanIds.length && matchedBox.hit_count === matchedBox.album_count) {
        return matchedBox.target_key;
      }
    }

    if (rawRoot) {
      const existingBox = database
        .prepare(
          "SELECT target_key FROM box_sets WHERE id = ? OR target_key = ? OR root_dir = ? LIMIT 1",
        )
        .get(rawRoot, rawRoot, rawRoot) as { target_key: string } | undefined;
      if (existingBox) return existingBox.target_key;
      if (rawRoot.startsWith("dir:") || rawRoot.startsWith("series:") || rawRoot.startsWith("manual:")) {
        return rawRoot;
      }
      if (rawRoot.startsWith("box_")) return rawRoot;
      return makeBoxSetDirKey(rawRoot);
    }
    if (cleanIds.length > 0) {
      const sorted = [...cleanIds].sort();
      return `manual:${makeBoxSetId(sorted.join(","))}`;
    }
    return null;
  };

  const targetKey = resolveTargetKey();
  if (!targetKey) throw new Error("box_set_target_required");

  if (request.action === "reset") {
    const boxId = makeBoxSetId(targetKey);
    database
      .prepare("DELETE FROM box_set_overrides WHERE target_key = ? OR target_key = ?")
      .run(targetKey, boxId);
    rebuildClassicalIndexes();
    publishLibraryRevision();
    return getBoxSets();
  }

  const previousOverride =
    request.action === "include"
      ? (database
          .prepare(
            "SELECT target_key, action, title, album_ids_json, updated_at FROM box_set_overrides WHERE target_key = ? LIMIT 1",
          )
          .get(targetKey) as
          | {
              target_key: string;
              action: string;
              title: string | null;
              album_ids_json: string | null;
              updated_at: number;
            }
          | undefined)
      : undefined;

  const cleanTitle = request.title?.trim() || null;
  const cleanAlbumIds =
    request.albumIds && request.albumIds.length > 0
      ? JSON.stringify([...new Set(request.albumIds.map((id) => id.trim()).filter(Boolean))])
      : null;
  const existingOverride = database
    .prepare("SELECT action, album_ids_json FROM box_set_overrides WHERE target_key = ? LIMIT 1")
    .get(targetKey) as { action: string; album_ids_json: string | null } | undefined;
  const effectiveAction =
    request.action === "rename" && existingOverride?.action === "include"
      ? "include"
      : request.action;
  const effectiveAlbumIds =
    cleanAlbumIds ?? (effectiveAction === "include" ? (existingOverride?.album_ids_json ?? null) : null);
  database
    .prepare(
      `INSERT INTO box_set_overrides (target_key, action, title, album_ids_json, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(target_key) DO UPDATE SET
         action = excluded.action,
         title = excluded.title,
         album_ids_json = excluded.album_ids_json,
         updated_at = excluded.updated_at`,
    )
    .run(targetKey, effectiveAction, cleanTitle, effectiveAlbumIds, now);

  rebuildClassicalIndexes();
  const nextBoxSets = getBoxSets();
  if (request.action === "include") {
    const targetBoxId = makeBoxSetId(targetKey);
    if (!nextBoxSets.some((item) => item.id === targetBoxId)) {
      if (previousOverride) {
        database
          .prepare(
            `INSERT INTO box_set_overrides (target_key, action, title, album_ids_json, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(target_key) DO UPDATE SET
               action = excluded.action,
               title = excluded.title,
               album_ids_json = excluded.album_ids_json,
               updated_at = excluded.updated_at`,
          )
          .run(
            previousOverride.target_key,
            previousOverride.action,
            previousOverride.title,
            previousOverride.album_ids_json,
            previousOverride.updated_at,
          );
      } else {
        database.prepare("DELETE FROM box_set_overrides WHERE target_key = ?").run(targetKey);
      }
      rebuildClassicalIndexes();
      throw new Error("box_set_no_matching_albums");
    }
  }

  publishLibraryRevision();
  return nextBoxSets;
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

const FORMAT_ORDER: AudioFormatBucket[] = ["dsd", "hires", "cd", "lossy"];
const CONTAINER_ORDER: ContainerFilter[] = ["boxset", "multidisc", "single", "sacd", "cue"];

const buildFacetBundle = (
  tracksByFacet: {
    composer: Track[];
    performer: Track[];
    period: Track[];
    label: Track[];
    format: Track[];
    container: Track[];
    decade: Track[];
  },
  creditIndex: ReturnType<typeof loadTrackCreditIndex>,
  albumDiscCounts: Map<string, number>,
  performerRole?: ClassicalPersonRole,
): LibraryFacets => {
  const composerCounts = new Map<string, { label: string; count: number }>();
  for (const track of tracksByFacet.composer) {
    const seen = new Set<string>();
    for (const c of creditIndex.creditsByTrack.get(track.id) ?? []) {
      if (c.role !== "composer" || seen.has(c.personId)) continue;
      seen.add(c.personId);
      const person = creditIndex.peopleById.get(c.personId);
      if (!person) continue;
      const cur = composerCounts.get(person.id) ?? { label: person.name, count: 0 };
      cur.count++;
      composerCounts.set(person.id, cur);
    }
  }

  const performerCounts = new Map<string, { label: string; count: number; role?: ClassicalPersonRole }>();
  for (const track of tracksByFacet.performer) {
    const seen = new Set<string>();
    for (const c of creditIndex.creditsByTrack.get(track.id) ?? []) {
      if (c.role === "composer") continue;
      if (performerRole && c.role !== performerRole) continue;
      if (seen.has(c.personId)) continue;
      seen.add(c.personId);
      const person = creditIndex.peopleById.get(c.personId);
      if (!person) continue;
      const cur = performerCounts.get(person.id) ?? { label: person.name, count: 0, role: c.role };
      cur.count++;
      if (cur.role && ROLE_PRIORITY[c.role] < ROLE_PRIORITY[cur.role]) cur.role = c.role;
      performerCounts.set(person.id, cur);
    }
  }

  const periodCounts = new Map<string, { label: string; count: number }>();
  for (const track of tracksByFacet.period) {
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
      const cur = periodCounts.get(period) ?? { label: period, count: 0 };
      cur.count++;
      periodCounts.set(period, cur);
    }
  }

  const labelCounts = new Map<string, { label: string; count: number }>();
  for (const track of tracksByFacet.label) {
    const label = track.label?.trim();
    if (!label) continue;
    const cur = labelCounts.get(label) ?? { label, count: 0 };
    cur.count++;
    labelCounts.set(label, cur);
  }

  const formatCounts = new Map<AudioFormatBucket, number>();
  for (const track of tracksByFacet.format) {
    const bucket = classifyAudioFormatBucket(track);
    formatCounts.set(bucket, (formatCounts.get(bucket) ?? 0) + 1);
  }
  const formats: LibraryFacetOption[] = [];
  for (const key of FORMAT_ORDER) {
    const count = formatCounts.get(key) ?? 0;
    if (count > 0) formats.push({ value: key, label: FORMAT_LABELS[key], count });
  }

  const containerCounts = new Map<ContainerFilter, number>();
  for (const track of tracksByFacet.container) {
    for (const key of CONTAINER_ORDER) {
      if (trackMatchesContainer(track, key, albumDiscCounts)) {
        containerCounts.set(key, (containerCounts.get(key) ?? 0) + 1);
      }
    }
  }
  const containers: LibraryFacetOption[] = [];
  for (const key of CONTAINER_ORDER) {
    const count = containerCounts.get(key) ?? 0;
    if (count > 0) containers.push({ value: key, label: CONTAINER_LABELS[key], count });
  }

  const decadeCounts = new Map<string, { label: string; count: number }>();
  for (const track of tracksByFacet.decade) {
    const decade = yearToDecade(extractYear(track.recordingDate) ?? track.album?.year);
    if (!decade) continue;
    const cur = decadeCounts.get(decade) ?? { label: decade, count: 0 };
    cur.count++;
    decadeCounts.set(decade, cur);
  }
  const decades = [...decadeCounts.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([value, entry]) => ({ value, label: entry.label, count: entry.count }));

  return {
    composers: toSortedFacetOptions(composerCounts),
    performers: toSortedFacetOptions(performerCounts),
    periods: toSortedFacetOptions(periodCounts, 16),
    labels: toSortedFacetOptions(labelCounts),
    formats,
    containers,
    decades,
  };
};

export const getLibraryFacets = (params: LibraryFilterParams = {}): LibraryFacets => {
  const active = hasActiveFilters(params);
  if (!active) {
    const cached = getCachedProjection<LibraryFacets>("facets:default", { persistent: true });
    if (cached) return cached;
  }

  const dataset = loadVisibleTrackDataset();
  if (!active) {
    const result = buildFacetBundle(
      {
        composer: dataset.visible,
        performer: dataset.visible,
        period: dataset.visible,
        label: dataset.visible,
        format: dataset.visible,
        container: dataset.visible,
        decade: dataset.visible,
      },
      dataset.creditIndex,
      dataset.albumDiscCounts,
      params.performerRole,
    );
    return setCachedProjection("facets:default", result, { persistent: true });
  }

  // 无过滤时共享单次扫描，有过滤时仅按维度排除自身筛选条件且复用同份底座数据
  return buildFacetBundle(
    {
      composer: filterDatasetTracks(dataset, params, { skipFacet: "composerId" }),
      performer: filterDatasetTracks(dataset, params, { skipFacet: "performerId" }),
      period: filterDatasetTracks(dataset, params, { skipFacet: "period" }),
      label: filterDatasetTracks(dataset, params, { skipFacet: "label" }),
      format: filterDatasetTracks(dataset, params, { skipFacet: "format" }),
      container: filterDatasetTracks(dataset, params, { skipFacet: "container" }),
      decade: filterDatasetTracks(dataset, params, { skipFacet: "decade" }),
    },
    dataset.creditIndex,
    dataset.albumDiscCounts,
    params.performerRole,
  );
};

export const warmLibraryProjectionCache = (shouldContinue: () => boolean = () => true): void => {
  const steps: Array<() => void> = [
    () => getAlbumList(),
    () => getComposers(),
    () => getWorks(),
    () => getPerformers(),
    () => getBoxSets(),
    () => getLibraryFacets(),
  ];
  const runStep = (index: number): void => {
    if (index >= steps.length || !shouldContinue() || !isDbOpen()) return;
    try {
      steps[index]!();
    } catch {
    }
    if (index + 1 < steps.length && shouldContinue() && isDbOpen()) {
      const timer = setTimeout(() => runStep(index + 1), 40);
      timer.unref?.();
    }
  };
  const initialTimer = setTimeout(() => runStep(0), 40);
  initialTimer.unref?.();
};
