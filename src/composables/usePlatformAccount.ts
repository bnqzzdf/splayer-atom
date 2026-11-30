import { computed, ref, type Ref } from "vue";
import type { Platform, PlatformProfile } from "@shared/types/platform";
import type { PlatformAccountAdapter } from "@/apis/login/platform";
import { useUserStore } from "@/stores/user";

export const usePlatformAccount = (
  platform: () => Platform,
  adapter: Ref<PlatformAccountAdapter | null>,
  initialQrKey: string,
  logScope: string,
  refreshSession: () => Promise<void>,
) => {
  const user = useUserStore();
  const profile = ref<PlatformProfile | null>(null);
  const selectedQrKey = ref(initialQrKey);
  const qrOptions = computed(() => adapter.value?.qrLoginOptions ?? []);
  const selectedQrOption = computed(
    () => qrOptions.value.find(({ key }) => key === selectedQrKey.value) ?? qrOptions.value[0],
  );
  const activeQrAdapter = computed(
    () => selectedQrOption.value?.adapter ?? adapter.value?.qrLogin ?? null,
  );

  const refreshProfile = async (): Promise<void> => {
    if (!adapter.value) return;
    try {
      profile.value = await adapter.value.fetchProfile();
    } catch (error) {
      console.warn(`[${logScope}] ${platform()} fetch profile failed`, error);
      profile.value = null;
    }
  };

  const syncNeteaseStore = async (): Promise<void> => {
    if (platform() !== "netease") return;
    try {
      await user.fetchStatus();
    } catch (error) {
      console.warn(`[${logScope}] netease store sync failed`, error);
    }
  };

  const syncAccountProfile = async (): Promise<void> => {
    await refreshSession();
    await syncNeteaseStore();
    await refreshProfile();
  };

  return {
    profile,
    selectedQrKey,
    qrOptions,
    selectedQrOption,
    activeQrAdapter,
    refreshProfile,
    syncNeteaseStore,
    syncAccountProfile,
  };
};
