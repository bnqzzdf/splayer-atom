
import type {
  MenuClickReq,
  MenuClickRes,
  MusicLyricReq,
  MusicLyricRes,
  MusicCommentReq,
  MusicCommentRes,
  MusicPicReq,
  MusicPicRes,
  MusicSearchReq,
  MusicSearchRes,
  MusicUrlReq,
  MusicUrlRes,
  PluginAction,
  PluginInvokeMenuArgs,
  PluginResolveUrlArgs,
} from "@shared/types/plugin";
import type { PluginTrackInfoQuery, TrackInfoResult } from "@shared/types/trackInfo";
import { ACTION_TIMEOUTS, PluginErrorCodes } from "@shared/defaults/plugin-api";
import { pluginRegistry, type PluginRuntime } from "./registry";
import { pluginHost } from "./host-process";
import { pluginLog } from "@main/utils/logger";
import { menuLocations, readTrackInfoContext, sanitizeTrackInfoResult } from "./presentation";

let reqSeq = 0;
const nextRequestId = (): string => `r${Date.now().toString(36)}-${++reqSeq}`;

const callOn = <T>(
  rt: PluginRuntime,
  action: PluginAction,
  params: unknown,
  timeoutMs: number,
): Promise<T> => {
  const id = rt.manifest.id;
  if (!pluginHost.isReady(id)) {
    return Promise.reject(
      Object.assign(new Error(`plugin ${id} not ready`), {
        code: PluginErrorCodes.NOT_READY,
      }),
    );
  }
  const requestId = nextRequestId();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      rt.pending.delete(requestId);
      pluginHost.sendCancel(id, requestId);
      reject(
        Object.assign(new Error(`plugin ${id} request timeout`), {
          code: PluginErrorCodes.REQUEST_TIMEOUT,
        }),
      );
    }, timeoutMs);
    rt.pending.set(requestId, {
      resolve: (v) => resolve(v as T),
      reject,
      timer,
    });
    pluginHost.sendCall(id, requestId, action, params);
  });
};

export const resolveUrl = async (args: PluginResolveUrlArgs): Promise<MusicUrlRes> => {
  const rt = pluginRegistry.getRuntime(args.pluginId);
  if (!rt) {
    throw Object.assign(new Error(`plugin ${args.pluginId} not found`), {
      code: PluginErrorCodes.NOT_FOUND,
    });
  }
  if (rt.status.state !== "ready") {
    throw Object.assign(new Error(`plugin ${args.pluginId} not ready`), {
      code: PluginErrorCodes.NOT_READY,
    });
  }
  const params: MusicUrlReq = {
    source: args.source ?? "",
    quality: args.quality ?? "hq",
    musicInfo: args.musicInfo,
  };
  try {
    return await callOn<MusicUrlRes>(rt, "musicUrl", params, ACTION_TIMEOUTS.musicUrl);
  } catch (err) {
    pluginLog.warn("resolveUrl rejected", args.pluginId, (err as Error)?.message);
    throw err;
  }
};

export const invokeMenu = async (args: PluginInvokeMenuArgs): Promise<MenuClickRes> => {
  const rt = pluginRegistry.getRuntime(args.pluginId);
  if (!rt) {
    throw Object.assign(new Error(`plugin ${args.pluginId} not found`), {
      code: PluginErrorCodes.NOT_FOUND,
    });
  }
  if (rt.status.state !== "ready") {
    throw Object.assign(new Error(`plugin ${args.pluginId} not ready`), {
      code: PluginErrorCodes.NOT_READY,
    });
  }
  const item = rt.menus.find((menu) => menu.id === args.menuId);
  if (!rt.enabled || !item || !rt.manifest.grant.includes("ui") ||
      !menuLocations(item, rt.manifest.apiLevel).includes(args.location ?? "trackMenu") ||
      (Array.isArray(item.sources) && !item.sources.includes(args.track.source))) {
    throw Object.assign(new Error("plugin menu unavailable"), { code: PluginErrorCodes.ACTION_UNSUPPORTED });
  }
  const params: MenuClickReq = { menuId: args.menuId, track: args.track, location: args.location };
  return await callOn<MenuClickRes>(rt, "menuClick", params, ACTION_TIMEOUTS.menuClick);
};

export const getPluginTrackInfo = async (args: PluginTrackInfoQuery): Promise<TrackInfoResult> => {
  const rt = pluginRegistry.getRuntime(args.pluginId);
  if (!rt?.enabled || rt.status.state !== "ready" || rt.manifest.apiLevel < 4) return { status: "unavailable" };
  const source = Object.hasOwn(rt.status.sources, args.source) ? rt.status.sources[args.source] : undefined;
  if (!Array.isArray(source?.actions) || !source.actions.includes("trackInfo") ||
      (args.section !== "overview" && (!Array.isArray(source.trackInfoSections) || !source.trackInfoSections.includes("editions")))) return { status: "unavailable" };
  const track = readTrackInfoContext(args.track);
  if (!track) return { status: "unavailable" };
  try {
    return sanitizeTrackInfoResult(await callOn(rt, "trackInfo", {
      source: args.source, section: args.section, track,
    }, ACTION_TIMEOUTS.trackInfo));
  } catch (error) {
    pluginLog.warn("trackInfo failed", args.pluginId, args.source, error instanceof Error ? error.message : String(error));
    return { status: "unavailable" };
  }
};

export const callMusicSearch = (rt: PluginRuntime, req: MusicSearchReq): Promise<MusicSearchRes> =>
  callOn<MusicSearchRes>(rt, "musicSearch", req, ACTION_TIMEOUTS.musicSearch);

export const callMusicLyric = (rt: PluginRuntime, req: MusicLyricReq): Promise<MusicLyricRes> =>
  callOn<MusicLyricRes>(rt, "musicLyric", req, ACTION_TIMEOUTS.musicLyric);

export const callMusicPic = (rt: PluginRuntime, req: MusicPicReq): Promise<MusicPicRes> =>
  callOn<MusicPicRes>(rt, "musicPic", req, ACTION_TIMEOUTS.musicPic);

export const callMusicComment = (
  rt: PluginRuntime,
  req: MusicCommentReq,
): Promise<MusicCommentRes> =>
  callOn<MusicCommentRes>(rt, "musicComment", req, ACTION_TIMEOUTS.musicComment);
