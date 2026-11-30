<script setup lang="ts">
import QrLoginPanel from "@/components/modals/QrLoginPanel.vue";
import LoginCookieDialog from "@/components/modals/LoginCookieDialog.vue";
import { toast } from "@/composables/useToast";
import { useProviderSessionsStore } from "@/stores/providerSessions";
import { usePlatformAccount } from "@/composables/usePlatformAccount";
import { getPlatformAccountAdapter } from "@/apis/login/platform";
import type { Platform } from "@shared/types/platform";

const props = defineProps<{
  platform: Platform;
  active: boolean;
}>();
const emit = defineEmits<{ success: [] }>();

const { t } = useI18n();
const providerSessions = useProviderSessionsStore();

const adapter = computed(() => getPlatformAccountAdapter(props.platform));
const platformName = computed(() => adapter.value.displayName);

const refreshSession = () => providerSessions.refresh().catch(() => {});
const {
  profile,
  selectedQrKey,
  qrOptions,
  activeQrAdapter,
  refreshProfile,
  syncNeteaseStore,
  syncAccountProfile,
} = usePlatformAccount(() => props.platform, adapter, "", "platform-login", refreshSession);
const cookieOpen = ref(false);
const confirmOpen = ref(false);
const loggingOut = ref(false);

watch(
  () => [props.platform, props.active] as const,
  ([, active]) => {
    if (active) void refreshProfile();
  },
  { immediate: true },
);

watch(
  () => providerSessions.sessions[props.platform]?.authenticated,
  () => {
    if (props.active) void refreshProfile();
  },
);

const handleQrSuccess = async (): Promise<void> => {
  await syncAccountProfile();
  toast.success(
    t("settings.platformLogin.toast.loginSuccess", {
      name: platformName.value,
      user: profile.value?.nickname || platformName.value,
    }),
  );
  emit("success");
};

const handleCookieSuccess = async (): Promise<void> => {
  await syncAccountProfile();
  emit("success");
};

const handleLogout = async (): Promise<void> => {
  confirmOpen.value = false;
  loggingOut.value = true;
  try {
    await adapter.value.logout();
    profile.value = null;
    await refreshSession();
    await syncNeteaseStore();
    toast.success(t("settings.platformLogin.toast.logoutDone", { name: platformName.value }));
    emit("success");
  } finally {
    loggingOut.value = false;
  }
};
</script>

<template>
  <div class="flex flex-col gap-3">

    <div
      v-if="profile"
      class="flex items-center justify-between gap-3 rounded-lg bg-surface-variant/10 px-3 py-2"
    >
      <div class="flex min-w-0 items-center gap-2.5">
        <span
          class="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-solid border-outline-variant/20 bg-on-surface/10"
        >
          <img
            v-if="profile.avatarUrl"
            :src="profile.avatarUrl"
            alt="avatar"
            class="size-full object-cover"
            referrerpolicy="no-referrer"
          />
          <IconLucideUserRound v-else class="size-5 text-on-surface-variant" />
        </span>
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="truncate text-sm font-medium text-on-surface">
              {{ profile.nickname }}
            </span>
            <STag v-if="profile.isVip" size="small" round>VIP</STag>
          </div>
          <div class="truncate text-xs text-on-surface-variant">
            {{ adapter.userIdLabel }}: {{ profile.userId }}
          </div>
        </div>
      </div>
      <SButton
        variant="secondary"
        size="small"
        type="error"
        :loading="loggingOut"
        @click="confirmOpen = true"
      >
        <template #icon><IconLucideUnplug class="size-4" /></template>
        {{ t("settings.platformLogin.logout") }}
      </SButton>
    </div>


    <template v-else>
      <div v-if="qrOptions.length > 1" class="flex flex-wrap gap-1.5">
        <button
          v-for="option in qrOptions"
          :key="option.key"
          type="button"
          class="rounded-md px-2.5 py-1 text-xs transition-colors"
          :class="
            selectedQrKey === option.key
              ? 'bg-primary/15 text-primary'
              : 'text-on-surface-variant hover:bg-surface-variant/15'
          "
          @click="selectedQrKey = option.key"
        >
          {{ t(option.labelKey) }}
        </button>
      </div>

      <QrLoginPanel
        v-if="activeQrAdapter"
        :key="`${platform}-${selectedQrKey}`"
        :active="active"
        :adapter="activeQrAdapter"
        @success="handleQrSuccess"
      />

      <SButton variant="secondary" size="small" class="self-center" @click="cookieOpen = true">
        <template #icon><IconLucideKey class="size-3.5" /></template>
        {{ t("settings.platformLogin.manualCookie") }}
      </SButton>
    </template>
  </div>

  <LoginCookieDialog
    :open="cookieOpen"
    :platform="platform"
    @update:open="(value: boolean) => (cookieOpen = value)"
    @success="handleCookieSuccess"
  />

  <SDialog
    v-model:open="confirmOpen"
    :title="t('settings.platformLogin.logoutTitle', { name: platformName })"
    width="400px"
  >
    <p class="text-sm text-on-surface-variant">
      {{
        t("settings.platformLogin.logoutConfirm", {
          name: platformName,
          user: profile?.nickname || "",
        })
      }}
    </p>
    <template #footer="{ close }">
      <SButton variant="tertiary" @click="close">{{ t("common.cancel") }}</SButton>
      <SButton variant="secondary" type="error" @click="handleLogout">
        {{ t("common.confirm") }}
      </SButton>
    </template>
  </SDialog>
</template>
