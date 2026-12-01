import type { PluginInfo } from "@shared/types/plugin";
import { pluginClient } from "@/core/pluginClient";
import { getTrackInfoProviders } from "@/core/trackInfoClient";

export const usePluginsStore = defineStore("plugins", () => {
  const list = shallowRef<PluginInfo[]>([]);
  const loaded = ref(false);
  let unsubscribe: (() => void) | null = null;

  const sourcePlugins = computed(() =>
    list.value.filter((info) => info.manifest.type !== "control"),
  );

  const controlPlugins = computed(() =>
    list.value.filter((info) => info.manifest.type === "control"),
  );

  const menuContributions = computed(() =>
    list.value
      .filter(
        (info) =>
          info.enabled && info.status.state === "ready" && (info.status.menus?.length ?? 0) > 0,
      )
      .map((info) => ({
        pluginId: info.manifest.id,
        pluginName: info.manifest.name,
        menus: info.status.state === "ready" ? (info.status.menus ?? []) : [],
      })),
  );

  const trackInfoProviders = computed(() => getTrackInfoProviders(list.value));

  const playbackThemes = computed(() => list.value.flatMap(({ enabled, manifest, status }) =>
    enabled && status.state === "ready"
      ? (status.playbackThemes ?? []).map((theme) => ({
          ...theme, key: JSON.stringify([manifest.id, theme.id]), pluginName: manifest.name,
        }))
      : [],
  ));

  const load = async (): Promise<void> => {
    list.value = await pluginClient.list();
    loaded.value = true;
    if (!unsubscribe) {
      unsubscribe = pluginClient.onStatus((info) => {
        const next = list.value.slice();
        const idx = next.findIndex((item) => item.manifest.id === info.manifest.id);
        if (idx >= 0) next[idx] = info;
        else next.push(info);
        list.value = next;
      });
    }
  };

  const installFromUrl = async (
    url: string,
  ): Promise<{ ok: boolean; id?: string; error?: string }> => {
    const res = await pluginClient.installFromUrl(url);
    if (res.ok) await load();
    return res;
  };

  const uninstall = async (id: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await pluginClient.uninstall(id);
    if (res.ok) list.value = list.value.filter((info) => info.manifest.id !== id);
    return res;
  };

  const setEnabled = async (id: string, enabled: boolean): Promise<void> => {
    const info = list.value.find((item) => item.manifest.id === id);
    if (!info) return;
    list.value = list.value.map((item) => (item.manifest.id === id ? { ...item, enabled } : item));
    await pluginClient.setEnabled(id, enabled);
  };

  const setSetting = async (id: string, key: string, value: unknown): Promise<void> => {
    list.value = list.value.map((info) =>
      info.manifest.id === id
        ? { ...info, settingsValues: { ...(info.settingsValues ?? {}), [key]: value } }
        : info,
    );
    await pluginClient.setSetting(id, key, value);
  };

  const checkUpdate = async (
    id: string,
  ): Promise<{ ok: boolean; hasUpdate: boolean; plugin?: PluginInfo; error?: string }> => {
    const res = await pluginClient.checkUpdate(id);
    if (res.plugin) {
      const next = list.value.slice();
      const idx = next.findIndex((item) => item.manifest.id === id);
      if (idx >= 0) next[idx] = res.plugin;
      list.value = next;
    }
    return res;
  };

  const applyUpdate = async (
    id: string,
  ): Promise<{ ok: boolean; plugin?: PluginInfo; error?: string; fallbackUrl?: string }> => {
    const res = await pluginClient.applyUpdate(id);
    if (res.ok && res.plugin) {
      const next = list.value.slice();
      const idx = next.findIndex((item) => item.manifest.id === id);
      if (idx >= 0) next[idx] = res.plugin;
      list.value = next;
    }
    return res;
  };

  const dispose = (): void => {
    unsubscribe?.();
    unsubscribe = null;
  };

  return {
    list,
    loaded,
    sourcePlugins,
    controlPlugins,
    menuContributions,
    trackInfoProviders,
    playbackThemes,
    load,
    installFromUrl,
    uninstall,
    setEnabled,
    setSetting,
    checkUpdate,
    applyUpdate,
    dispose,
  };
});
