import type { ManagedProviderPlatform, ProviderSessionsSnapshot } from "@shared/types/apis";
import { providerClient } from "@/core/providerClient";
import { subscribeCoreControlEvent } from "@/core/controlEventClient";

const EMPTY_SESSIONS: ProviderSessionsSnapshot = {
  netease: { authenticated: false },
  qqmusic: { authenticated: false },
  kugou: { authenticated: false },
  qobuz: { authenticated: false },
  tidal: { authenticated: false },
};

export const useProviderSessionsStore = defineStore("providerSessions", () => {
  const sessions = ref<ProviderSessionsSnapshot>(structuredClone(EMPTY_SESSIONS));
  const initialized = ref(false);
  let unsubscribe: (() => void) | null = null;

  const apply = (snapshot: ProviderSessionsSnapshot): void => {
    sessions.value = snapshot;
    initialized.value = true;
  };

  const refresh = async (): Promise<void> => {
    apply(await providerClient.getSessions());
  };

  const start = (): void => {
    if (unsubscribe) return;
    unsubscribe = subscribeCoreControlEvent("providerSessions", apply);
    void refresh();
  };

  const isAuthenticated = (platform: ManagedProviderPlatform): boolean =>
    sessions.value[platform].authenticated;

  start();

  return { sessions, initialized, refresh, isAuthenticated };
});
