import type {
  MusicUrlRes,
  PluginInfo,
  PluginInvokeMenuArgs,
  PluginInvokeMenuResult,
  PluginMatchCoverArgs,
  PluginMatchCoverResult,
  PluginMatchLyricArgs,
  PluginMatchLyricResult,
  PluginResolveUrlArgs,
} from "@shared/types/plugin";
import { pluginRegistry } from "@main/plugins/registry";
import { invokeMenu, resolveUrl } from "@main/plugins/router";
import { matchCover, matchLyric } from "@main/plugins/metadata";
import { fetchScript } from "@main/plugins/net";
import { publishCoreControlEvent } from "@main/services/coreControlEvents";

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const listPlugins = (): PluginInfo[] => pluginRegistry.listInfo();

export const installPluginFromUrl = async (
  url: string,
): Promise<{ ok: boolean; id?: string; error?: string }> => {
  try {
    const source = await fetchScript(url);
    const info = await pluginRegistry.installFromSource(source);
    return { ok: true, id: info.manifest.id };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
};

export const uninstallPlugin = async (id: string): Promise<{ ok: boolean; error?: string }> => {
  try {
    await pluginRegistry.uninstall(id);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
};

export const setPluginEnabled = (id: string, enabled: boolean): Promise<void> =>
  pluginRegistry.setEnabled(id, enabled);

export const setPluginSetting = (id: string, key: string, value: unknown): Promise<void> =>
  pluginRegistry.setSetting(id, key, value);

export const checkPluginUpdate = async (
  id: string,
): Promise<{ ok: boolean; hasUpdate: boolean; plugin?: PluginInfo; error?: string }> => {
  try {
    return await pluginRegistry.checkUpdate(id);
  } catch (error) {
    return { ok: false, hasUpdate: false, error: errorText(error) };
  }
};

export const applyPluginUpdate = async (
  id: string,
): Promise<{ ok: boolean; plugin?: PluginInfo; error?: string; fallbackUrl?: string }> => {
  const updateUrl = pluginRegistry.getUpdateUrl(id);
  if (!updateUrl) return { ok: false, error: "PLUGIN_NO_UPDATE_URL" };
  try {
    const source = await fetchScript(updateUrl);
    const plugin = await pluginRegistry.applyUpdateFromSource(id, source);
    return { ok: true, plugin };
  } catch (error) {
    return { ok: false, error: errorText(error), fallbackUrl: updateUrl };
  }
};

export const resolvePluginUrl = (args: PluginResolveUrlArgs): Promise<MusicUrlRes> =>
  resolveUrl(args);

export const invokePluginMenu = async (
  args: PluginInvokeMenuArgs,
): Promise<PluginInvokeMenuResult> => {
  try {
    const result = await invokeMenu(args);
    return {
      ok: true,
      toast: result?.toast,
      openUrl: result?.openUrl,
      copyText: result?.copyText,
    };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
};

export const matchPluginLyric = async (
  args: PluginMatchLyricArgs,
): Promise<PluginMatchLyricResult> => {
  const data = await matchLyric(args);
  return data ? { ok: true, data } : { ok: false };
};

export const matchPluginCover = async (
  args: PluginMatchCoverArgs,
): Promise<PluginMatchCoverResult> => {
  const data = await matchCover(args);
  return data ? { ok: true, data } : { ok: false };
};

let statusBridgeInstalled = false;
const publishPluginStatus = (info: PluginInfo): void => {
  publishCoreControlEvent({ type: "pluginStatus", data: info });
};

export const registerPluginControlEvents = (): void => {
  if (statusBridgeInstalled) return;
  statusBridgeInstalled = true;
  pluginRegistry.on("status", publishPluginStatus);
};

export const unregisterPluginControlEvents = (): void => {
  if (!statusBridgeInstalled) return;
  statusBridgeInstalled = false;
  pluginRegistry.off("status", publishPluginStatus);
};
