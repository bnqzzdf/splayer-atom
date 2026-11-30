import type { StreamingRuntimeConfig } from "@shared/types/streaming";
import { isDbOpen } from "@main/database";
import {
  deleteStaleLibrary,
  upsertAlbums,
  upsertArtists,
  upsertPlaylists,
  upsertTracks,
} from "@main/database/streaming";
import { streamingLog } from "@main/utils/logger";
import { publishCoreControlEvent } from "@main/services/coreControlEvents";
import type { StreamingAdapter } from "./adapters/types";
import { invalidateStreamingSession, resolveStreamingAdapter } from "./adapters/resolve";
const FIRST_SONG_BATCH_SIZE = 100;
const SONG_BATCH_SIZE = 500;
const runningServers = new Set<string>();
const cancelledServers = new Set<string>();
const syncedServers = new Set<string>();
const pendingServers = new Map<string, StreamingRuntimeConfig>();

/**
 * 通知主窗口重新读取媒体库
 * @param serverId - 服务器 ID
 */
const notifyLibraryUpdated = (serverId: string): void => {
  publishCoreControlEvent({ type: "streamingLibraryUpdated", data: { serverId } });
};

/**
 * 同步一个服务器的完整媒体库
 * @param config - 已鉴权的服务器配置
 * @param adapter - 协议适配器
 * @returns 是否同步成功
 */
const syncServer = async (
  config: StreamingRuntimeConfig,
  adapter: StreamingAdapter,
): Promise<boolean> => {
  const generation = Date.now();
  let songCount = 0;
  let firstBatch = true;
  try {
    let limit = FIRST_SONG_BATCH_SIZE;
    while (true) {
      const songs = await adapter.listSongs(config, {
        offset: songCount,
        limit,
      });
      if (cancelledServers.has(config.id)) return false;
      upsertTracks(config.id, generation, songs);
      songCount += songs.length;
      if (firstBatch) {
        firstBatch = false;
        notifyLibraryUpdated(config.id);
      }
      if (songs.length < limit) break;
      limit = SONG_BATCH_SIZE;
    }

    let albumCount = 0;
    while (true) {
      const albums = await adapter.listAlbums(config, {
        offset: albumCount,
        limit: SONG_BATCH_SIZE,
      });
      if (cancelledServers.has(config.id)) return false;
      upsertAlbums(config.id, generation, albums);
      albumCount += albums.length;
      if (albums.length < SONG_BATCH_SIZE) break;
    }

    const artists = await adapter.listArtists(config);
    if (cancelledServers.has(config.id)) return false;
    upsertArtists(config.id, generation, artists);

    const playlists = await adapter.listPlaylists(config);
    if (cancelledServers.has(config.id)) return false;
    upsertPlaylists(config.id, generation, playlists);

    deleteStaleLibrary(config.id, generation);
    notifyLibraryUpdated(config.id);
    streamingLog.info(
      `${config.type} 媒体库同步完成 [${config.name}]: 歌曲 ${songCount}，专辑 ${albumCount}，歌手 ${artists.length}，歌单 ${playlists.length}`,
    );
    return true;
  } catch (error) {
    if (/HTTP 401|HTTP 403/.test(error instanceof Error ? error.message : String(error))) {
      invalidateStreamingSession(config.id);
    }
    notifyLibraryUpdated(config.id);
    streamingLog.warn(`${config.type} 媒体库同步失败 [${config.name}]:`, error);
    return false;
  }
};

/**
 * 启动后台流媒体同步
 * @param config - 服务器配置
 * @param force - 是否忽略本次应用运行内的成功同步记录
 * @returns 是否启动了新任务
 */
export const queueStreamingSync = (config: StreamingRuntimeConfig, force = false): boolean => {
  if (runningServers.has(config.id)) {
    if (cancelledServers.has(config.id)) pendingServers.set(config.id, config);
    return false;
  }
  if (!force && syncedServers.has(config.id)) return false;
  if (!isDbOpen()) {
    streamingLog.warn(`数据库尚未初始化，跳过流媒体同步 [${config.name}]`);
    return false;
  }
  cancelledServers.delete(config.id);
  runningServers.add(config.id);
  void resolveStreamingAdapter(config)
    .then((resolved) => syncServer(resolved.config, resolved.adapter))
    .then((success) => {
      if (success) syncedServers.add(config.id);
      else syncedServers.delete(config.id);
    })
    .catch((error) => {
      syncedServers.delete(config.id);
      if (cancelledServers.has(config.id)) return;
      notifyLibraryUpdated(config.id);
      streamingLog.warn(`${config.type} 同步登录失败 [${config.name}]:`, error);
    })
    .finally(() => {
      runningServers.delete(config.id);
      cancelledServers.delete(config.id);
      const pending = pendingServers.get(config.id);
      if (pending) {
        pendingServers.delete(config.id);
        queueStreamingSync(pending, true);
      }
    });
  return true;
};

/**
 * 取消指定服务器的后台同步
 * @param serverId - 服务器 ID
 */
export const cancelStreamingSync = (serverId: string): void => {
  if (runningServers.has(serverId)) cancelledServers.add(serverId);
  syncedServers.delete(serverId);
  pendingServers.delete(serverId);
};
