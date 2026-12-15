import path from "node:path";
import type { Artist } from "@shared/types/player";
import { parseArtists } from "@main/utils/metadata";

export interface CueTrackInfo {
  title: string;
  artists: Artist[];
  album?: { name: string; artist?: string; year?: number };
  track: number;
  disc?: number;
  discTotal?: number;
  discSubtitle?: string;
  composer?: string;
  workTitle?: string;
  conductor?: string;
  ensemble?: string;
  genre?: string;
  label?: string;
  catalogNumber?: string;
  recordingDate?: string;
  comment?: string;
  isrc?: string;
  path: string;
  cuePath: string;
  cueAudioPath: string;
  cueStartMs: number;
  cueEndMs: number;
  cueStartFrame75: number;
  cueEndFrame75?: number;
  duration: number;
}

interface CueFile {
  path: string;
  tracks: ParsedCueTrack[];
}

interface ParsedCueTrack {
  number: number;
  title?: string;
  performer?: string;
  composer?: string;
  workTitle?: string;
  conductor?: string;
  ensemble?: string;
  genre?: string;
  comment?: string;
  isrc?: string;
  recordingDate?: string;
  index01Frame75?: number;
}

interface CueSheetState {
  albumTitle?: string;
  albumPerformer?: string;
  albumComposer?: string;
  albumYear?: number;
  recordingDate?: string;
  genre?: string;
  discNumber?: number;
  discTotal?: number;
  discSubtitle?: string;
  label?: string;
  catalogNumber?: string;
  comment?: string;
  conductor?: string;
  ensemble?: string;
  workTitle?: string;
  files: CueFile[];
}

export interface CueSheetInspection {
  audioPath: string;
  audioPaths: string[];
  indexedTrackCount: number;
}

const commandPattern = /^\s*([A-Z0-9]+)\s*(.*)$/i;

export const toCueTrackPath = (cuePath: string, trackNumber: number): string =>
  `cue://${cuePath}#track=${trackNumber.toString().padStart(2, "0")}`;

export const extractCuePath = (cueTrackPath: string): string | null => {
  const match = cueTrackPath.match(/^cue:\/\/(.+)#track=\d+$/);
  return match?.[1] ?? null;
};

const readToken = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed.startsWith('"')) return trimmed.split(/\s+/)[0] ?? "";
  let token = "";
  for (let i = 1; i < trimmed.length; i++) {
    const char = trimmed[i];
    if (char === '"') break;
    token += char;
  }
  return token;
};

const readRestValue = (value: string): string => {
  const trimmed = value.trim();
  if (trimmed.startsWith('"')) return readToken(trimmed);
  return trimmed;
};

const parsePositiveInt = (value: string): number | undefined => {
  const match = value.trim().match(/^(\d+)/);
  if (!match) return undefined;
  const num = Number(match[1]);
  return Number.isInteger(num) && num > 0 ? num : undefined;
};

const parseIndexFrame75 = (value: string): number | null => {
  const match = value.trim().match(/^(\d+):(\d{2}):(\d{2})$/);
  if (!match) return null;
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  const frames = Number(match[3]);
  if (!Number.isFinite(minutes) || seconds > 59 || frames > 74) return null;
  return (minutes * 60 + seconds) * 75 + frames;
};

const cueFrame75ToMs = (frame: number): number => Math.round((frame * 1000) / 75);

const applyRem = (raw: string, state: CueSheetState, currentTrack: ParsedCueTrack | null): void => {
  const match = raw.trim().match(/^([A-Z0-9_-]+)\s+(.+)$/i);
  if (!match) return;
  const key = match[1]!.toUpperCase();
  const value = readRestValue(match[2]!);
  if (!value) return;

  if (currentTrack) {
    if (key === "COMPOSER") currentTrack.composer = value;
    else if (key === "WORK" || key === "GROUPING") currentTrack.workTitle = value;
    else if (key === "CONDUCTOR") currentTrack.conductor = value;
    else if (key === "ENSEMBLE" || key === "ORCHESTRA") currentTrack.ensemble = value;
    else if (key === "GENRE") currentTrack.genre = value;
    else if (key === "COMMENT") currentTrack.comment = value;
    else if (key === "DATE" || key === "RECORDINGDATE") currentTrack.recordingDate = value;
    return;
  }

  if (key === "DATE" || key === "RECORDINGDATE") {
    const yearMatch = value.match(/^(\d{4})/);
    if (yearMatch && state.albumYear == null) state.albumYear = Number(yearMatch[1]);
    if (!state.recordingDate || value.length > state.recordingDate.length) {
      state.recordingDate = value;
    }
  } else if (key === "COMPOSER") {
    state.albumComposer = value;
  } else if (key === "GENRE") {
    state.genre = value;
  } else if (key === "DISCNUMBER" || key === "DISC") {
    state.discNumber = parsePositiveInt(value);
  } else if (key === "TOTALDISCS" || key === "DISCTOTAL") {
    state.discTotal = parsePositiveInt(value);
  } else if (key === "DISCSUBTITLE" || key === "SETSUBTITLE") {
    state.discSubtitle = value;
  } else if (key === "LABEL" || key === "PUBLISHER" || key === "ORGANIZATION") {
    state.label = value;
  } else if (key === "CATALOG" || key === "CATALOGNUMBER" || key === "LABELNO") {
    state.catalogNumber ??= value;
  } else if (key === "COMMENT") {
    state.comment = value;
  } else if (key === "CONDUCTOR") {
    state.conductor = value;
  } else if (key === "ENSEMBLE" || key === "ORCHESTRA") {
    state.ensemble = value;
  } else if (key === "WORK" || key === "GROUPING") {
    state.workTitle = value;
  }
};

const parseState = (content: string): CueSheetState => {
  const state: CueSheetState = { files: [] };
  let currentFile: CueFile | null = null;
  let currentTrack: ParsedCueTrack | null = null;

  for (const rawLine of content.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const match = rawLine.match(commandPattern);
    if (!match) continue;
    const command = match[1]!.toUpperCase();
    const value = match[2] ?? "";

    if (command === "FILE") {
      currentFile = { path: readToken(value), tracks: [] };
      state.files.push(currentFile);
      if (currentTrack?.index01Frame75 != null) currentTrack = null;
      continue;
    }

    if (command === "TRACK") {
      const number = Number(value.trim().split(/\s+/)[0]);
      if (!currentFile || !Number.isFinite(number)) continue;
      currentTrack = { number };
      continue;
    }

    if (command === "TITLE") {
      const title = readToken(value);
      if (currentTrack) currentTrack.title = title;
      else state.albumTitle = title;
      continue;
    }

    if (command === "PERFORMER") {
      const performer = readToken(value);
      if (currentTrack) currentTrack.performer = performer;
      else state.albumPerformer = performer;
      continue;
    }

    if (command === "SONGWRITER") {
      const composer = readToken(value);
      if (composer) {
        if (currentTrack) currentTrack.composer ??= composer;
        else state.albumComposer ??= composer;
      }
      continue;
    }

    if (command === "CATALOG" && !currentTrack) {
      const catalog = readRestValue(value);
      if (catalog) state.catalogNumber = catalog;
      continue;
    }

    if (command === "ISRC" && currentTrack) {
      const isrc = readRestValue(value);
      if (isrc) currentTrack.isrc = isrc;
      continue;
    }

    if (command === "REM") {
      applyRem(value, state, currentTrack);
      continue;
    }

    if (command === "INDEX" && currentTrack && currentFile) {
      const parts = value.trim().split(/\s+/);
      if (parts[0] !== "01") continue;
      const frame = parseIndexFrame75(parts[1] ?? "");
      if (frame == null || currentTrack.index01Frame75 != null) continue;
      // EAC 可在上一文件写 INDEX 00，直到下一文件的 INDEX 01 才能确定分轨归属。
      currentTrack.index01Frame75 = frame;
      currentFile.tracks.push(currentTrack);
    }
  }

  return state;
};

const resolveCueFileAudioPath = (cuePath: string, fileRef: string): string =>
  path.resolve(path.dirname(cuePath), fileRef.replace(/\\/g, "/"));

export const getCueAudioPaths = (content: string, cuePath: string): string[] => {
  const state = parseState(content);
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const file of state.files) {
    if (!file.path) continue;
    const resolved = resolveCueFileAudioPath(cuePath, file.path);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      paths.push(resolved);
    }
  }
  return paths;
};

export const getCueAudioPath = (content: string, cuePath: string): string | null => {
  const paths = getCueAudioPaths(content, cuePath);
  return paths.length === 1 ? paths[0]! : null;
};

export const inspectCueSheet = (content: string, cuePath: string): CueSheetInspection | null => {
  const state = parseState(content);
  if (state.files.length === 0) return null;
  const audioPaths = getCueAudioPaths(content, cuePath);
  if (audioPaths.length === 0) return null;
  const indexedTrackCount = state.files.reduce(
    (sum, file) => sum + file.tracks.filter((track) => track.index01Frame75 != null).length,
    0,
  );
  if (indexedTrackCount === 0) return null;
  return {
    audioPath: audioPaths[0]!,
    audioPaths,
    indexedTrackCount,
  };
};

export const parseCueSheet = (
  content: string,
  cuePath: string,
  audioDurationMs: number | ReadonlyMap<string, number>,
): CueTrackInfo[] => {
  const state = parseState(content);
  if (state.files.length === 0) return [];
  if (typeof audioDurationMs === "number" && (state.files.length !== 1 || audioDurationMs <= 0)) {
    return [];
  }

  const album = state.albumTitle
    ? { name: state.albumTitle, artist: state.albumPerformer, year: state.albumYear }
    : undefined;

  const result: CueTrackInfo[] = [];

  for (const file of state.files) {
    if (!file.path) continue;
    const audioPath = resolveCueFileAudioPath(cuePath, file.path);
    const fileDurationMs =
      typeof audioDurationMs === "number" ? audioDurationMs : (audioDurationMs.get(audioPath) ?? 0);
    if (fileDurationMs <= 0) continue;

    const indexedTracks = file.tracks
      .filter((track) => track.index01Frame75 != null)
      .sort((a, b) => (a.index01Frame75 ?? 0) - (b.index01Frame75 ?? 0));

    for (let index = 0; index < indexedTracks.length; index++) {
      const track = indexedTracks[index]!;
      const startFrame75 = track.index01Frame75 ?? 0;
      const nextStartFrame75 = indexedTracks[index + 1]?.index01Frame75;
      const start = cueFrame75ToMs(startFrame75);
      const nextStart =
        nextStartFrame75 == null ? fileDurationMs : cueFrame75ToMs(nextStartFrame75);
      const end = Math.min(fileDurationMs, nextStart);
      if (end <= start) continue;

      const performer = track.performer || state.albumPerformer || "";
      const artists = performer ? parseArtists(performer) : [];
      result.push({
        title: track.title || `${path.basename(cuePath, path.extname(cuePath))} #${track.number}`,
        artists,
        album,
        track: track.number,
        disc: state.discNumber,
        discTotal: state.discTotal,
        discSubtitle: state.discSubtitle,
        composer: track.composer ?? state.albumComposer,
        workTitle: track.workTitle ?? state.workTitle,
        conductor: track.conductor ?? state.conductor,
        ensemble: track.ensemble ?? state.ensemble,
        genre: track.genre ?? state.genre,
        label: state.label,
        catalogNumber: state.catalogNumber,
        recordingDate: track.recordingDate ?? state.recordingDate,
        comment: track.comment ?? state.comment,
        isrc: track.isrc,
        path: toCueTrackPath(cuePath, track.number),
        cuePath,
        cueAudioPath: audioPath,
        cueStartMs: start,
        cueEndMs: end,
        cueStartFrame75: startFrame75,
        cueEndFrame75: nextStartFrame75,
        duration: end - start,
      });
    }
  }

  return result;
};
