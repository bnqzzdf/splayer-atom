import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import {
  deleteTrackOverride,
  getKnownTrackPaths,
  getTracksByIds,
  hasTrackPath,
  rebuildClassicalIndexes,
  saveTrackOverrides,
  upsertTracks,
} from "@main/database";
import { scannedToUpsert } from "@main/services/scanner";
import { getEngine } from "@main/services/engine";
import { fetchBytes } from "@main/utils/fetchBytes";
import { getCoverCacheDir } from "@main/utils/config";
import { libraryLog } from "@main/utils/logger";
import { sacdIsoPathFromVirtual } from "@main/utils/localPhysicalSource";
import type { JsTagWriteRequest } from "@splayer/audio-engine";
import type {
  BatchMetadataEditRequest,
  BatchMetadataEditResult,
  ClassicalMetadataPatch,
} from "@shared/types/library";
import type { TrackTags, TagEditRequest, TagWriteOutcome } from "@shared/types/tagEditor";
import { publishLibraryRevision } from "@main/services/libraryRevision";

const assertKnownLibraryPath = (filePath: string): void => {
  if (!hasTrackPath(filePath)) throw new Error("LIBRARY_FILE_NOT_FOUND");
};
export const readLibraryTags = async (filePath: string): Promise<TrackTags> => {
  assertKnownLibraryPath(filePath);
  return getEngine().readTrackTags(filePath);
};

export const writeLibraryTags = async (edits: TagEditRequest[]): Promise<TagWriteOutcome[]> => {
  const known = getKnownTrackPaths(edits.map((edit) => edit.path));
  if (edits.some((edit) => !known.has(edit.path))) throw new Error("LIBRARY_FILE_NOT_FOUND");

  const requests: JsTagWriteRequest[] = [];
  const replacedCovers = new Set<string>();
  for (const edit of edits) {
    const { coverPath, coverUrl, ...fields } = edit;
    let cover: Buffer | undefined;
    if (coverPath) {
      cover = await fs.readFile(coverPath);
    } else if (coverUrl) {
      cover = (await fetchBytes(coverUrl, { requireImage: true })) ?? undefined;
      if (!cover) libraryLog.warn(`封面下载失败，跳过封面只写文本: ${coverUrl}`);
    }
    if (cover) replacedCovers.add(edit.path);
    requests.push({ ...fields, cover });
  }

  const results = await getEngine().writeTrackTags(requests, getCoverCacheDir());
  const upserts = results
    .filter((result) => result.success && result.track)
    .map((result) => {
      const upsert = scannedToUpsert(result.track!);
      if (upsert.cover && replacedCovers.has(upsert.path)) {
        upsert.cover = `${upsert.cover}?v=${upsert.mtime}`;
      }
      return upsert;
    });
  if (upserts.length > 0) {
    upsertTracks(upserts);
    rebuildClassicalIndexes();
    publishLibraryRevision();
  }

  const tracks = getTracksByIds(upserts.map((upsert) => upsert.id));
  const byPath = new Map(tracks.map((track) => [track.path, track]));
  libraryLog.info(`标签写入完成: ${upserts.length}/${results.length} 成功`);
  return results.map((result) => ({
    path: result.path,
    success: result.success,
    error: result.error ?? undefined,
    track: byPath.get(result.path),
  }));
};

const isWritablePhysicalFile = async (filePath: string): Promise<boolean> => {
  try {
    await fs.access(filePath, fsConstants.W_OK);
    return true;
  } catch {
    return false;
  }
};

const buildNativeWriteRequest = (
  filePath: string,
  patch: ClassicalMetadataPatch,
): JsTagWriteRequest | null => {
  const req: JsTagWriteRequest = { path: filePath };
  let hasWritableField = false;
  if (patch.genre !== undefined) {
    req.genre = patch.genre ?? "";
    hasWritableField = true;
  }
  if (patch.recordingDate !== undefined) {
    const yearMatch = patch.recordingDate?.match(/^(\d{4})/);
    if (yearMatch) {
      req.year = Number(yearMatch[1]);
      hasWritableField = true;
    } else if (patch.recordingDate === null) {
      req.year = 0;
      hasWritableField = true;
    }
  }
  return hasWritableField ? req : null;
};

export const applyTrackMetadataPatches = async (
  entries: ReadonlyArray<{ trackId: string; patch: ClassicalMetadataPatch }>,
  writeBackToFiles = false,
): Promise<BatchMetadataEditResult> => {
  const uniqueIds = [...new Set(entries.map((entry) => entry.trackId).filter(Boolean))];
  const tracks = getTracksByIds(uniqueIds);
  const trackById = new Map(tracks.map((track) => [track.id, track]));

  const validEntries: Array<{ trackId: string; patch: ClassicalMetadataPatch }> = [];
  const errors: Array<{ trackId: string; message: string }> = [];

  for (const entry of entries) {
    if (!trackById.has(entry.trackId)) {
      errors.push({ trackId: entry.trackId, message: "LIBRARY_TRACK_NOT_FOUND" });
      continue;
    }
    validEntries.push(entry);
  }

  const overrideSaved = saveTrackOverrides(validEntries);
  let writtenFiles = 0;
  let skippedReadOnly = 0;

  if (writeBackToFiles) {
    const writableRequests: Array<{ trackId: string; req: JsTagWriteRequest }> = [];
    for (const entry of validEntries) {
      const track = trackById.get(entry.trackId)!;
      const isVirtual = Boolean(track.cuePath || sacdIsoPathFromVirtual(track.path));
      if (isVirtual || !track.path) {
        skippedReadOnly++;
        continue;
      }
      if (!(await isWritablePhysicalFile(track.path))) {
        skippedReadOnly++;
        continue;
      }
      const nativeReq = buildNativeWriteRequest(track.path, entry.patch);
      if (nativeReq) writableRequests.push({ trackId: entry.trackId, req: nativeReq });
    }

    if (writableRequests.length > 0) {
      try {
        const results = await getEngine().writeTrackTags(
          writableRequests.map((item) => item.req),
          getCoverCacheDir(),
        );
        const upserts = [];
        for (let i = 0; i < results.length; i++) {
          const result = results[i]!;
          const target = writableRequests[i]!;
          if (result.success) {
            writtenFiles++;
            if (result.track) upserts.push(scannedToUpsert(result.track));
          } else {
            errors.push({
              trackId: target.trackId,
              message: result.error ?? "TAG_WRITE_FAILED",
            });
          }
        }
        if (upserts.length > 0) upsertTracks(upserts);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        for (const item of writableRequests) {
          errors.push({ trackId: item.trackId, message });
        }
      }
    }
  }

  if (overrideSaved > 0 || writtenFiles > 0) {
    rebuildClassicalIndexes();
    publishLibraryRevision();
  }

  return {
    updatedTracks: validEntries.length,
    overrideSaved,
    writtenFiles,
    skippedReadOnly,
    errors,
  };
};

export const batchEditLibraryMetadata = async (
  request: BatchMetadataEditRequest,
): Promise<BatchMetadataEditResult> => {
  const entries = request.trackIds.map((trackId) => ({ trackId, patch: request.patch }));
  return applyTrackMetadataPatches(entries, request.writeBackToFiles === true);
};

export const resetLibraryMetadataOverride = (trackId: string): boolean => {
  const removed = deleteTrackOverride(trackId);
  if (removed) {
    rebuildClassicalIndexes();
    publishLibraryRevision();
  }
  return removed;
};
