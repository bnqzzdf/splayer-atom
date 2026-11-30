import type { CoreCapabilities } from "@shared/types/core";
import type { ManagedProviderPlatform } from "@shared/types/apis";
import { getCoreInfo } from "@/core/controlClient";

const PERMISSIVE_FALLBACK: CoreCapabilities = {
  library: true,
  playback: true,
  download: true,
  diretta: false,
  netease: true,
  qqmusic: true,
  kugou: true,
  qobuz: true,
  tidal: true,
  remoteOutput: false,
};

export const useCoreCapabilitiesStore = defineStore("coreCapabilities", () => {
  const capabilities = ref<CoreCapabilities>({ ...PERMISSIVE_FALLBACK });
  const initialized = ref(false);

  const refresh = async (): Promise<void> => {
    try {
      const info = await getCoreInfo();
      capabilities.value = info.capabilities;
      initialized.value = true;
    } catch (error) {
      console.warn("[core-capabilities] fetch failed, keeping permissive defaults", error);
    }
  };

  const supportsPlatform = (platform: ManagedProviderPlatform): boolean =>
    capabilities.value[platform] !== false;

  void refresh();

  return { capabilities, initialized, refresh, supportsPlatform };
});
