import type { Track } from "@shared/types/player";
import type {
  BatchMetadataEditResult,
  ClassicalMetadataPatch,
  MusicBrainzApplyRequest,
  MusicBrainzIdentifyResponse,
  MusicBrainzReleaseCandidate,
  MusicBrainzTrackDiff,
} from "@shared/types/library";
import { getAlbumTracks, getTrackClassicalMeta } from "@main/database";
import { applyTrackMetadataPatches } from "@main/services/libraryFiles";
import {
  fetchMusicBrainzReleaseDetail,
  searchMusicBrainzReleases,
  type MbRelation,
  type MbReleaseDetail,
  type MbReleaseTrack,
  type MusicBrainzFetch,
} from "@main/apis/musicbrainz";
import { classifyEnsembleHeuristic } from "@main/utils/classicalGrouping";

const MAX_RELEASE_CANDIDATES = 3;

const formatArtistCredit = (
  credits?: Array<{ name?: string; joinphrase?: string; artist?: { name?: string } }>,
): string => {
  if (!credits || credits.length === 0) return "";
  return credits
    .map((credit) => `${credit.name ?? credit.artist?.name ?? ""}${credit.joinphrase ?? ""}`)
    .join("")
    .trim();
};

const extractWorkAndCredits = (
  mbTrack: MbReleaseTrack,
): {
  composer?: string;
  workTitle?: string;
  mbWorkId?: string;
  conductor?: string;
  ensemble?: string;
  performers?: string[];
  recordingDate?: string;
  mbRecordingId?: string;
} => {
  const recording = mbTrack.recording;
  if (!recording) return {};

  const composers = new Set<string>();
  const conductors = new Set<string>();
  const ensembles = new Set<string>();
  const performers = new Set<string>();
  let workTitle: string | undefined;
  let mbWorkId: string | undefined;

  const inspectWorkRelations = (rels?: MbRelation[]): void => {
    for (const rel of rels ?? []) {
      const type = (rel.type ?? "").toLowerCase();
      if (type === "composer" && rel.artist?.name) {
        composers.add(rel.artist.name.trim());
      }
    }
  };

  for (const rel of recording.relations ?? []) {
    const type = (rel.type ?? "").toLowerCase();
    if (type === "performance" && rel.work) {
      if (!workTitle && rel.work.title?.trim()) workTitle = rel.work.title.trim();
      if (!mbWorkId && rel.work.id?.trim()) mbWorkId = rel.work.id.trim();
      inspectWorkRelations(rel.work.relations);
    } else if (type === "conductor" && rel.artist?.name) {
      conductors.add(rel.artist.name.trim());
    } else if ((type === "orchestra" || type === "performing orchestra") && rel.artist?.name) {
      ensembles.add(rel.artist.name.trim());
    } else if ((type === "instrument" || type === "vocal" || type === "performer") && rel.artist?.name) {
      const name = rel.artist.name.trim();
      const attr = rel.attributes?.filter(Boolean).join(", ");
      if (classifyEnsembleHeuristic(name)) {
        ensembles.add(name);
      } else if (attr) {
        performers.add(`${name} (${attr})`);
      } else {
        performers.add(name);
      }
    }
  }

  return {
    composer: composers.size > 0 ? [...composers].join(" / ") : undefined,
    workTitle,
    mbWorkId,
    conductor: conductors.size > 0 ? [...conductors].join(" / ") : undefined,
    ensemble: ensembles.size > 0 ? [...ensembles].join(" / ") : undefined,
    performers: performers.size > 0 ? [...performers] : undefined,
    recordingDate: recording["first-release-date"]?.trim() || undefined,
    mbRecordingId: recording.id?.trim() || undefined,
  };
};

interface FlattenedMbTrack {
  disc: number;
  discSubtitle?: string;
  trackNumber: number;
  title: string;
  durationMs: number;
  raw: MbReleaseTrack;
}

const flattenReleaseTracks = (release: MbReleaseDetail): FlattenedMbTrack[] => {
  const result: FlattenedMbTrack[] = [];
  for (const [mediaIdx, medium] of (release.media ?? []).entries()) {
    const disc = medium.position ?? mediaIdx + 1;
    const discSubtitle = medium.title?.trim() || undefined;
    for (const [trackIdx, mbTrack] of (medium.tracks ?? []).entries()) {
      const trackNumber =
        mbTrack.position ??
        (mbTrack.number ? Number.parseInt(mbTrack.number, 10) || trackIdx + 1 : trackIdx + 1);
      const title = mbTrack.title?.trim() || mbTrack.recording?.title?.trim() || "";
      const durationMs = mbTrack.length ?? mbTrack.recording?.length ?? 0;
      result.push({ disc, discSubtitle, trackNumber, title, durationMs, raw: mbTrack });
    }
  }
  return result;
};

const matchLocalToMbTracks = (
  localTracks: Track[],
  mbTracks: FlattenedMbTrack[],
): Array<{ local: Track; mb: FlattenedMbTrack }> => {
  const pairs: Array<{ local: Track; mb: FlattenedMbTrack }> = [];
  const usedMb = new Set<number>();

  for (const local of localTracks) {
    const disc = local.disc ?? 1;
    const trackNum = local.track;

    let bestIndex = -1;
    let bestScore = -1;

    for (let i = 0; i < mbTracks.length; i++) {
      if (usedMb.has(i)) continue;
      const mb = mbTracks[i]!;
      let score = 0;
      if (mb.disc === disc && trackNum != null && mb.trackNumber === trackNum) score += 100;
      else if (trackNum != null && mb.trackNumber === trackNum) score += 40;

      if (local.duration > 0 && mb.durationMs > 0) {
        const diffSec = Math.abs(local.duration - mb.durationMs) / 1000;
        if (diffSec <= 3) score += 30;
        else if (diffSec <= 10) score += 15;
        else if (diffSec <= 30) score += 5;
      }

      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }

    if (bestIndex >= 0 && bestScore >= 40) {
      usedMb.add(bestIndex);
      pairs.push({ local, mb: mbTracks[bestIndex]! });
    }
  }

  return pairs;
};

const buildCandidate = (
  detail: MbReleaseDetail,
  searchScore: number,
  localTracks: Track[],
): MusicBrainzReleaseCandidate => {
  const mbTracks = flattenReleaseTracks(detail);
  const labelInfo = detail["label-info"]?.find((item) => item.label?.name || item["catalog-number"]);
  const label = labelInfo?.label?.name?.trim() || undefined;
  const catalogNumber = labelInfo?.["catalog-number"]?.trim() || undefined;

  const matched = matchLocalToMbTracks(localTracks, mbTracks);
  const trackDiffs: MusicBrainzTrackDiff[] = matched.map(({ local, mb }) => {
    const extracted = extractWorkAndCredits(mb.raw);
    const meta = getTrackClassicalMeta(local.id);

    const current: Partial<ClassicalMetadataPatch> = {
      composer: local.composer,
      workTitle: local.workTitle,
      conductor: local.conductor,
      ensemble: local.ensemble,
      performers: meta?.performers.length ? meta.performers : undefined,
      discSubtitle: local.discSubtitle,
      label: local.label,
      catalogNumber: local.catalogNumber,
      recordingDate: local.recordingDate,
      mbWorkId: meta?.mbWorkId,
      mbRecordingId: meta?.mbRecordingId,
      mbReleaseId: meta?.mbReleaseId,
    };

    const proposed: ClassicalMetadataPatch = {
      mbReleaseId: detail.id,
    };
    if (extracted.composer) proposed.composer = extracted.composer;
    if (extracted.workTitle) proposed.workTitle = extracted.workTitle;
    if (extracted.conductor) proposed.conductor = extracted.conductor;
    if (extracted.ensemble) proposed.ensemble = extracted.ensemble;
    if (extracted.performers) proposed.performers = extracted.performers;
    if (mb.discSubtitle) proposed.discSubtitle = mb.discSubtitle;
    if (label) proposed.label = label;
    if (catalogNumber) proposed.catalogNumber = catalogNumber;
    if (extracted.recordingDate ?? detail.date) {
      proposed.recordingDate = extracted.recordingDate ?? detail.date;
    }
    if (extracted.mbWorkId) proposed.mbWorkId = extracted.mbWorkId;
    if (extracted.mbRecordingId) proposed.mbRecordingId = extracted.mbRecordingId;

    return {
      trackId: local.id,
      trackTitle: local.title,
      disc: local.disc ?? 1,
      trackNumber: local.track ?? mb.trackNumber,
      current,
      proposed,
    };
  });

  const matchRatio = localTracks.length > 0 ? matched.length / localTracks.length : 0;
  const combinedScore = Math.min(100, Math.round(searchScore * 0.6 + matchRatio * 40));

  return {
    mbReleaseId: detail.id,
    title: detail.title,
    artistCredit: formatArtistCredit(detail["artist-credit"]),
    date: detail.date?.trim() || undefined,
    label,
    catalogNumber,
    country: detail.country?.trim() || undefined,
    trackCount: mbTracks.length,
    score: combinedScore,
    trackDiffs,
  };
};

export const identifyAlbumWithMusicBrainz = async (
  albumId: string,
  albumName?: string,
  options: { fetchImpl?: MusicBrainzFetch } = {},
): Promise<MusicBrainzIdentifyResponse> => {
  const tracks = getAlbumTracks(albumId, albumName);
  const resolvedName = albumName?.trim() || tracks[0]?.album?.name?.trim() || "";
  if (tracks.length === 0 || !resolvedName) {
    return { albumId, albumName: resolvedName, candidates: [] };
  }

  const primaryArtist =
    tracks.find((t) => t.composer?.trim())?.composer?.trim() ??
    tracks[0]?.album?.artist?.trim() ??
    tracks[0]?.artists[0]?.name?.trim();

  const hits = await searchMusicBrainzReleases(
    {
      title: resolvedName,
      artist: primaryArtist,
      trackCount: tracks.length,
      limit: MAX_RELEASE_CANDIDATES,
    },
    options.fetchImpl,
  );

  const candidates: MusicBrainzReleaseCandidate[] = [];
  for (const hit of hits.slice(0, MAX_RELEASE_CANDIDATES)) {
    const detail = await fetchMusicBrainzReleaseDetail(hit.id, options.fetchImpl);
    if (!detail) continue;
    candidates.push(buildCandidate(detail, hit.score ?? 80, tracks));
  }

  candidates.sort((a, b) => b.score - a.score || b.trackDiffs.length - a.trackDiffs.length);
  return {
    albumId: tracks[0]?.album?.id ?? albumId,
    albumName: resolvedName,
    candidates,
  };
};

export const applyMusicBrainzIdentification = async (
  _albumId: string,
  request: MusicBrainzApplyRequest,
): Promise<BatchMetadataEditResult> => {
  const entries = request.trackPatches.map((item) => ({
    trackId: item.trackId,
    patch: {
      ...item.patch,
      mbReleaseId: item.patch.mbReleaseId ?? request.mbReleaseId,
    },
  }));
  return applyTrackMetadataPatches(entries, request.writeBackToFiles === true);
};
