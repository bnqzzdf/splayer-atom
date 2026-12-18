import { createHash } from "node:crypto";
import path from "node:path";
import type {
  BoxSetDiscItem,
  BoxSetSource,
  BoxSetSummary,
} from "@shared/types/library";
import { normalizeSearchText } from "./classicalGrouping";

export interface BoxSetCandidateAlbum {
  albumId: string;
  title: string;
  albumDir: string;
  discDir?: string;
  discNumber?: number;
  cover?: string;
  label?: string;
  catalogNumber?: string;
  year?: number;
  trackCount: number;
  durationMs: number;
  composerSummary?: string;
  workCount: number;
  formats: string[];
  hasBooklet?: boolean;
}

export interface BoxSetOverrideRecord {
  targetKey: string;
  action: "include" | "exclude" | "rename";
  title?: string;
  albumIds?: string[];
  updatedAt: number;
}

export interface DetectedBoxSet {
  summary: BoxSetSummary;
  discs: BoxSetDiscItem[];
  targetKey: string;
}

const GENERIC_PARENT_DIR_NAMES = new Set([
  "apple",
  "classical",
  "music",
  "musics",
  "compilations",
  "compilation",
  "various artists",
  "various",
  "va",
  "群星",
  "古典",
  "古典音乐",
  "音乐",
  "合集",
  "flac",
  "dsd",
  "sacd",
  "hi-res",
  "hires",
  "lossless",
  "albums",
  "artists",
  "downloads",
  "library",
  "audio",
  "soundtracks",
  "ost",
  "pop",
  "jazz",
  "rock",
]);

const EXPLICIT_BOX_DIR_PATTERN =
  /(?:\b\d{1,3}\s*(?:CDs?|SACDs?|Discs?)\b|\bBox\s*Set\b|\bComplete\s+(?:RCA|Decca|DG|EMI|Philips|Sony|Warner|Recordings|Works|Edition|Collection)\b|\bCollector'?s?\s+Edition\b|\bAnniversary\b|\b111\s+Years\b|\bBach\s+333\b|\bMozart\s+225\b|\bBeethoven\s+2020\b|套装|全集|大盒装|纪念版)/i;

const SEQUENTIAL_DISC_DIR_PATTERN =
  /^(?:(?:CD|Disc|Disk|Vol\.?|Volume|SACD|DVD|Part|Book)\s*)?0*(\d{1,3})(?:\s*[-–—._)\s]|$)/i;

const SERIES_PREFIX_CUE_PATTERN =
  /(?:\b(?:19|20)\d{2}\b|\b225\b|\b333\b|\b111\b|\bComplete\s+(?:Edition|Recordings|Works|Collection|Cycle)\b|\bCollector'?s?\s+Edition\b|\bAnniversary\s+Edition\b|全集|套装|纪念版|大盒装)/i;

const SERIES_SUFFIX_CUE_PATTERN =
  /(?:\bComplete\s+(?:Recordings|Collection|Works|Edition|RCA|Decca|DG|EMI|Philips)\b|\bCollector'?s?\s+Edition\b|\bAnniversary\s+Edition\b|\bBox\s*Set\b|录音全集|全集|套装)/i;

const STRIPPABLE_CONTAINER_DIR_NAMES = new Set([
  "flac",
  "dsd",
  "sacd",
  "alac",
  "wav",
  "aiff",
  "ape",
  "wv",
  "mp3",
  "aac",
  "audio",
  "music",
  "discs",
  "cds",
  "rips",
  "lossless",
  "hi-res",
  "hires",
]);

const SECTION_RANGE_PREFIX =
  /^\s*[\[(]\s*0*\d{1,3}\s*[-–—~]\s*0*\d{1,3}\s*[\])]\s*[-–—:.]?\s*/;

const cleanSectionTitle = (rawName: string): string => {
  const trimmed = rawName.trim();
  const cleaned = trimmed.replace(SECTION_RANGE_PREFIX, "").trim();
  return cleaned.length >= 2 ? cleaned : trimmed;
};

const normalizeDirPath = (dir: string): string => {
  const trimmed = dir.trim();
  if (!trimmed) return "";
  return path.resolve(trimmed);
};

export const makeBoxSetDirKey = (rootDir: string): string => `dir:${normalizeDirPath(rootDir)}`;

export const makeBoxSetId = (targetKey: string): string =>
  `box_${createHash("sha256").update(targetKey).digest("hex").slice(0, 16)}`;

export const extractLeadingDiscOrder = (
  text: string | undefined,
): { order: number; label: string } | null => {
  if (!text) return null;
  const trimmed = text.trim();
  const match = SEQUENTIAL_DISC_DIR_PATTERN.exec(trimmed);
  if (!match) return null;
  const order = Number(match[1]);
  if (!Number.isInteger(order) || order <= 0 || order > 999) return null;
  const prefixMatch = /^(?:CD|Disc|Disk|Vol\.?|Volume|SACD|DVD|Part|Book)\s*0*\d{1,3}/i.exec(trimmed);
  const label = prefixMatch ? prefixMatch[0].replace(/\s+/g, " ").trim() : `CD ${order}`;
  return { order, label };
};

// Deliberately excludes No. and Pt. so symphony/movement numbers never pose as box volumes.
const INLINE_VOLUME_PATTERN =
  /(?:^|[\s,:(（\-–—])((?:Vol\.?|Volume|CD|Disc|Disk|SACD|Book)\s*0*(\d{1,3}))(?=$|[\s,:;.)）\-–—])/i;

const extractInlineVolumeOrder = (
  text: string | undefined,
): { order: number; label: string } | null => {
  if (!text) return null;
  const match = INLINE_VOLUME_PATTERN.exec(text.trim());
  if (!match) return null;
  const order = Number(match[2]);
  if (!Number.isInteger(order) || order <= 0 || order > 999) return null;
  return { order, label: match[1]!.replace(/\s+/g, " ").trim() };
};

const extractSeriesCandidate = (
  albumTitle: string,
): { seriesKey: string; title: string; leadWord?: string } | null => {
  const trimmed = albumTitle.trim();
  if (!trimmed) return null;

  const parenMatch = /\(([^()]{8,})\)\s*$/.exec(trimmed);
  if (parenMatch) {
    const inner = parenMatch[1]!.trim();
    if (SERIES_SUFFIX_CUE_PATTERN.test(inner)) {
      const base = trimmed.slice(0, parenMatch.index).trim();
      const firstWord = /^([A-Za-z\u4e00-\u9fff]{3,})/.exec(base)?.[1];
      const norm = normalizeSearchText(inner);
      if (norm) {
        return { seriesKey: `suffix:${norm}`, title: inner, leadWord: firstWord };
      }
    }
  }

  const delimMatch = /^(.+?)\s*(?:–|—|\s-\s|:\s)\s*(.+)$/.exec(trimmed);
  if (delimMatch) {
    const prefix = delimMatch[1]!.trim();
    const rest = delimMatch[2]!.trim();
    if (
      prefix.length >= 6 &&
      rest.length >= 2 &&
      /[A-Za-z\u4e00-\u9fff]{2,}/.test(prefix) &&
      SERIES_PREFIX_CUE_PATTERN.test(prefix)
    ) {
      const norm = normalizeSearchText(prefix);
      if (norm) return { seriesKey: `prefix:${norm}`, title: prefix };
    }
  }

  return null;
};

const isUnderRoot = (candidate: string, root: string): boolean => {
  if (!candidate || !root) return false;
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

const commonParentDir = (dirs: string[]): string => {
  const clean = dirs.map(normalizeDirPath).filter(Boolean);
  if (clean.length === 0) return "";
  let current = clean[0]!;
  for (let i = 1; i < clean.length; i++) {
    const target = clean[i]!;
    while (current && !isUnderRoot(target, current)) {
      const next = path.dirname(current);
      if (next === current) return "";
      current = next;
    }
  }
  return current;
};

const mostFrequent = (values: Array<string | undefined>): string | undefined => {
  const counts = new Map<string, number>();
  for (const value of values) {
    const clean = value?.trim();
    if (!clean) continue;
    counts.set(clean, (counts.get(clean) ?? 0) + 1);
  }
  let best: string | undefined;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
};

const computeYearRange = (years: number[]): string | undefined => {
  if (years.length === 0) return undefined;
  const min = Math.min(...years);
  const max = Math.max(...years);
  return min === max ? String(min) : `${min}–${max}`;
};

const buildDetectedBoxSet = (
  targetKey: string,
  rootDir: string,
  title: string,
  source: BoxSetSource,
  members: BoxSetCandidateAlbum[],
  renameTitle?: string,
): DetectedBoxSet => {
  const finalTitle = renameTitle?.trim() || title.trim();
  const id = makeBoxSetId(targetKey);
  const normalizedRootDir = rootDir ? normalizeDirPath(rootDir) : "";
  const isDirAnchored =
    targetKey.startsWith("dir:") &&
    Boolean(normalizedRootDir) &&
    !GENERIC_PARENT_DIR_NAMES.has(path.basename(normalizedRootDir).toLowerCase());

  const withDiscNums = members.filter(
    (m) => typeof m.discNumber === "number" && Number.isInteger(m.discNumber) && m.discNumber > 0,
  );
  const distinctDiscNums = new Set(withDiscNums.map((m) => m.discNumber!));
  const hasDistinctDiscNumbers =
    withDiscNums.length >= Math.ceil(members.length * 0.5) &&
    distinctDiscNums.size >= 2 &&
    distinctDiscNums.size >= Math.ceil(withDiscNums.length * 0.75);

  const inlineOrders = members.map((m) => extractInlineVolumeOrder(m.title));
  const validInline = inlineOrders.filter((p): p is { order: number; label: string } => p !== null);
  const distinctInlineOrders = new Set(validInline.map((p) => p.order));
  const hasDistinctInlineVolumes =
    validInline.length >= Math.ceil(members.length * 0.5) &&
    distinctInlineOrders.size >= 2 &&
    distinctInlineOrders.size >= Math.ceil(validInline.length * 0.75);

  const annotated = members.map((album, index) => {
    const physicalDir = normalizeDirPath(album.discDir || album.albumDir);
    const relPath =
      normalizedRootDir && physicalDir && isUnderRoot(physicalDir, normalizedRootDir)
        ? path.relative(normalizedRootDir, physicalDir).replace(/\\/g, "/")
        : physicalDir;
    const physicalDirBase = physicalDir ? path.basename(physicalDir) : undefined;
    const albumDirBase = album.albumDir ? path.basename(album.albumDir) : undefined;
    const parsed =
      extractLeadingDiscOrder(physicalDirBase) ??
      (hasDistinctDiscNumbers && album.discNumber && album.discNumber > 0
        ? { order: album.discNumber, label: `CD ${album.discNumber}` }
        : null) ??
      extractLeadingDiscOrder(albumDirBase) ??
      extractLeadingDiscOrder(album.title) ??
      (hasDistinctInlineVolumes ? inlineOrders[index]! : null);
    return {
      album,
      relPath,
      dirName: physicalDirBase ?? albumDirBase,
      parsed,
    };
  });

  annotated.sort((a, b) => {
    const orderA = a.parsed?.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.parsed?.order ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    if (isDirAnchored) {
      const relCmp = a.relPath.localeCompare(b.relPath, undefined, { numeric: true });
      if (relCmp !== 0) return relCmp;
      const dirCmp = (a.dirName ?? "").localeCompare(b.dirName ?? "", undefined, { numeric: true });
      if (dirCmp !== 0) return dirCmp;
      return a.album.title.localeCompare(b.album.title, undefined, { numeric: true });
    }
    const titleCmp = a.album.title.localeCompare(b.album.title, undefined, { numeric: true });
    if (titleCmp !== 0) return titleCmp;
    return (a.dirName ?? "").localeCompare(b.dirName ?? "", undefined, { numeric: true });
  });

  const segmentLists = annotated.map((item) =>
    normalizedRootDir && item.relPath ? item.relPath.split("/").filter(Boolean) : [],
  );
  const nonEmptyLists = segmentLists.filter((segs) => segs.length > 0);
  if (
    nonEmptyLists.length > 0 &&
    nonEmptyLists.every((segs) => segs.length >= 2) &&
    new Set(nonEmptyLists.map((segs) => segs[0]!.toLowerCase())).size === 1 &&
    STRIPPABLE_CONTAINER_DIR_NAMES.has(nonEmptyLists[0]![0]!.toLowerCase())
  ) {
    for (const segs of segmentLists) segs.shift();
  }

  const rawSections = segmentLists.map((segs) => (segs.length >= 2 ? segs[0]!.trim() : ""));
  const distinctSections = new Set(rawSections.filter(Boolean));
  const coveredCount = rawSections.filter(Boolean).length;
  const useSections =
    isDirAnchored &&
    distinctSections.size >= 2 &&
    coveredCount >= Math.ceil(annotated.length * 0.5);

  const sectionOrderMap = new Map<string, number>();
  if (useSections) {
    for (const raw of rawSections) {
      if (raw && !sectionOrderMap.has(raw)) {
        sectionOrderMap.set(raw, sectionOrderMap.size + 1);
      }
    }
  }

  const discs: BoxSetDiscItem[] = annotated.map(({ album, dirName, parsed }, idx) => {
    const rawSection = useSections ? rawSections[idx] : "";
    return {
      albumId: album.albumId,
      title: album.title,
      discOrder: parsed?.order ?? idx + 1,
      discLabel: parsed?.label ?? `CD ${idx + 1}`,
      dirName,
      sectionTitle: rawSection ? cleanSectionTitle(rawSection) : undefined,
      sectionOrder: rawSection ? sectionOrderMap.get(rawSection) : undefined,
      cover: album.cover,
      year: album.year,
      trackCount: album.trackCount,
      durationMs: album.durationMs,
      composerSummary: album.composerSummary,
      workCount: album.workCount,
      formats: album.formats,
    };
  });

  const years = members.map((m) => m.year).filter((y): y is number => y != null && y > 0);
  const formatSet = new Set<string>();
  const composerCounts = new Map<string, number>();
  for (const m of members) {
    for (const fmt of m.formats) formatSet.add(fmt);
    if (m.composerSummary) {
      for (const comp of m.composerSummary.split(/\s*[,/、]\s*/).filter(Boolean)) {
        composerCounts.set(comp, (composerCounts.get(comp) ?? 0) + m.trackCount);
      }
    }
  }
  const topComposers = [...composerCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([name]) => name);

  const summary: BoxSetSummary = {
    id,
    rootDir,
    title: finalTitle,
    sortTitle: normalizeSearchText(finalTitle) || finalTitle.toLowerCase(),
    cover: discs.find((d) => d.cover)?.cover,
    label: mostFrequent(members.map((m) => m.label)),
    catalogNumber: mostFrequent(members.map((m) => m.catalogNumber)),
    yearRange: computeYearRange(years),
    discCount: discs.length,
    albumCount: members.length,
    trackCount: members.reduce((sum, m) => sum + m.trackCount, 0),
    totalDurationMs: members.reduce((sum, m) => sum + m.durationMs, 0),
    formats: [...formatSet],
    composerSummary: topComposers.length > 0 ? topComposers.join(" / ") : undefined,
    source,
    hasBooklet: members.some((m) => m.hasBooklet),
  };

  return { summary, discs, targetKey };
};

export const detectBoxSets = (
  albums: BoxSetCandidateAlbum[],
  scanRoots: string[],
  overrides: BoxSetOverrideRecord[] = [],
): DetectedBoxSet[] => {
  if (albums.length === 0) return [];

  const normalizedScanRoots = new Set(scanRoots.map(normalizeDirPath).filter(Boolean));
  const excludedKeys = new Set<string>();
  const excludedAutoAlbumIds = new Set<string>();
  const renameMap = new Map<string, string>();
  const manualIncludes: BoxSetOverrideRecord[] = [];

  for (const override of overrides) {
    if (override.action === "exclude") {
      excludedKeys.add(override.targetKey);
      excludedKeys.add(makeBoxSetId(override.targetKey));
      for (const albumId of override.albumIds ?? []) {
        excludedAutoAlbumIds.add(albumId);
      }
    } else if (override.action === "rename" && override.title?.trim()) {
      renameMap.set(override.targetKey, override.title.trim());
      renameMap.set(makeBoxSetId(override.targetKey), override.title.trim());
    } else if (override.action === "include") {
      manualIncludes.push(override);
    }
  }

  const results: DetectedBoxSet[] = [];
  const claimedAlbumIds = new Set<string>();

  // 1. 手动 include 覆盖优先
  for (const inc of manualIncludes) {
    if (excludedKeys.has(inc.targetKey) || excludedKeys.has(makeBoxSetId(inc.targetKey))) continue;
    let members: BoxSetCandidateAlbum[] = [];
    let rootDir = "";
    let defaultTitle = inc.title?.trim() || "";

    if (inc.targetKey.startsWith("dir:")) {
      rootDir = normalizeDirPath(inc.targetKey.slice(4));
      members = albums.filter(
        (album) =>
          !claimedAlbumIds.has(album.albumId) &&
          isUnderRoot(normalizeDirPath(album.discDir || album.albumDir), rootDir),
      );
      if (!defaultTitle) defaultTitle = path.basename(rootDir) || "Box Set";
    } else if (inc.albumIds && inc.albumIds.length > 0) {
      const idSet = new Set(inc.albumIds);
      members = albums.filter((album) => !claimedAlbumIds.has(album.albumId) && idSet.has(album.albumId));
      rootDir = commonParentDir(members.map((m) => m.discDir || m.albumDir));
      if (!defaultTitle) defaultTitle = members[0]?.title || "Box Set";
    }

    if (members.length === 0) continue;
    for (const m of members) claimedAlbumIds.add(m.albumId);
    const rename = renameMap.get(inc.targetKey) ?? renameMap.get(makeBoxSetId(inc.targetKey));
    results.push(buildDetectedBoxSet(inc.targetKey, rootDir, defaultTitle, "manual", members, rename));
  }

  // 2. Strategy 1 (auto-dir): 同一父目录下 >=3 个独立子专辑目录
  const byParentDir = new Map<string, BoxSetCandidateAlbum[]>();
  for (const album of albums) {
    if (claimedAlbumIds.has(album.albumId) || excludedAutoAlbumIds.has(album.albumId) || !album.albumDir) {
      continue;
    }
    const normAlbumDir = normalizeDirPath(album.albumDir);
    const parentDir = path.dirname(normAlbumDir);
    if (!parentDir || parentDir === normAlbumDir) continue;
    if (normalizedScanRoots.has(parentDir)) continue;
    const list = byParentDir.get(parentDir) ?? [];
    list.push(album);
    byParentDir.set(parentDir, list);
  }

  for (const [parentDir, members] of byParentDir) {
    const distinctChildDirs = new Set(members.map((m) => normalizeDirPath(m.albumDir)));
    if (distinctChildDirs.size < 3 || members.length < 3) continue;

    const parentName = path.basename(parentDir).trim();
    if (!parentName || GENERIC_PARENT_DIR_NAMES.has(parentName.toLowerCase())) continue;

    const targetKey = makeBoxSetDirKey(parentDir);
    const boxId = makeBoxSetId(targetKey);
    if (excludedKeys.has(targetKey) || excludedKeys.has(boxId)) continue;

    const hasExplicitDirCue = EXPLICIT_BOX_DIR_PATTERN.test(parentName);
    let numberedChildCount = 0;
    for (const childDir of distinctChildDirs) {
      if (extractLeadingDiscOrder(path.basename(childDir))) numberedChildCount++;
    }
    const sequentialRatio = numberedChildCount / distinctChildDirs.size;
    if (!hasExplicitDirCue && sequentialRatio < 0.75) continue;

    for (const m of members) claimedAlbumIds.add(m.albumId);
    const rename = renameMap.get(targetKey) ?? renameMap.get(boxId);
    results.push(buildDetectedBoxSet(targetKey, parentDir, parentName, "auto-dir", members, rename));
  }

  // 3. Strategy 2 (auto-series): 标题前缀/后缀共享显式多卷版号（>=3 张专辑）
  const bySeries = new Map<
    string,
    { title: string; leadWords: Set<string>; members: BoxSetCandidateAlbum[] }
  >();
  for (const album of albums) {
    if (claimedAlbumIds.has(album.albumId) || excludedAutoAlbumIds.has(album.albumId)) continue;
    const series = extractSeriesCandidate(album.title);
    if (!series) continue;
    const bucket = bySeries.get(series.seriesKey) ?? {
      title: series.title,
      leadWords: new Set<string>(),
      members: [],
    };
    if (series.leadWord) bucket.leadWords.add(series.leadWord);
    bucket.members.push(album);
    bySeries.set(series.seriesKey, bucket);
  }

  for (const [seriesKey, bucket] of bySeries) {
    if (bucket.members.length < 3) continue;
    const targetKey = `series:${seriesKey}`;
    const boxId = makeBoxSetId(targetKey);
    if (excludedKeys.has(targetKey) || excludedKeys.has(boxId)) continue;

    let displayTitle = bucket.title;
    if (seriesKey.startsWith("suffix:") && bucket.leadWords.size === 1) {
      const lead = [...bucket.leadWords][0]!;
      if (!displayTitle.toLowerCase().includes(lead.toLowerCase())) {
        displayTitle = `${lead} — ${displayTitle}`;
      }
    }
    const rootDir = commonParentDir(bucket.members.map((m) => m.albumDir));
    for (const m of bucket.members) claimedAlbumIds.add(m.albumId);
    const rename = renameMap.get(targetKey) ?? renameMap.get(boxId);
    results.push(
      buildDetectedBoxSet(targetKey, rootDir, displayTitle, "auto-series", bucket.members, rename),
    );
  }

  results.sort((a, b) => a.summary.sortTitle.localeCompare(b.summary.sortTitle));
  return results;
};
