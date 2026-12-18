import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { JsScanEvent, JsScannedTrack } from "@splayer/audio-engine";
import type {
  AlbumMaterialItem,
  AlbumMaterialKind,
  AlbumMaterialTier,
  ScanProgress,
} from "@shared/types/library";
import { getEngine } from "./engine";
import {
  CURRENT_METADATA_VERSION,
  SIDECAR_FILENAME,
  getDb,
  getAllTracks,
  getAlbumMaterials,
  getBoxSets,
  getTracksByPhysicalPaths,
  matchSidecarEntriesToTracks,
  parseAtomSidecarJson,
  upsertTracks,
  deleteTracksByPaths,
  getFileRecords,
  getCueTracksByDirs,
  rebuildClassicalIndexes,
  replaceAlbumMaterialsForAlbums,
  replaceSidecarMetadataForTracks,
  setLastScanIoErrors,
  type TrackClassicalExtra,
  type UpsertTrack,
} from "@main/database";
import { publishCoreControlEvent } from "@main/services/coreControlEvents";
import { fromCacheUrl, toCacheUrl } from "@main/atom/cacheUrl";
import { toMs } from "@main/utils/time";
import { parseArtists, parseAlbum } from "@main/utils/metadata";
import {
  createLocalAlbumId,
  inferDiscNumberFromPath,
  localAlbumRoot,
} from "@main/utils/localAlbum";
import { computeWorkId, extractCatalogToken } from "@main/utils/classicalGrouping";
import { getCoverCacheDir, isWin } from "@main/utils/config";
import { libraryLog } from "@main/utils/logger";
import { getCueAudioPaths, parseCueSheet, extractCuePath } from "./cue";
import { readFileAutoEncoding } from "@main/utils/encoding";
import { sacdIsoPathFromVirtual } from "@main/utils/localPhysicalSource";
import { publishLibraryRevision } from "@main/services/libraryRevision";

type ScannedTrackWithClassical = JsScannedTrack & {
  composers?: string[];
  artistsList?: string[];
  albumArtists?: string[];
  conductors?: string[];
  ensembles?: string[];
  performers?: string[];
  genres?: string[];
  work?: string;
  grouping?: string;
  movementName?: string;
  movementNumber?: number;
  movementTotal?: number;
  discSubtitle?: string;
  trackTotal?: number;
  discTotal?: number;
  label?: string;
  catalogNumber?: string;
  recordingDate?: string;
  originalYear?: number;
  comment?: string;
  mbWorkId?: string;
  mbRecordingId?: string;
  mbReleaseId?: string;
  mbReleaseGroupId?: string;
};

const MATERIAL_SUBDIRS = new Set([
  "art",
  "scans",
  "scan",
  "artwork",
  "booklet",
  "booklets",
  "cover",
  "covers",
  "images",
  "pictures",
  "docs",
  "pdf",
  "liner notes",
  "封面",
  "画册",
  "说明书",
  "册页",
]);

const SCAN_IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "webp", "gif", "bmp"]);
const LINER_TEXT_EXTS = new Set(["txt", "nfo", "md"]);

let scanning = false;
let currentScanProgress: ScanProgress = { phase: "done", total: 0, scanned: 0 };
let scanGeneration = 0;
let pendingSacdSyncs: Promise<number>[] = [];
let scanChanged = false;
let scanPermissionErrorCount = 0;
let scanIoErrorCount = 0;
let scanIoErrorSamples: string[] = [];

const MAX_IO_ERROR_SAMPLES = 10;

export const isIoReadError = (error: unknown): boolean => {
  if (!error) return false;
  if (typeof error === "object") {
    const err = error as { code?: unknown; errno?: unknown; message?: unknown };
    if (err.code === "EIO" || err.errno === -5) return true;
    if (typeof err.message === "string" && /\bEIO\b|input\/output error|i\/o error/i.test(err.message)) {
      return true;
    }
  }
  if (typeof error === "string" && /\bEIO\b|input\/output error|i\/o error/i.test(error)) {
    return true;
  }
  return false;
};

export const recordScanIoError = (filePath: string, error?: unknown): boolean => {
  const err = error as NodeJS.ErrnoException | undefined;
  if (err?.code === "EACCES" || err?.code === "EPERM") {
    scanPermissionErrorCount++;
  } else if (error === undefined || isIoReadError(error)) {
    scanIoErrorCount++;
  } else {
    return false;
  }
  const clean = filePath.trim();
  if (clean && scanIoErrorSamples.length < MAX_IO_ERROR_SAMPLES && !scanIoErrorSamples.includes(clean)) {
    scanIoErrorSamples.push(clean);
  }
  setLastScanIoErrors(scanIoErrorCount, scanIoErrorSamples, scanPermissionErrorCount);
  return true;
};

export const resetScanIoErrors = (): void => {
  scanPermissionErrorCount = 0;
  scanIoErrorCount = 0;
  scanIoErrorSamples = [];
  setLastScanIoErrors(0, []);
};

const withIoTelemetry = (progress: ScanProgress): ScanProgress =>
  scanIoErrorCount > 0 || scanPermissionErrorCount > 0
    ? {
        ...progress,
        permissionErrorCount: scanPermissionErrorCount,
        ioErrorCount: scanIoErrorCount,
        ioErrorSamples: [...scanIoErrorSamples],
      }
    : progress;

const isSacdAggregate = (track: JsScannedTrack): boolean =>
  /\.iso$/i.test(track.path) && /^sacd_/i.test(track.codec);

const publishScanProgress = (input: ScanProgress): void => {
  const progress = withIoTelemetry(input);
  currentScanProgress = progress;
  publishCoreControlEvent({ type: "libraryScanProgress", data: progress });
};

const pathKey = (value: string): string => {
  const resolved = path.resolve(value);
  return isWin ? resolved.toLowerCase() : resolved;
};

const pathInScanDirs = (value: string, dirs: string[]): boolean => {
  const candidate = pathKey(value);
  return dirs.some((dir) => {
    const root = pathKey(dir);
    if (candidate === root) return true;
    const relative = path.relative(root, candidate);
    return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
  });
};

const cleanList = (values: string[] | undefined): string[] =>
  values ? [...new Set(values.map((v) => v.trim()).filter(Boolean))] : [];

const joinList = (values: string[]): string | undefined =>
  values.length > 0 ? values.join(" / ") : undefined;

const cleanText = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

const positiveInt = (value: number | undefined): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;

export const scannedToUpsert = (rawTrack: JsScannedTrack): UpsertTrack => {
  const track = rawTrack as ScannedTrackWithClassical;
  const id = createHash("sha256").update(track.path).digest("hex").slice(0, 16);

  const composers = cleanList(track.composers);
  const albumArtists = cleanList(track.albumArtists);
  const conductors = cleanList(track.conductors);
  const ensembles = cleanList(track.ensembles);
  const performers = cleanList(track.performers);
  const genres = cleanList(track.genres);

  const album = parseAlbum(track.album ?? "");
  if (album) {
    album.id = createLocalAlbumId(album.name, track.path);
    const albumArtist = joinList(albumArtists) ?? cleanText(track.albumArtist);
    if (albumArtist) album.artist = albumArtist;
    if (track.year) album.year = track.year;
  }

  const artists =
    track.artistsList && track.artistsList.length > 0
      ? parseArtists(track.artistsList)
      : parseArtists(track.artist ?? "");

  const composer = joinList(composers);
  const workTitle = cleanText(track.work) ?? cleanText(track.grouping);
  const catalogFromWork = extractCatalogToken(workTitle) ?? extractCatalogToken(track.title);
  const workId = workTitle ? computeWorkId(composer, workTitle, catalogFromWork) : undefined;
  const movementTitle = cleanText(track.movementName);
  const movementNumber = positiveInt(track.movementNumber);
  const movementTotal = positiveInt(track.movementTotal);
  const conductor = joinList(conductors);
  const ensemble = joinList(ensembles);
  const discSubtitle = cleanText(track.discSubtitle);
  const label = cleanText(track.label);
  const catalogNumber = cleanText(track.catalogNumber);
  const recordingDate = cleanText(track.recordingDate);
  const genre = joinList(genres);

  const classicalExtra: TrackClassicalExtra = {};
  if (composers.length > 0) classicalExtra.composers = composers;
  if (conductors.length > 0) classicalExtra.conductors = conductors;
  if (ensembles.length > 0) classicalExtra.ensembles = ensembles;
  if (genres.length > 0) classicalExtra.genres = genres;
  if (cleanText(track.grouping)) classicalExtra.grouping = cleanText(track.grouping);
  if (positiveInt(track.trackTotal)) classicalExtra.trackTotal = positiveInt(track.trackTotal);
  if (positiveInt(track.discTotal)) classicalExtra.discTotal = positiveInt(track.discTotal);
  if (positiveInt(track.originalYear)) classicalExtra.originalYear = positiveInt(track.originalYear);
  if (cleanText(track.comment)) classicalExtra.comment = cleanText(track.comment);
  if (cleanText(track.mbWorkId)) classicalExtra.mbWorkId = cleanText(track.mbWorkId);
  if (cleanText(track.mbRecordingId)) classicalExtra.mbRecordingId = cleanText(track.mbRecordingId);
  if (cleanText(track.mbReleaseId)) classicalExtra.mbReleaseId = cleanText(track.mbReleaseId);
  if (cleanText(track.mbReleaseGroupId)) {
    classicalExtra.mbReleaseGroupId = cleanText(track.mbReleaseGroupId);
  }

  return {
    id,
    path: track.path,
    title: track.title || track.path.split(/[/\\]/).pop() || track.path,
    track: track.track,
    disc: track.disc ?? inferDiscNumberFromPath(track.path),
    artists,
    album,
    duration: toMs(track.duration),
    cover: toCacheUrl(track.cover),
    codec: track.codec,
    sampleRate: track.sampleRate,
    bitRate: track.bitRate,
    channels: track.channels,
    bitsPerSample: track.bitsPerSample,
    fileSize: track.fileSize,
    mtime: track.mtime,
    ctime: track.ctime,
    composer,
    workId,
    workTitle,
    movementTitle,
    movementNumber,
    movementTotal,
    conductor,
    ensemble,
    performers: performers.length > 0 ? performers : undefined,
    discSubtitle,
    label,
    catalogNumber,
    recordingDate,
    genre,
    metadataVersion: CURRENT_METADATA_VERSION,
    classicalExtra: Object.keys(classicalExtra).length > 0 ? classicalExtra : undefined,
  };
};

const syncSacdTracks = async (aggregate: JsScannedTrack, generation: number): Promise<number> => {
  const isoPath = aggregate.path;
  try {
    const scanned = await getEngine().probeSacdTracks(isoPath);
    if (!scanning || generation !== scanGeneration) return 0;
    if (scanned.length === 0) {
      libraryLog.warn(`解析 SACD 分轨为空，保留既有记录 [${isoPath}]`);
      return 0;
    }

    const isoKey = pathKey(isoPath);
    const existingPaths = getTracksByPhysicalPaths([isoPath])
      .filter((track) => {
        if (!track.path) return false;
        const source =
          sacdIsoPathFromVirtual(track.path) ?? (/\.iso$/i.test(track.path) ? track.path : null);
        return source != null && pathKey(source) === isoKey;
      })
      .map((track) => track.path!);

    const normalized = scanned.map((track) => ({
      ...track,
      cover: track.cover ?? aggregate.cover,
      fileSize: aggregate.fileSize || track.fileSize,
      mtime: aggregate.mtime || track.mtime,
      ctime: aggregate.ctime || track.ctime,
    }));
    const nextPaths = new Set(normalized.map((track) => track.path));
    upsertTracks(normalized.map(scannedToUpsert));
    scanChanged = true;

    const stalePaths = existingPaths.filter((trackPath) => !nextPaths.has(trackPath));
    if (stalePaths.length > 0) deleteTracksByPaths(stalePaths);
    return normalized.length;
  } catch (error) {
    recordScanIoError(isoPath, error);
    libraryLog.warn(`解析 SACD 失败 [${isoPath}]:`, error);
    return 0;
  }
};

export const buildScanExistingData = (dirs: string[]) => {
  const physical = new Map<
    string,
    ReturnType<typeof getFileRecords>[number] & { forceProbe?: boolean }
  >();
  for (const record of getFileRecords(dirs)) {
    const virtualIso = sacdIsoPathFromVirtual(record.path);
    if (virtualIso) {
      const key = pathKey(virtualIso);
      const existing = physical.get(key);
      if (!existing) physical.set(key, { ...record, path: virtualIso });
      else if (record.mtime === 0) existing.mtime = 0;
      continue;
    }
    physical.set(pathKey(record.path), {
      ...record,
      forceProbe: /\.iso$/i.test(record.path),
    });
  }

  return [...physical.values()].map(({ cover, metadataVersion: _metaVer, ...record }) => {
    const coverPath = fromCacheUrl(cover);
    return {
      ...record,
      coverPath,
      forceProbe:
        record.forceProbe === true || (cover?.startsWith("cache://") === true && !coverPath),
    };
  });
};

const expandRemovedPaths = (removedPaths: string[]): string[] => {
  if (removedPaths.length === 0) return [];
  const result = new Set(removedPaths);
  const removedIsoKeys = new Set(
    removedPaths.filter((value) => /\.iso$/i.test(value)).map((value) => pathKey(value)),
  );
  if (removedIsoKeys.size === 0) return [...result];
  for (const track of getTracksByPhysicalPaths(
    removedPaths.filter((value) => /\.iso$/i.test(value)),
  )) {
    const isoPath = sacdIsoPathFromVirtual(track.path);
    if (isoPath && removedIsoKeys.has(pathKey(isoPath))) result.add(track.path!);
  }
  return [...result];
};

const readStoredCueExtraMtime = (trackId: string): number | undefined => {
  try {
    const row = getDb()
      .prepare("SELECT classical_extra_json FROM tracks WHERE id = ? LIMIT 1")
      .get(trackId) as { classical_extra_json?: string | null } | undefined;
    if (!row?.classical_extra_json) return undefined;
    const parsed = JSON.parse(row.classical_extra_json) as TrackClassicalExtra;
    return parsed.cueBackingMtime;
  } catch {
    return undefined;
  }
};

const syncCueTracks = async (
  cueFiles: string[],
  dirs: string[],
  unavailableDirs: string[],
  incremental: boolean,
  generation: number,
): Promise<number> => {
  const existingTracks = getCueTracksByDirs(dirs);
  if (cueFiles.length === 0 && existingTracks.length === 0) return 0;
  const existingByCue = new Map<
    string,
    { mtime: number; firstTrackId: string; paths: string[]; backingPaths: Set<string> }
  >();
  for (const track of existingTracks) {
    if (!track.cuePath || !track.path) continue;
    const key = pathKey(track.cuePath);
    const group = existingByCue.get(key);
    if (group) {
      group.paths.push(track.path);
      if (track.cueAudioPath) group.backingPaths.add(track.cueAudioPath);
    } else {
      existingByCue.set(key, {
        mtime: track.mtime ?? -1,
        firstTrackId: track.id,
        paths: [track.path],
        backingPaths: new Set(track.cueAudioPath ? [track.cueAudioPath] : []),
      });
    }
  }

  const upserts: UpsertTrack[] = [];
  const nextPaths = new Set<string>();

  for (const cuePath of cueFiles) {
    if (generation !== scanGeneration) return 0;
    try {
      const cueStat = await fs.stat(cuePath);
      const existing = existingByCue.get(pathKey(cuePath));
      if (incremental && existing && existing.mtime === cueStat.mtimeMs) {
        const backingPaths = [...existing.backingPaths];
        const backingTracks =
          backingPaths.length > 0 ? getTracksByPhysicalPaths(backingPaths) : [];
        const currentMaxBackingMtime = backingTracks
          .filter((track) => !track.cuePath && track.path)
          .reduce((max, track) => Math.max(max, track.mtime ?? 0), 0);
        const storedBackingMtime = readStoredCueExtraMtime(existing.firstTrackId);
        if (storedBackingMtime === undefined || storedBackingMtime === currentMaxBackingMtime) {
          for (const trackPath of existing.paths) nextPaths.add(trackPath);
          continue;
        }
      }
      const content = await readFileAutoEncoding(cuePath);
      const audioPaths = getCueAudioPaths(content, cuePath);
      if (audioPaths.length === 0) continue;

      const physicalTracks = getTracksByPhysicalPaths(audioPaths).filter(
        (track) => !track.cuePath && track.path,
      );
      const audioByKey = new Map(physicalTracks.map((track) => [pathKey(track.path!), track]));
      const durationByPath = new Map<string, number>();
      let maxBackingMtime = 0;

      for (const audioPath of audioPaths) {
        const audio = audioByKey.get(pathKey(audioPath));
        if (!audio || audio.duration <= 0) continue;
        durationByPath.set(audioPath, audio.duration);
        maxBackingMtime = Math.max(maxBackingMtime, audio.mtime ?? 0);
      }
      if (durationByPath.size === 0) continue;

      const cueTracks = parseCueSheet(content, cuePath, durationByPath);
      for (const cueTrack of cueTracks) {
        const audio = audioByKey.get(pathKey(cueTrack.cueAudioPath));
        if (!audio) continue;

        const id = createHash("sha256").update(cueTrack.path).digest("hex").slice(0, 16);
        const album = cueTrack.album
          ? { ...cueTrack.album, year: cueTrack.album.year ?? audio.album?.year }
          : audio.album
            ? { ...audio.album }
            : undefined;
        if (album) {
          album.id = createLocalAlbumId(album.name, cuePath);
          if (!album.artist && audio.album?.artist) album.artist = audio.album.artist;
        }

        const composer = cueTrack.composer ?? audio.composer;
        const workTitle = cueTrack.workTitle ?? audio.workTitle;
        const catalogFromWork = extractCatalogToken(workTitle) ?? extractCatalogToken(cueTrack.title);
        const workId = workTitle
          ? computeWorkId(composer, workTitle, catalogFromWork)
          : audio.workId;

        const classicalExtra: TrackClassicalExtra = {
          cueBackingMtime: maxBackingMtime,
        };
        if (cueTrack.discTotal) classicalExtra.discTotal = cueTrack.discTotal;
        if (cueTrack.comment) classicalExtra.comment = cueTrack.comment;
        if (cueTrack.isrc) classicalExtra.isrc = cueTrack.isrc;

        nextPaths.add(cueTrack.path);
        upserts.push({
          id,
          path: cueTrack.path,
          cuePath: cueTrack.cuePath,
          cueAudioPath: audio.path,
          cueStartMs: cueTrack.cueStartMs,
          cueEndMs: cueTrack.cueEndMs,
          cueStartFrame75: cueTrack.cueStartFrame75,
          cueEndFrame75: cueTrack.cueEndFrame75,
          title: cueTrack.title,
          track: cueTrack.track,
          disc:
            cueTrack.disc ??
            audio.disc ??
            inferDiscNumberFromPath(audio.path) ??
            inferDiscNumberFromPath(cuePath),
          artists: cueTrack.artists.length > 0 ? cueTrack.artists : audio.artists,
          album,
          duration: cueTrack.duration,
          cover: audio.cover,
          codec: audio.quality?.codec,
          sampleRate: audio.quality?.sampleRate,
          bitRate: audio.quality?.bitRate,
          channels: audio.quality?.channels,
          bitsPerSample: audio.quality?.bitsPerSample,
          fileSize: audio.fileSize ?? cueStat.size,
          mtime: cueStat.mtimeMs,
          ctime: cueStat.ctimeMs,
          composer,
          workId,
          workTitle,
          conductor: cueTrack.conductor ?? audio.conductor,
          ensemble: cueTrack.ensemble ?? audio.ensemble,
          discSubtitle: cueTrack.discSubtitle ?? audio.discSubtitle,
          label: cueTrack.label ?? audio.label,
          catalogNumber: cueTrack.catalogNumber ?? audio.catalogNumber,
          recordingDate: cueTrack.recordingDate ?? audio.recordingDate,
          genre: cueTrack.genre ?? audio.genre,
          metadataVersion: CURRENT_METADATA_VERSION,
          classicalExtra,
        });
      }
    } catch (error) {
      recordScanIoError(cuePath, error);
      libraryLog.warn(`解析 CUE 失败 [${cuePath}]:`, error);
      const existing = existingByCue.get(pathKey(cuePath));
      if (existing) {
        for (const trackPath of existing.paths) nextPaths.add(trackPath);
      }
    }
  }

  if (generation !== scanGeneration) return 0;
  if (upserts.length > 0) upsertTracks(upserts);
  const stalePaths = existingTracks
    .map((track) => track.path!)
    .filter((trackPath) => {
      if (nextPaths.has(trackPath)) return false;
      const realCuePath = extractCuePath(trackPath);
      if (!realCuePath) return true;
      return !unavailableDirs.some((dir) => pathInScanDirs(realCuePath, [dir]));
    });
  if (stalePaths.length > 0) deleteTracksByPaths(stalePaths);
  if (upserts.length > 0 || stalePaths.length > 0) scanChanged = true;
  return nextPaths.size;
};

const classifyMaterialFile = (
  fileName: string,
): { kind: AlbumMaterialKind; tier: AlbumMaterialTier } | null => {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  if (ext === "pdf") return { kind: "booklet_pdf", tier: "primary" };
  if (SCAN_IMAGE_EXTS.has(ext)) return { kind: "scan_image", tier: "primary" };
  if (LINER_TEXT_EXTS.has(ext)) return { kind: "liner_text", tier: "secondary" };
  if (ext === "log") return { kind: "rip_log", tier: "secondary" };
  if (ext === "cue") return { kind: "cue_sheet", tier: "secondary" };
  return null;
};

const readPdfMagic = async (filePath: string): Promise<boolean> => {
  try {
    const handle = await fs.open(filePath, "r");
    try {
      const buf = Buffer.alloc(5);
      const { bytesRead } = await handle.read(buf, 0, 5, 0);
      return bytesRead === 5 && buf.toString("ascii") === "%PDF-";
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
};

const collectMaterialsInDir = async (
  dir: string,
  albumId: string,
  realRoots: string[],
  out: Map<string, AlbumMaterialItem>,
): Promise<void> => {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    recordScanIoError(dir, error);
    return;
  }
  for (const entry of entries) {
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    const classified = classifyMaterialFile(entry.name);
    if (!classified) continue;
    const fullPath = path.resolve(dir, entry.name);
    if (out.has(pathKey(fullPath))) continue;
    try {
      if (entry.isSymbolicLink()) {
        const real = await fs.realpath(fullPath);
        if (!pathInScanDirs(real, realRoots)) continue;
      }
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) continue;
      if (classified.kind === "booklet_pdf" && !(await readPdfMagic(fullPath))) continue;
      const id = createHash("sha256").update(`${albumId}\0${fullPath}`).digest("hex").slice(0, 16);
      out.set(pathKey(fullPath), {
        id,
        albumId,
        path: fullPath,
        name: entry.name,
        kind: classified.kind,
        tier: classified.tier,
        size: stat.size,
        mtime: stat.mtimeMs,
      });
    } catch (error) {
      recordScanIoError(fullPath, error);
      continue;
    }
  }
};

const collectMaterialSubdirs = async (
  baseDir: string,
  maxNestedDepth = 1,
): Promise<string[]> => {
  const dirs: string[] = [];
  let topEntries;
  try {
    topEntries = await fs.readdir(baseDir, { withFileTypes: true });
  } catch (error) {
    recordScanIoError(baseDir, error);
    return dirs;
  }
  for (const entry of topEntries) {
    if (!entry.isDirectory()) continue;
    if (!MATERIAL_SUBDIRS.has(entry.name.trim().toLowerCase())) continue;
    const matDir = path.resolve(baseDir, entry.name);
    dirs.push(matDir);
    if (maxNestedDepth <= 0) continue;
    try {
      const subEntries = await fs.readdir(matDir, { withFileTypes: true });
      for (const sub of subEntries) {
        if (!sub.isDirectory() || sub.name.startsWith(".")) continue;
        dirs.push(path.resolve(matDir, sub.name));
      }
    } catch {
      // 忽略不可读子目录
    }
  }
  return dirs;
};

const scanDirMaterialsCached = async (
  dir: string,
  realRoots: string[],
  dirCache: Map<string, AlbumMaterialItem[]>,
): Promise<AlbumMaterialItem[]> => {
  const key = pathKey(dir);
  const cached = dirCache.get(key);
  if (cached) return cached;
  const out = new Map<string, AlbumMaterialItem>();
  await collectMaterialsInDir(dir, "__template__", realRoots, out);
  const list = [...out.values()];
  dirCache.set(key, list);
  return list;
};

const appendRebasedMaterials = (
  albumId: string,
  items: AlbumMaterialItem[],
  out: Map<string, AlbumMaterialItem>,
  filter?: (item: AlbumMaterialItem) => boolean,
): void => {
  for (const item of items) {
    if (filter && !filter(item)) continue;
    const key = pathKey(item.path);
    if (out.has(key)) continue;
    out.set(key, {
      ...item,
      id: createHash("sha256").update(`${albumId}\0${item.path}`).digest("hex").slice(0, 16),
      albumId,
    });
  }
};

const materialsEqual = (a: AlbumMaterialItem[], b: AlbumMaterialItem[]): boolean => {
  if (a.length !== b.length) return false;
  const sortKey = (item: AlbumMaterialItem) =>
    `${item.path}\0${item.kind}\0${item.tier}\0${item.size}\0${Math.trunc(item.mtime)}`;
  const left = a.map(sortKey).sort();
  const right = b.map(sortKey).sort();
  return left.every((value, idx) => value === right[idx]);
};

// 严格按专辑自身音轨物理目录收集资料，杜绝跨兄弟 CD 目录互相污染
export const syncAlbumMaterials = async (
  dirs: string[],
  unavailableDirs: string[] = [],
  generation = scanGeneration,
): Promise<boolean> => {
  const realRoots: string[] = [];
  for (const dir of dirs) {
    try {
      realRoots.push(await fs.realpath(dir));
    } catch {
      continue;
    }
  }
  if (realRoots.length === 0) return false;

  const albumTrackDirs = new Map<string, Map<string, string>>();
  const albumPrimaryRoot = new Map<string, string>();
  const rootOwnerAlbums = new Map<string, Set<string>>();

  for (const track of getAllTracks()) {
    const source = track.cuePath ?? track.cueAudioPath ?? track.path;
    if (!source || !track.album?.id) continue;
    const physical = sacdIsoPathFromVirtual(source) ?? source;
    if (!pathInScanDirs(physical, dirs)) continue;
    if (unavailableDirs.some((dir) => pathInScanDirs(physical, [dir]))) continue;

    const albumId = track.album.id;
    const ownDir = path.resolve(path.dirname(physical));
    const dirMap = albumTrackDirs.get(albumId) ?? new Map<string, string>();
    dirMap.set(pathKey(ownDir), ownDir);
    albumTrackDirs.set(albumId, dirMap);

    const albumRoot = localAlbumRoot(physical);
    if (!albumPrimaryRoot.has(albumId)) albumPrimaryRoot.set(albumId, albumRoot);
    const rootKey = pathKey(albumRoot);
    const owners = rootOwnerAlbums.get(rootKey) ?? new Set<string>();
    owners.add(albumId);
    rootOwnerAlbums.set(rootKey, owners);
  }

  const updates = new Map<string, AlbumMaterialItem[]>();
  const dirCache = new Map<string, AlbumMaterialItem[]>();

  for (const [albumId, ownDirMap] of albumTrackDirs) {
    if (generation !== scanGeneration) return false;
    const found = new Map<string, AlbumMaterialItem>();
    const dirsToScan = new Map<string, string>();

    for (const [dirKey, ownDir] of ownDirMap) {
      dirsToScan.set(dirKey, ownDir);
      for (const subDir of await collectMaterialSubdirs(ownDir, 1)) {
        dirsToScan.set(pathKey(subDir), subDir);
      }
    }

    const albumRoot = albumPrimaryRoot.get(albumId);
    const rootKey = albumRoot ? pathKey(albumRoot) : "";
    const ownersCount = rootKey ? (rootOwnerAlbums.get(rootKey)?.size ?? 0) : 0;

    if (albumRoot && !ownDirMap.has(rootKey)) {
      if (ownersCount === 1) {
        dirsToScan.set(rootKey, albumRoot);
        for (const subDir of await collectMaterialSubdirs(albumRoot, 1)) {
          dirsToScan.set(pathKey(subDir), subDir);
        }
      } else if (ownersCount > 1) {
        const sharedRootItems = await scanDirMaterialsCached(albumRoot, realRoots, dirCache);
        appendRebasedMaterials(albumId, sharedRootItems, found, (item) => item.kind === "booklet_pdf");
      }
    }

    for (const dir of dirsToScan.values()) {
      const items = await scanDirMaterialsCached(dir, realRoots, dirCache);
      appendRebasedMaterials(albumId, items, found);
    }

    const discovered = [...found.values()];
    const existing = getAlbumMaterials(albumId);
    if (!materialsEqual(existing, discovered)) {
      updates.set(albumId, discovered);
    }
  }

  if (updates.size === 0 || generation !== scanGeneration) return false;
  replaceAlbumMaterialsForAlbums(updates);
  return true;
};

const readSidecarFileSafe = async (
  filePath: string,
): Promise<{
  sidecar: NonNullable<ReturnType<typeof parseAtomSidecarJson>>;
  mtime: number;
} | null> => {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return null;
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = parseAtomSidecarJson(JSON.parse(raw) as unknown);
    if (!parsed) return null;
    return { sidecar: parsed, mtime: stat.mtimeMs };
  } catch (error) {
    recordScanIoError(filePath, error);
    return null;
  }
};

export const syncSidecarMetadataForDirs = async (
  dirs: string[],
  unavailableDirs: string[] = [],
  generation = scanGeneration,
): Promise<boolean> => {
  const allTracks = getAllTracks();
  const scopedTracks = allTracks.filter((track) => {
    const source = track.cuePath ?? track.cueAudioPath ?? track.path;
    if (!source) return false;
    const physical = sacdIsoPathFromVirtual(source) ?? source;
    if (!pathInScanDirs(physical, dirs)) return false;
    if (unavailableDirs.some((dir) => pathInScanDirs(physical, [dir]))) return false;
    return true;
  });
  if (scopedTracks.length === 0) return false;

  const byAlbumRoot = new Map<string, typeof scopedTracks>();
  for (const track of scopedTracks) {
    const source = track.cuePath ?? track.cueAudioPath ?? track.path!;
    const physical = sacdIsoPathFromVirtual(source) ?? source;
    const root = localAlbumRoot(physical);
    const list = byAlbumRoot.get(root) ?? [];
    list.push(track);
    byAlbumRoot.set(root, list);
  }

  const fileCache = new Map<
    string,
    Awaited<ReturnType<typeof readSidecarFileSafe>>
  >();
  const loadSidecar = async (dir: string) => {
    const filePath = path.join(dir, SIDECAR_FILENAME);
    const key = pathKey(filePath);
    if (fileCache.has(key)) return { filePath, loaded: fileCache.get(key)! };
    const loaded = await readSidecarFileSafe(filePath);
    fileCache.set(key, loaded);
    return { filePath, loaded };
  };

  const resolvedByTrack = new Map<
    string,
    {
      trackId: string;
      sourcePath: string;
      sourceMtime: number;
      patch: ReturnType<typeof matchSidecarEntriesToTracks>["matched"][number]["patch"];
    }
  >();

  for (const [albumRoot, albumTracks] of byAlbumRoot) {
    if (generation !== scanGeneration) return false;

    const candidateDirs: string[] = [];
    const parentDir = path.dirname(albumRoot);
    const parentIsScanRoot = dirs.some((d) => pathKey(d) === pathKey(parentDir));
    if (parentDir && parentDir !== albumRoot && !parentIsScanRoot && pathInScanDirs(parentDir, dirs)) {
      candidateDirs.push(parentDir);
    }
    candidateDirs.push(albumRoot);
    const discSubdirs = new Set<string>();
    for (const track of albumTracks) {
      const source = track.cuePath ?? track.cueAudioPath ?? track.path!;
      const physical = sacdIsoPathFromVirtual(source) ?? source;
      const directDir = path.dirname(physical);
      if (pathKey(directDir) !== pathKey(albumRoot) && pathInScanDirs(directDir, dirs)) {
        discSubdirs.add(directDir);
      }
    }
    for (const sub of discSubdirs) candidateDirs.push(sub);

    // 按由浅到深（盒装根目录 -> 专辑根目录 -> 分碟目录）合并只读 sidecar，后者覆盖前者
    for (const dir of candidateDirs) {
      const { filePath, loaded } = await loadSidecar(dir);
      if (!loaded) continue;
      const { matched } = matchSidecarEntriesToTracks(loaded.sidecar, albumTracks);
      for (const { track, patch } of matched) {
        const prev = resolvedByTrack.get(track.id);
        resolvedByTrack.set(track.id, {
          trackId: track.id,
          sourcePath: filePath,
          sourceMtime: loaded.mtime,
          patch: prev ? { ...prev.patch, ...patch } : patch,
        });
      }
    }
  }

  if (generation !== scanGeneration) return false;
  return replaceSidecarMetadataForTracks(
    [...resolvedByTrack.values()],
    scopedTracks.map((t) => t.id),
  );
};

export const syncBoxSetRootMaterials = async (
  dirs: string[],
  unavailableDirs: string[] = [],
  generation = scanGeneration,
): Promise<boolean> => {
  const realRoots: string[] = [];
  for (const dir of dirs) {
    try {
      realRoots.push(await fs.realpath(dir));
    } catch {
      continue;
    }
  }
  if (realRoots.length === 0) return false;

  const boxSets = getBoxSets();
  if (boxSets.length === 0) return false;

  const updates = new Map<string, AlbumMaterialItem[]>();
  const bookletBoxIds = new Set<string>();
  for (const box of boxSets) {
    if (generation !== scanGeneration) return false;
    if (!box.rootDir) continue;
    if (!pathInScanDirs(box.rootDir, dirs)) continue;
    if (unavailableDirs.some((dir) => pathInScanDirs(box.rootDir, [dir]))) continue;

    const found = new Map<string, AlbumMaterialItem>();
    const dirsToScan = new Set<string>([box.rootDir]);
    for (const subDir of await collectMaterialSubdirs(box.rootDir, 1)) {
      dirsToScan.add(subDir);
    }
    for (const dir of dirsToScan) {
      await collectMaterialsInDir(dir, box.id, realRoots, found);
    }
    const discovered = [...found.values()];
    if (discovered.some((item) => item.kind === "booklet_pdf")) {
      bookletBoxIds.add(box.id);
    }
    const existing = getAlbumMaterials(box.id);
    if (!materialsEqual(existing, discovered)) {
      updates.set(box.id, discovered);
    }
  }

  if (updates.size > 0 && generation === scanGeneration) {
    replaceAlbumMaterialsForAlbums(updates);
    if (bookletBoxIds.size > 0) {
      const markBooklet = getDb().prepare("UPDATE box_sets SET has_booklet = 1 WHERE id = ?");
      for (const boxId of bookletBoxIds) markBooklet.run(boxId);
    }
    return true;
  }
  return false;
};

const finishScan = async (
  dirs: string[],
  event: JsScanEvent,
  generation: number,
  incremental: boolean,
): Promise<void> => {
  const sacdCounts = await Promise.all(pendingSacdSyncs);
  if (generation !== scanGeneration) return;
  pendingSacdSyncs = [];

  const removedPaths = expandRemovedPaths(event.removedPaths ?? []);
  if (removedPaths.length > 0) {
    deleteTracksByPaths(removedPaths);
    scanChanged = true;
    libraryLog.info(`清理 ${removedPaths.length} 个已删除文件/虚拟分轨`);
  }
  const cueCount = await syncCueTracks(
    event.cueFiles ?? [],
    dirs,
    event.unavailableDirs ?? [],
    incremental,
    generation,
  );
  if (generation !== scanGeneration) return;
  const sidecarChanged = await syncSidecarMetadataForDirs(
    dirs,
    event.unavailableDirs ?? [],
    generation,
  );
  if (generation !== scanGeneration) return;
  if (sidecarChanged) scanChanged = true;
  const materialsChanged = await syncAlbumMaterials(
    dirs,
    event.unavailableDirs ?? [],
    generation,
  );
  if (generation !== scanGeneration) return;
  if (materialsChanged) scanChanged = true;

  const sacdCount = sacdCounts.reduce((sum, count) => sum + count, 0);
  if (scanChanged || !incremental) {
    rebuildClassicalIndexes();
  }
  const boxMaterialsChanged = await syncBoxSetRootMaterials(
    dirs,
    event.unavailableDirs ?? [],
    generation,
  );
  if (generation !== scanGeneration) return;
  if (boxMaterialsChanged) scanChanged = true;

  setLastScanIoErrors(scanIoErrorCount, scanIoErrorSamples, scanPermissionErrorCount);
  scanning = false;
  const changed = scanChanged;
  if (scanChanged) publishLibraryRevision();
  scanChanged = false;
  publishScanProgress({
    phase: "done",
    total: event.total,
    scanned: event.scanned,
    scopeDirs: [...dirs],
    incremental,
    changed,
  });
  if (scanPermissionErrorCount > 0) {
    libraryLog.warn(`扫描读取权限不足 ${scanPermissionErrorCount} 次，异常路径示例：${scanIoErrorSamples.join("、")}`);
  }
  libraryLog.info(
    `扫描完成: ${event.scanned}/${event.total} 个文件，CUE 分轨 ${cueCount} 首，SACD 分轨 ${sacdCount} 首${scanIoErrorCount > 0 ? `，I/O 读取错误 ${scanIoErrorCount} 次` : ""}`,
  );
};

export const isScanning = (): boolean => scanning;

export const getScanProgress = (): ScanProgress => ({ ...currentScanProgress });

export const startScan = (dirs: string[], incremental = true): boolean => {
  if (scanning) {
    libraryLog.warn("已有扫描任务进行中，跳过");
    return false;
  }
  if (dirs.length === 0) {
    libraryLog.warn("无扫描目录，跳过");
    return false;
  }

  const startedAt = performance.now();
  const normalizedDirs = [...new Set(dirs.map((dir) => path.resolve(dir)))];
  scanning = true;
  scanChanged = false;
  resetScanIoErrors();
  const generation = ++scanGeneration;
  pendingSacdSyncs = [];
  publishScanProgress({
    phase: "scanning",
    stage: "discovering",
    total: 0,
    scanned: 0,
    scopeDirs: [...normalizedDirs],
    incremental,
  });
  libraryLog.info(`开始扫描 ${normalizedDirs.length} 个目录 (增量=${incremental})`);

  let preparedAt = startedAt;
  let probingAt: number | undefined;
  const onScanEvent = (event: JsScanEvent) => {
    if (generation !== scanGeneration) return;
    switch (event.eventType) {
      case "progress": {
        probingAt ??= performance.now();
        for (const error of event.readErrors ?? []) {
          recordScanIoError(error.path, error);
        }
        if (event.tracks && event.tracks.length > 0) {
          const ordinary = event.tracks.filter((track) => !isSacdAggregate(track));
          if (ordinary.length > 0) {
            upsertTracks(ordinary.map(scannedToUpsert));
            scanChanged = true;
          }
          for (const track of event.tracks.filter(isSacdAggregate)) {
            pendingSacdSyncs.push(syncSacdTracks(track, generation));
          }
        }
        publishScanProgress({
          phase: "scanning",
          stage: event.total > 0 ? "probing" : "finalizing",
          total: event.total,
          scanned: event.scanned,
          current: event.current,
          scopeDirs: [...normalizedDirs],
          incremental,
        });
        break;
      }
      case "done": {
        const finalizingAt = performance.now();
        publishScanProgress({
          ...currentScanProgress,
          stage: "finalizing",
          total: event.total,
          scanned: event.scanned,
        });
        void finishScan(normalizedDirs, event, generation, incremental)
          .then(() => {
            if (generation !== scanGeneration) return;
            const probeStartedAt = probingAt ?? finalizingAt;
            libraryLog.info(
              `扫描耗时: 准备 ${Math.round(preparedAt - startedAt)} ms，遍历 ${Math.round(probeStartedAt - preparedAt)} ms，探测及批量入库 ${Math.round(finalizingAt - probeStartedAt)} ms，收尾 ${Math.round(performance.now() - finalizingAt)} ms`,
            );
          })
          .catch((error) => {
            if (generation !== scanGeneration) return;
            scanning = false;
            const changed = scanChanged;
            if (scanChanged) publishLibraryRevision();
            scanChanged = false;
            libraryLog.error("扫描收尾失败:", error);
            publishScanProgress({
              phase: "done",
              total: event.total,
              scanned: event.scanned,
              scopeDirs: [...normalizedDirs],
              incremental,
              changed,
            });
          });
        break;
      }
    }
  };
  try {
    getEngine().scanDirs(
      normalizedDirs,
      onScanEvent,
      getCoverCacheDir(),
      buildScanExistingData(normalizedDirs),
      incremental,
    );
  } catch (error) {
    scanning = false;
    publishScanProgress({
      ...currentScanProgress,
      phase: "error",
      stage: undefined,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  preparedAt = performance.now();
  return true;
};

export const cancelScan = (): void => {
  if (!scanning) return;
  const engine = getEngine();
  engine.cancelScan();
  scanning = false;
  ++scanGeneration;
  pendingSacdSyncs = [];
  const changed = scanChanged;
  if (scanChanged) publishLibraryRevision();
  scanChanged = false;
  publishScanProgress({ ...currentScanProgress, phase: "done", stage: undefined, changed });
  libraryLog.info("已发送扫描取消信号");
};
