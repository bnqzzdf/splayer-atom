import type { Ref } from "vue";
import type { PlaybackContext, Track } from "@shared/types/player";
import type { PluginMenuLocation } from "@shared/types/plugin";
import type { QualityLevel } from "@/utils/quality";
import type { CollectionType } from "@/types/collection";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { createControlAction as action, type ControlAction } from "@/actions/model";
import { controlActionsToMenuItems } from "@/actions/menu";
import * as player from "@/core/player";
import { useSettingsStore } from "@/stores/settings";
import { usePluginsStore } from "@/stores/plugins";
import { useStatusStore } from "@/stores/status";
import { useCopyText } from "@/composables/useCopyText";
import { toast } from "@/composables/useToast";
import { buildDownloadQualityItems } from "@/composables/useDownload";
import { getTrackShareUrl } from "@/utils/format/shareUrl";
import { openExternal } from "@/utils/url";
import { pluginClient } from "@/core/pluginClient";
import { folderBrowserClient } from "@/core/folderBrowserClient";
import IconPlay from "~icons/lucide/play";
import IconListEnd from "~icons/lucide/list-end";
import IconListMusic from "~icons/lucide/list-music";
import IconListPlus from "~icons/lucide/list-plus";
import IconSquarePen from "~icons/lucide/square-pen";
import IconDownload from "~icons/lucide/download";
import IconCopy from "~icons/lucide/copy";
import IconListMinus from "~icons/lucide/list-minus";
import IconCloudOff from "~icons/lucide/cloud-off";
import IconSearch from "~icons/lucide/search";
import IconMessageCircle from "~icons/lucide/message-circle";
import IconMoreHorizontal from "~icons/lucide/more-horizontal";
import IconPuzzle from "~icons/lucide/puzzle";
import IconFolderOpen from "~icons/lucide/folder-open";

export interface TrackMenuOptions {
  collectionType?: CollectionType;
  canRemove?: boolean;
  hidePlayActions?: boolean;
  playbackContext?: Ref<PlaybackContext | undefined>;
  onAddToPlaylist?: (track: Track) => void;
  onRemove?: (track: Track) => void;
  onEditTags?: (track: Track) => void;
  onDownload?: (track: Track, quality?: QualityLevel) => void;
  onRemoveFromCloud?: (track: Track) => void;
}

export const useTrackMenu = (
  track: Ref<Track | null | undefined>,
  options: TrackMenuOptions = {},
) => {
  const { t } = useI18n();
  const router = useRouter();
  const status = useStatusStore();
  const settings = useSettingsStore();
  const plugins = usePluginsStore();
  const { copy } = useCopyText();
  const isPlaylist = options.collectionType === "playlist";
  const isCloudView = options.collectionType === "cloud";
  const showPlay = !options.hidePlayActions;
  const canRemove = options.canRemove !== false;

  const pluginActionsAt = (location: PluginMenuLocation): ControlAction[] => {
    const source = track.value?.source;
    if (!source) return [];
    return plugins.menuContributions.flatMap((group) => {
      const children = group.menus
        .filter((menu) => (menu.locations ?? ["trackMenu"]).includes(location) &&
          (!menu.sources || menu.sources.includes(source)))
        .map((menu) => action({ id: `plugin:${group.pluginId}:${menu.id}`, label: menu.label }));
      return children.length ? [action({
        id: `plugin:${group.pluginId}`, label: group.pluginName, icon: markRaw(IconPuzzle), children,
      })] : [];
    });
  };
  const nowPlayingItems = computed(() => controlActionsToMenuItems(pluginActionsAt("nowPlaying")));

  const actions = computed<ControlAction[]>(() => {
    const source = track.value?.source;
    const isLocal = source === "local";
    const isCue = !!track.value?.cuePath;
    const showCloudRemove = isCloudView && track.value?.cloud === true;
    const canAddToPlaylist = source === "local" || source === "netease";
    const isOnline = source !== "local" && source !== "streaming";
    const base: ControlAction[] = [
      action({
        id: "play",
        label: t("songList.context.play"),
        icon: markRaw(IconPlay),
        visible: showPlay,
        coreCommand: "player.playNow",
      }),
      action({
        id: "playNext",
        label: t("songList.context.playNext"),
        icon: markRaw(IconListEnd),
        visible: showPlay,
        coreCommand: "player.insertQueueNext",
      }),
      action({
        id: "addToQueue",
        label: t("songList.context.addToQueue"),
        icon: markRaw(IconListMusic),
        visible: showPlay,
        coreCommand: "player.insertQueueEnd",
      }),
      action({
        id: "addToPlaylist",
        label: t("collection.addTo", { type: t("collection.playlist") }),
        icon: markRaw(IconListPlus),
        separator: showPlay,
        visible: canAddToPlaylist,
        coreCommand: "playlist.addTracks",
      }),
      action({
        id: "copyPath",
        label: t("songList.context.copyPath"),
        icon: markRaw(IconCopy),
        visible: isLocal,
        separator: true,
      }),
      action({
        id: "openContainingFolder",
        label: t("folder.openContaining"),
        icon: markRaw(IconFolderOpen),
        visible: isLocal && !!(track.value?.path || track.value?.cuePath),
      }),
      action({
        id: "editTags",
        label: t("songList.context.editTags"),
        icon: markRaw(IconSquarePen),
        visible: isLocal && !isCue && !!options.onEditTags,
      }),
      action({
        id: "download",
        label: t("songList.context.download"),
        icon: markRaw(IconDownload),
        separator: true,
        visible: !isLocal && !!options.onDownload && settings.system.download.enabled,
        coreCommand: "download.start",
        children: buildDownloadQualityItems(t("download.qualityDefault"), "download:").map((item) =>
          action({ id: item.key, label: item.label, coreCommand: "download.start" }),
        ),
      }),
      action({
        id: "removeFromCollection",
        label: t("collection.removeFrom", { type: t("collection.playlist") }),
        icon: markRaw(IconListMinus),
        separator: true,
        visible: isPlaylist && canRemove,
        coreCommand: "playlist.removeTracks",
      }),
      action({
        id: "removeFromCloud",
        label: t("cloud.removeAction"),
        icon: markRaw(IconCloudOff),
        separator: true,
        visible: showCloudRemove,
        danger: true,
      }),
      action({
        id: "searchSame",
        label: t("songList.context.searchSame"),
        icon: markRaw(IconSearch),
        separator: true,
      }),
      action({
        id: "comments",
        label: t("comments.name"),
        icon: markRaw(IconMessageCircle),
        coreCommand: "comments.get",
      }),
      action({
        id: "more",
        label: t("songList.context.more"),
        icon: markRaw(IconMoreHorizontal),
        children: [
          action({
            id: "copyTitle",
            label: t("songList.context.copyTitle"),
            icon: markRaw(IconCopy),
          }),
          action({
            id: "copyId",
            label: t("songList.context.copyId"),
            icon: markRaw(IconCopy),
            visible: !isLocal,
          }),
          action({
            id: "copyUrl",
            label: t("songList.context.copyUrl"),
            icon: markRaw(IconCopy),
            visible: isOnline,
          }),
        ],
      }),
    ];

    return [...base, ...pluginActionsAt("trackMenu").map((group, index) => ({ ...group, separator: index === 0 }))];
  });

  const items = computed<DropdownMenuItem[]>(() => controlActionsToMenuItems(actions.value));

  const openContainingFolder = async (): Promise<boolean> => {
    const current = track.value;
    if (!current) return false;
    try {
      const target = await folderBrowserClient.location(current);
      await router.push({
        name: "folders",
        query: {
          path: target.path,
          ...(target.containerPath ? { container: target.containerPath } : {}),
          ...(target.focusTrackId ? { focus: target.focusTrackId } : {}),
          ...(target.focusPath ? { focusPath: target.focusPath } : {}),
        },
      });
      return true;
    } catch {
      toast.error(t("folder.openContainingFailed"));
      return false;
    }
  };

  const handleSelect = async (key: string, pluginLocation: PluginMenuLocation = "trackMenu"): Promise<void> => {
    const current = track.value;
    if (!current) return;
    if (key.startsWith("download:")) {
      const quality = key.slice("download:".length);
      options.onDownload?.(current, quality ? (quality as QualityLevel) : undefined);
      return;
    }
    if (key.startsWith("plugin:")) {
      const rest = key.slice("plugin:".length);
      const sep = rest.indexOf(":");
      if (sep <= 0) return;
      try {
        const res = await pluginClient.invokeMenu({
          pluginId: rest.slice(0, sep),
          menuId: rest.slice(sep + 1),
          track: toRaw(current),
          location: pluginLocation,
        });
        if (!res?.ok) {
          if (res?.error) toast.error(res.error);
          return;
        }
        if (res.copyText) await copy(res.copyText);
        if (res.openUrl) openExternal(res.openUrl);
        if (res.toast) toast.success(res.toast);
      } catch (error) {
        console.error("[plugin] invokeMenu failed:", error);
        toast.error(t("errors.UNKNOWN"));
      }
      return;
    }
    switch (key) {
      case "play":
        player.playNow(current, options.playbackContext?.value);
        break;
      case "playNext":
        player.insertToQueue(current, undefined, options.playbackContext?.value);
        toast.success(t("songList.toast.addedToNext"));
        break;
      case "addToQueue": {
        const count = player.insertManyToQueue([current], "end", options.playbackContext?.value);
        if (count > 0) toast.success(t("songList.toast.addedToQueue"));
        else toast.warning(t("songList.toast.alreadyInQueue"));
        break;
      }
      case "addToPlaylist":
        options.onAddToPlaylist?.(current);
        break;
      case "copyPath":
        if (current.cueAudioPath ?? current.path)
          await copy((current.cueAudioPath ?? current.path)!);
        break;
      case "openContainingFolder": {
        await openContainingFolder();
        break;
      }
      case "removeFromCollection":
        options.onRemove?.(current);
        break;
      case "editTags":
        options.onEditTags?.(current);
        break;
      case "removeFromCloud":
        options.onRemoveFromCloud?.(current);
        break;
      case "searchSame":
        router.push({ path: "/search", query: { q: current.title } });
        break;
      case "comments":
        status.showComments(current);
        break;
      case "copyTitle":
        await copy(current.title);
        break;
      case "copyId":
        await copy(current.id);
        break;
      case "copyUrl":
        await copy(getTrackShareUrl(current));
        break;
    }
  };

  return { actions, items, nowPlayingItems, handleSelect, openContainingFolder };
};
