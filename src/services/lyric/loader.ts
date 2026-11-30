
import type { Track, TrackDetail } from "@shared/types/player";
import type { LyricData } from "@shared/types/lyrics";
import { isPlatform } from "@shared/types/platform";
import { bestExternalIndex } from "@/utils/lyric/parse";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { DEFAULT_LYRIC_FORMAT_ORDER } from "@/types/settings";
import {
  embeddedLyricFromDetail,
  isBetterFormat,
  isPluginLyricPreferred,
  resolveLocalRepoLyric,
  resolveOnlineByPreference,
  resolvePluginLyric,
  resolveStreamingByPreference,
  resolveTTMLOverlay,
  type LocalLyric,
  type OnlineResult,
  type ResolvedLyric,
} from "@/services/lyric/resolve";
import { consumePreloadedLyric } from "@/services/lyric/preload";
import { playerClient } from "@/core/playerClient";

let currentToken = 0;

let competitiveCommitToken = 0;

type CandidateMode = "provisional" | "competitive" | "preference";

const onlineCandidateMode = (source: NonNullable<LyricData>): CandidateMode => {
  const preference = useSettingsStore().lyric.lyricSourcePreference;
  if (preference === "auto" || preference === "self") return "competitive";
  return source.source === "online" && source.platform === preference
    ? "preference"
    : "competitive";
};

const isCurrentTrack = (token: number, track: Track): boolean => {
  if (token !== currentToken) return false;
  const current = useMediaStore().track;
  if (!current || current.source !== track.source || current.id !== track.id) return false;
  if (track.source !== "streaming") return true;
  return (current.serverId ?? "") === (track.serverId ?? "");
};

const readLocal = async (
  detail: TrackDetail,
): Promise<{ source: NonNullable<LyricData>; content: string } | null> => {
  const order = useSettingsStore().lyric.lyricFormatOrder ?? DEFAULT_LYRIC_FORMAT_ORDER;
  const idx = bestExternalIndex(detail.externalLyrics, order);
  if (idx !== -1) {
    const ext = detail.externalLyrics[idx];
    const result = await playerClient.readLyricFile(ext.path);
    if (!result.success || result.data == null) return null;
    return { source: { source: "external", format: ext.format }, content: result.data };
  }
  return embeddedLyricFromDetail(detail);
};

const commitCandidate = (
  token: number,
  track: Track,
  resolved: ResolvedLyric,
  mode: CandidateMode,
): boolean => {
  if (!isCurrentTrack(token, track)) return false;
  const media = useMediaStore();
  const currentFormat = media.activeLyric?.format ?? null;
  const mayFollowPreference = mode === "preference" && competitiveCommitToken !== token;
  if (currentFormat && !isBetterFormat(resolved.source.format, currentFormat)) {
    if (!mayFollowPreference) return false;
  }
  const accepted = media.setLyric(resolved.source, resolved.input);
  if (accepted && mode !== "provisional") competitiveCommitToken = token;
  return accepted;
};

const commitLocal = (
  token: number,
  track: Track,
  local: LocalLyric,
  mode: CandidateMode = "provisional",
): boolean =>
  commitCandidate(token, track, { source: local.source, input: { content: local.content } }, mode);

const finishWithoutLyric = (token: number, track: Track): void => {
  if (!isCurrentTrack(token, track)) return;
  const media = useMediaStore();
  if (media.parsedLyric.length === 0) media.setLyric(null, null);
};

const finishNormalSources = (token: number, track: Track): void => {
  if (!isPluginLyricPreferred()) finishWithoutLyric(token, track);
};

const scheduleTTMLUpgrade = (token: number, track: Track, online: OnlineResult): void => {
  void resolveTTMLOverlay(track, online)
    .then((ttml) => {
      if (ttml) commitCandidate(token, track, ttml, "competitive");
    })
    .catch((err) => console.warn("[lyricLoader] TTML 歌词升级失败:", err));
};

const scheduleResolvedTTMLUpgrade = (
  token: number,
  track: Track,
  resolved: ResolvedLyric,
): void => {
  if (
    resolved.source.source !== "online" ||
    !resolved.source.platform ||
    resolved.source.format === "ttml"
  ) {
    return;
  }
  scheduleTTMLUpgrade(token, track, {
    source: {
      source: "online",
      format: resolved.source.format,
      platform: resolved.source.platform,
    },
    input: resolved.input,
  });
};

const applyOnline = (
  token: number,
  track: Track,
  online: OnlineResult,
  fallbackLocal: LocalLyric | null,
): void => {
  const mode = onlineCandidateMode(online.source);
  const accepted = commitCandidate(
    token,
    track,
    { source: online.source, input: online.input },
    mode,
  );
  if (!accepted && useMediaStore().parsedLyric.length === 0 && fallbackLocal) {
    commitLocal(token, track, fallbackLocal, mode);
  }
  scheduleTTMLUpgrade(token, track, online);
  if (useMediaStore().parsedLyric.length === 0) finishNormalSources(token, track);
};

const tryLocalRepo = async (token: number, track: Track): Promise<boolean> => {
  const resolved = await resolveLocalRepoLyric(track);
  if (!isCurrentTrack(token, track)) return false;
  return resolved ? commitCandidate(token, track, resolved, "preference") : false;
};

const tryPluginFallback = async (token: number, track: Track): Promise<boolean> => {
  if (isPluginLyricPreferred()) return false;
  const resolved = await resolvePluginLyric(track);
  if (!isCurrentTrack(token, track)) return false;
  return resolved ? commitCandidate(token, track, resolved, "competitive") : false;
};

const withPluginPrefer = async (
  token: number,
  track: Track,
  run: () => Promise<void>,
): Promise<void> => {
  if (!isPluginLyricPreferred()) {
    await run();
    return;
  }
  const pluginTask = resolvePluginLyric(track)
    .then((plugin) => {
      if (plugin) commitCandidate(token, track, plugin, "competitive");
    })
    .catch((err) => console.warn("[lyricLoader] 插件歌词加载失败:", err));
  let runError: unknown;
  try {
    await run();
  } catch (err) {
    runError = err;
  }
  await pluginTask;
  if (runError) throw runError;
  finishWithoutLyric(token, track);
};

const loadStreamingLyric = (
  token: number,
  track: Track,
  detail: TrackDetail | null,
): Promise<void> =>
  withPluginPrefer(token, track, async () => {
    const resolved = await resolveStreamingByPreference(track, () => token === currentToken);
    if (!isCurrentTrack(token, track)) return;
    const embeddedFallback = embeddedLyricFromDetail(detail);
    if (resolved) {
      const accepted = commitCandidate(
        token,
        track,
        resolved,
        onlineCandidateMode(resolved.source),
      );
      scheduleResolvedTTMLUpgrade(token, track, resolved);
      if (accepted) return;
    }
    if (!isCurrentTrack(token, track)) return;
    if (await tryPluginFallback(token, track)) return;
    if (embeddedFallback) {
      commitLocal(token, track, embeddedFallback);
    } else {
      finishNormalSources(token, track);
    }
  });

const loadPlatformLyric = (token: number, track: Track): Promise<void> =>
  withPluginPrefer(token, track, async () => {
    const online = await resolveOnlineByPreference(track, {
      hasLocal: false,
      localFormat: null,
      shouldContinue: () => token === currentToken,
    });
    if (!isCurrentTrack(token, track)) return;
    if (online) {
      applyOnline(token, track, online, null);
    } else if (!(await tryPluginFallback(token, track))) {
      finishNormalSources(token, track);
    }
  });

export const beginLoad = (): number => {
  currentToken++;
  useMediaStore().resetLyricState();
  return currentToken;
};

export const loadForTrack = async (detail: TrackDetail | null): Promise<void> => {
  const token = beginLoad();
  let requestedTrack: Track | null = null;
  try {
    const media = useMediaStore();
    const track = media.track;
    requestedTrack = track;
    if (!track) {
      if (token === currentToken) media.setLyric(null, null);
      return;
    }
    const preloaded = await consumePreloadedLyric(track);
    if (!isCurrentTrack(token, track)) return;
    if (preloaded.hit) {
      const accepted = commitCandidate(token, track, preloaded.lyric, "competitive");
      scheduleResolvedTTMLUpgrade(token, track, preloaded.lyric);
      if (accepted) return;
    }
    if (await tryLocalRepo(token, track)) return;
    if (!isCurrentTrack(token, track)) return;
    if (isPlatform(track.source)) {
      await loadPlatformLyric(token, track);
      return;
    }
    if (track.source === "streaming") {
      await loadStreamingLyric(token, track, detail);
      return;
    }
    const local = detail ? await readLocal(detail) : null;
    if (!isCurrentTrack(token, track)) return;
    if (local) commitLocal(token, track, local);
    const hasUsableLocal = !!local && media.parsedLyric.length > 0;
    const localFormat = local?.source.format ?? null;

    await withPluginPrefer(token, track, async () => {
      const online = await resolveOnlineByPreference(track, {
        hasLocal: hasUsableLocal,
        localFormat,
        onCandidate: (result) =>
          commitCandidate(
            token,
            track,
            { source: result.source, input: result.input },
            "competitive",
          ),
        shouldContinue: () => token === currentToken,
      });
      if (!isCurrentTrack(token, track)) return;
      if (online && (await tryLocalRepo(token, track))) return;
      if (online) {
        applyOnline(token, track, online, local);
      } else if (!hasUsableLocal && !(await tryPluginFallback(token, track))) {
        finishNormalSources(token, track);
      }
    });
  } catch (err) {
    console.error("[lyricLoader] loadForTrack failed:", err);
    if (requestedTrack) finishWithoutLyric(token, requestedTrack);
  }
};

const refreshPreference = async (): Promise<void> => {
  currentToken++;
  const token = currentToken;
  const media = useMediaStore();
  const track = media.track;
  if (!track) return;
  try {
    if (await tryLocalRepo(token, track)) return;
    if (!isCurrentTrack(token, track)) return;
    if (track.source === "streaming") {
      await loadStreamingLyric(token, track, media.detail);
      return;
    }
    if (isPlatform(track.source)) {
      await loadPlatformLyric(token, track);
      return;
    }
    const detail = media.detail;
    const local = detail ? await readLocal(detail) : null;
    if (!isCurrentTrack(token, track)) return;
    const localFormat = local?.source.format ?? null;
    const showingOnline = media.activeLyric?.source === "online";

    await withPluginPrefer(token, track, async () => {
      const online = await resolveOnlineByPreference(track, {
        hasLocal: !!local,
        localFormat,
        onCandidate: (result) =>
          commitCandidate(
            token,
            track,
            { source: result.source, input: result.input },
            "competitive",
          ),
        shouldContinue: () => token === currentToken,
      });
      if (!isCurrentTrack(token, track)) return;
      if (online) {
        applyOnline(token, track, online, local);
        return;
      }
      if (!showingOnline) return;
      if (local) commitLocal(token, track, local, "preference");
      else finishNormalSources(token, track);
    });
  } catch (err) {
    console.warn("[lyricLoader] refreshPreference failed:", err);
  }
};

export const watchLyricPreference = (): void => {
  const settings = useSettingsStore();
  watch(
    () => [
      settings.lyric.lyricSourcePreference,
      settings.lyric.smartPreferOnline,
      settings.lyric.preferPluginLyric,
      settings.lyric.detectBackgroundLyrics,
      settings.system.lyric.enableOnlineTTMLLyric,
      settings.system.localLyric.enableLocalTTMLOverride,
      settings.system.localLyric.repoDir,
    ],
    () => {
      void refreshPreference();
    },
  );
};
