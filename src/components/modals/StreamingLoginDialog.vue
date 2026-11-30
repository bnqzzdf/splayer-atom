<script setup lang="ts">

import * as qobuzApi from "@/apis/qobuz";
import { openExternal } from "@/utils/url";
import * as tidalApi from "@/apis/tidal";
import { toast } from "@/composables/useToast";
import { useProviderSessionsStore } from "@/stores/providerSessions";
import type { TidalDeviceAuthorizationResponse } from "@/apis/tidal";
import PlatformLoginPanel from "@/components/modals/PlatformLoginPanel.vue";
import { ALL_PLATFORMS, type Platform } from "@shared/types/platform";
import STabs from "@/components/ui/STabs.vue";
import SAlert from "@/components/ui/SAlert.vue";
import IconLucideChevronDown from "~icons/lucide/chevron-down";

const PLATFORM_TAB_LABELS: Record<Platform, string> = {
  netease: "网易",
  qqmusic: "QQ",
  kugou: "酷狗",
  qobuz: "Qobuz",
  tidal: "TIDAL",
};

const props = defineProps<{
  open: boolean;
  tab?: Platform;
  singlePlatform?: Platform;
}>();
const emit = defineEmits<{
  "update:open": [value: boolean];
  "update:tab": [value: Platform];
}>();

const providerSessions = useProviderSessionsStore();

const firstUnloggedPlatform = (): Platform =>
  ALL_PLATFORMS.find((p) => !providerSessions.sessions[p]?.authenticated) ?? ALL_PLATFORMS[0];

const activeTab = ref<Platform>(props.singlePlatform ?? props.tab ?? firstUnloggedPlatform());
const qobuzSession = computed(() => providerSessions.sessions.qobuz);
const tidalSession = computed(() => providerSessions.sessions.tidal);

const tabs = computed<{ key: Platform; label: string }[]>(() => {
  if (props.singlePlatform) {
    return [{ key: props.singlePlatform, label: PLATFORM_TAB_LABELS[props.singlePlatform] }];
  }
  return ALL_PLATFORMS.map((p) => ({ key: p, label: PLATFORM_TAB_LABELS[p] }));
});

watch(
  () => [props.singlePlatform, props.tab] as const,
  ([singlePlatform, tab]) => {
    activeTab.value = singlePlatform ?? tab ?? activeTab.value;
  },
);
watch(activeTab, (newTab) => emit("update:tab", newTab));

const qobuzUserId = ref("");
const qobuzAuthToken = ref("");
const qobuzLoading = ref(false);

const qobuzOauthStatus = ref<"idle" | "waiting" | "success" | "error">("idle");
const qobuzOauthMessage = ref<string>("");
const qobuzAdvancedOpen = ref(false);

const tidalClientId = ref("");
const tidalClientSecret = ref("");
const tidalAdvancedOpen = ref(false);
const tidalDeviceOpen = ref(false);
const tidalDeviceInfo = ref<TidalDeviceAuthorizationResponse | null>(null);
const tidalPollStatus = ref<"idle" | "polling" | "success" | "expired" | "denied" | "error">(
  "idle",
);
const tidalPollMessage = ref<string>("");
const tidalRequestLoading = ref(false);
const tidalPollTimer = ref<ReturnType<typeof setTimeout> | null>(null);

const tidalAlertType = computed<"info" | "success" | "error">(() => {
  switch (tidalPollStatus.value) {
    case "success":
      return "success";
    case "expired":
    case "denied":
    case "error":
      return "error";
    default:
      return "info";
  }
});

const clearTidalPollTimer = (): void => {
  if (tidalPollTimer.value) {
    clearTimeout(tidalPollTimer.value);
    tidalPollTimer.value = null;
  }
};

watch(
  () => props.open,
  async (open) => {
    if (!open) {
      clearTidalPollTimer();
      return;
    }
    await providerSessions.refresh().catch((error) => {
      console.warn("[streaming-login] provider session refresh failed", error);
    });
    if (!props.singlePlatform && !props.tab) activeTab.value = firstUnloggedPlatform();
    qobuzUserId.value = "";
    qobuzAuthToken.value = "";
    qobuzOauthStatus.value = "idle";
    qobuzOauthMessage.value = "";
    tidalPollStatus.value = "idle";
    tidalPollMessage.value = "";
    tidalDeviceOpen.value = false;
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  clearTidalPollTimer();
});

const openQobuzPlayer = (): void => {
  void openExternal("https://play.qobuz.com");
};

const qobuzOauthType = computed<"info" | "success" | "error">(() => {
  if (qobuzOauthStatus.value === "success") return "success";
  if (qobuzOauthStatus.value === "error") return "error";
  return "info";
});

const onQobuzBrowserLogin = async (): Promise<void> => {
  qobuzOauthStatus.value = "waiting";
  qobuzOauthMessage.value = "正在打开 Qobuz 授权页…";
  try {
    const start = await qobuzApi.oauthStart(window.location.hostname);
    if (!start?.url) throw new Error("未能获取 Qobuz 授权地址");

    openExternal(start.url);
    qobuzOauthMessage.value =
      "已打开浏览器，请在 Qobuz 页面登录并授权；完成后本窗口会自动更新，无需返回复制任何东西。";

    await qobuzApi.oauthAwait();

    await providerSessions.refresh();
    qobuzOauthStatus.value = "success";
    qobuzOauthMessage.value = "登录成功";
    toast.success("Qobuz 登录成功");
    setTimeout(() => emit("update:open", false), 800);
  } catch (err) {
    qobuzOauthStatus.value = "error";
    qobuzOauthMessage.value = err instanceof Error ? err.message : "Qobuz 浏览器登录失败";
    toast.error(qobuzOauthMessage.value);
  }
};

const onQobuzLogin = async (): Promise<void> => {
  const userId = qobuzUserId.value.trim();
  const token = qobuzAuthToken.value.trim();
  if (!token) {
    toast.error("请粘贴 user_auth_token");
    return;
  }
  qobuzLoading.value = true;
  try {
    const result = await qobuzApi.login(userId, token);
    if (result?.status !== "success" && !(result as any)?.user_id && !(result as any)?.user) {
      throw new Error("Qobuz 登录失败");
    }
    await providerSessions.refresh();
    toast.success("Qobuz 登录成功");
    emit("update:open", false);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "Qobuz 登录失败");
  } finally {
    qobuzLoading.value = false;
  }
};

const onQobuzLogout = async (): Promise<void> => {
  try {
    await qobuzApi.logout();
    await providerSessions.refresh();
    toast.success("已退出 Qobuz 登录");
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "登出失败");
  }
};

const tidalPkceStatus = ref<"idle" | "waiting" | "success" | "error">("idle");
const tidalPkceMessage = ref<string>("");
const tidalCallbackUrl = ref<string>("");
const tidalExchanging = ref<boolean>(false);

const tidalPkceType = computed<"info" | "success" | "error">(() => {
  if (tidalPkceStatus.value === "success") return "success";
  if (tidalPkceStatus.value === "error") return "error";
  return "info";
});

const onTidalAuthorize = async (): Promise<void> => {
  tidalPkceStatus.value = "waiting";
  tidalPkceMessage.value = "正在打开 TIDAL 授权页…";
  tidalCallbackUrl.value = "";
  try {
    const info = await tidalApi.authAuthorize();
    openExternal(info.url);
    tidalPkceMessage.value =
      "请在打开的 TIDAL 页面完成授权；授权后浏览器会跳到 com.player.tidal/auth 报错页（正常现象），请复制地址栏完整 URL 粘贴到下方。";
  } catch (err) {
    tidalPkceStatus.value = "error";
    tidalPkceMessage.value = err instanceof Error ? err.message : "发起授权失败";
    toast.error(tidalPkceMessage.value);
  }
};

const parseTidalCallback = (raw: string): { code?: string; state?: string } => {
  const text = raw.trim();
  if (!text) return {};
  let url: URL | null = null;
  try {
    url = new URL(text);
  } catch {
    try {
      url = new URL(text.replace("com.player.tidal://", "https://com.player.tidal/"));
    } catch {
      return {};
    }
  }
  return {
    code: url.searchParams.get("code") ?? undefined,
    state: url.searchParams.get("state") ?? undefined,
  };
};

const onTidalCompleteLogin = async (): Promise<void> => {
  const { code, state } = parseTidalCallback(tidalCallbackUrl.value);
  if (!code) {
    tidalPkceStatus.value = "error";
    tidalPkceMessage.value = "未能从 URL 中解析出 code，请确认粘贴的是完整的回调地址。";
    return;
  }
  tidalExchanging.value = true;
  try {
    const result = (await tidalApi.authExchange(code, state)) as {
      status?: string;
      message?: string;
    };
    if (result.status !== "success") throw new Error(result.message || "TIDAL 登录失败");
    await providerSessions.refresh();
    tidalPkceStatus.value = "success";
    tidalPkceMessage.value = "登录成功，已获得无损 FLAC 权限";
    toast.success("TIDAL 登录成功（官方客户端）");
    setTimeout(() => emit("update:open", false), 800);
  } catch (err) {
    tidalPkceStatus.value = "error";
    tidalPkceMessage.value = err instanceof Error ? err.message : "兑换失败";
    toast.error(tidalPkceMessage.value);
  } finally {
    tidalExchanging.value = false;
  }
};


const cleanTidalState = (): void => {
  clearTidalPollTimer();
  tidalDeviceInfo.value = null;
  tidalPollStatus.value = "idle";
  tidalPollMessage.value = "";
};

const onTidalRequestDeviceCode = async (): Promise<void> => {
  cleanTidalState();
  tidalRequestLoading.value = true;
  try {
    const info = await tidalApi.authDeviceAuthorization(
      tidalClientId.value.trim() || undefined,
      tidalClientSecret.value.trim() || undefined,
    );
    tidalDeviceInfo.value = info;
    tidalPollStatus.value = "polling";
    openTidalAuthUrl();
    tidalPollMessage.value = "请在浏览器中完成授权…";
    scheduleNextPoll();
  } catch (err) {
    tidalPollStatus.value = "error";
    tidalPollMessage.value = err instanceof Error ? err.message : "获取设备码失败";
    toast.error(tidalPollMessage.value);
  } finally {
    tidalRequestLoading.value = false;
  }
};

const scheduleNextPoll = (): void => {
  const info = tidalDeviceInfo.value;
  if (!info || !props.open) return;
  const intervalSec = Math.max(2, info.interval || 2);
  tidalPollTimer.value = setTimeout(() => {
    onTidalPoll();
  }, intervalSec * 1000);
};

const onTidalPoll = async (): Promise<void> => {
  const info = tidalDeviceInfo.value;
  if (!info || !props.open) return;
  try {
    const res = await tidalApi.authTokenPoll(
      info.deviceCode,
      tidalClientId.value.trim() || undefined,
      tidalClientSecret.value.trim() || undefined,
    );
    if (!props.open || tidalDeviceInfo.value !== info) return;
    if (res.status === "success") {
      tidalPollStatus.value = "success";
      tidalPollMessage.value = `登录成功：${res.username ?? "已登录"}`;
      await providerSessions.refresh();
      toast.success("TIDAL 登录成功");
      clearTidalPollTimer();
      setTimeout(() => emit("update:open", false), 800);
      return;
    }
    if (res.status === "expired") {
      tidalPollStatus.value = "expired";
      tidalPollMessage.value = "设备码已过期，请重新获取";
      clearTidalPollTimer();
      return;
    }
    if (res.status === "denied") {
      tidalPollStatus.value = "denied";
      tidalPollMessage.value = "用户拒绝授权";
      clearTidalPollTimer();
      return;
    }
    if (res.status === "timeout") {
      tidalPollStatus.value = "expired";
      tidalPollMessage.value = "轮询超时，请重新获取";
      clearTidalPollTimer();
      return;
    }
    tidalPollStatus.value = "polling";
    tidalPollMessage.value = "等待用户在浏览器中完成授权…";
    scheduleNextPoll();
  } catch (err) {
    tidalPollStatus.value = "error";
    tidalPollMessage.value = err instanceof Error ? err.message : "轮询失败";
    clearTidalPollTimer();
  }
};

const copyTidalUserCode = async (): Promise<void> => {
  const code = tidalDeviceInfo.value?.userCode;
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    toast.success("已复制设备码");
  } catch {
    toast.error("复制失败，请手动选中复制");
  }
};

const openTidalAuthUrl = (): void => {
  const rawUrl =
    tidalDeviceInfo.value?.verificationUriComplete ??
    tidalDeviceInfo.value?.verificationUri ??
    "https://link.tidal.com";
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  openExternal(url);
};

const onTidalLogout = async (): Promise<void> => {
  try {
    await tidalApi.logout();
    await providerSessions.refresh();
    cleanTidalState();
    toast.success("已退出 TIDAL 登录");
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "登出失败");
  }
};

const onOpenUpdate = (value: boolean): void => {
  if (!value) clearTidalPollTimer();
  emit("update:open", value);
};

const onAccountLoginSuccess = (): void => {
  setTimeout(() => emit("update:open", false), 800);
};
</script>

<template>

  <SDialog
    :open="open"
    title="连接在线平台账号"
    :width="singlePlatform ? '480px' : '560px'"
    @update:open="onOpenUpdate"
  >
    <STabs v-model="activeTab" :tabs="tabs" type="segment" class="mb-1">

      <template #netease>
        <div class="pt-3">
          <PlatformLoginPanel
            platform="netease"
            :active="open && activeTab === 'netease'"
            @success="onAccountLoginSuccess"
          />
        </div>
      </template>

      <template #qqmusic>
        <div class="pt-3">
          <PlatformLoginPanel
            platform="qqmusic"
            :active="open && activeTab === 'qqmusic'"
            @success="onAccountLoginSuccess"
          />
        </div>
      </template>

      <template #kugou>
        <div class="pt-3">
          <PlatformLoginPanel
            platform="kugou"
            :active="open && activeTab === 'kugou'"
            @success="onAccountLoginSuccess"
          />
        </div>
      </template>


      <template #qobuz>
        <div class="flex flex-col gap-3 pt-3">

          <div
            v-if="qobuzSession.authenticated"
            class="flex items-center justify-between rounded-lg bg-surface-variant/10 px-3 py-2"
          >
            <div class="flex flex-col">
              <span class="text-sm font-medium text-on-surface">已连接</span>
              <span class="text-xs text-on-surface-variant">
                {{ qobuzSession.username || qobuzSession.userId || "Qobuz" }}
              </span>
            </div>
            <SButton variant="secondary" size="small" type="error" @click="onQobuzLogout">
              断开
            </SButton>
          </div>


          <template v-else>

            <SButton
              :loading="qobuzOauthStatus === 'waiting'"
              type="primary"
              :disabled="qobuzLoading"
              @click="onQobuzBrowserLogin"
            >
              用浏览器登录 Qobuz
            </SButton>
            <p class="text-xs leading-relaxed text-on-surface-variant">
              会打开官方授权页；登录完成后自动回到这里，不需要 Console 或复制粘贴。
            </p>
            <SAlert v-if="qobuzOauthStatus !== 'idle'" :type="qobuzOauthType">
              {{ qobuzOauthMessage }}
            </SAlert>


            <button
              type="button"
              class="flex items-center gap-1 self-start text-xs text-on-surface-variant transition-colors hover:text-on-surface"
              @click="qobuzAdvancedOpen = !qobuzAdvancedOpen"
            >
              <IconLucideChevronDown
                class="size-3.5 transition-transform"
                :class="qobuzAdvancedOpen ? 'rotate-180' : ''"
              />
              改用粘贴 Token 登录
            </button>

            <template v-if="qobuzAdvancedOpen">
              <div class="flex flex-col gap-1.5">
                <label class="text-xs text-on-surface-variant">User Auth Token</label>
                <SInput
                  v-model="qobuzAuthToken"
                  type="password"
                  placeholder="粘贴 Qobuz user_auth_token（只需这一项）"
                  :disabled="qobuzLoading"
                />
              </div>
              <SButton :loading="qobuzLoading" variant="secondary" @click="onQobuzLogin">
                验证并连接
              </SButton>
              <div
                class="rounded-lg bg-surface-variant/5 px-3 py-2 text-xs leading-relaxed text-on-surface-variant"
              >
                <p class="mb-1 font-medium text-on-surface">如何获取 token？（30 秒）</p>
                <p>1. 点下面按钮打开并登录 play.qobuz.com</p>
                <p>
                  2. F12 →
                  <span class="text-on-surface">Console</span>
                  标签（不是 Network）
                </p>
                <p>3. 粘贴并回车：</p>
                <code
                  class="my-1 block select-all break-all rounded bg-on-surface/8 px-2 py-1 font-mono text-[11px] text-on-surface"
                >
                  copy(localStorage.getItem('qobuz_user_auth_token'))
                </code>
                <p>4. 回到这里直接 Ctrl+V（已复制到剪贴板）</p>
                <p class="mt-1 opacity-70">无需再翻 Network 请求头，也无需填 user_id。</p>
                <SButton
                  variant="secondary"
                  size="small"
                  class="mt-2"
                  :disabled="qobuzLoading"
                  @click="openQobuzPlayer"
                >
                  打开 Qobuz 网页播放器
                </SButton>
              </div>
            </template>
          </template>
        </div>
      </template>


      <template #tidal>
        <div class="flex flex-col gap-3 pt-3">

          <div
            v-if="tidalSession.authenticated"
            class="flex items-center justify-between rounded-lg bg-surface-variant/10 px-3 py-2"
          >
            <div class="flex flex-col">
              <span class="text-sm font-medium text-on-surface">已连接 TIDAL</span>
              <span class="text-xs text-on-surface-variant">
                {{ tidalSession.username || tidalSession.userId || "TIDAL" }}
              </span>
            </div>
            <SButton variant="secondary" size="small" type="error" @click="onTidalLogout">
              断开
            </SButton>
          </div>












          <template v-else>

            <div class="flex flex-col gap-2">
              <SButton
                type="primary"
                :disabled="tidalPkceStatus === 'waiting'"
                :loading="tidalPkceStatus === 'waiting'"
                @click="onTidalAuthorize"
              >
                用官方客户端授权（无损，推荐）
              </SButton>
              <SAlert v-if="tidalPkceStatus !== 'idle'" :type="tidalPkceType">
                {{ tidalPkceMessage }}
              </SAlert>
              <template v-if="tidalPkceStatus === 'waiting'">
                <div class="flex flex-col gap-1.5">
                  <label class="text-xs text-on-surface-variant">粘贴回调 URL</label>
                  <SInput
                    v-model="tidalCallbackUrl"
                    placeholder="https://com.player.tidal/auth?code=...&state=..."
                    :disabled="tidalExchanging"
                  />
                </div>
                <SButton
                  type="primary"
                  :loading="tidalExchanging"
                  :disabled="!tidalCallbackUrl.trim()"
                  @click="onTidalCompleteLogin"
                >
                  完成登录
                </SButton>
                <div
                  class="rounded-lg bg-surface-variant/5 px-3 py-2 text-xs leading-relaxed text-on-surface-variant"
                >
                  <p class="mb-1 font-medium text-on-surface">操作步骤</p>
                  <p>1. 点击上方按钮，在打开的 TIDAL 页面登录并授权</p>
                  <p>2. 浏览器会跳到 com.player.tidal/auth 报错页（正常现象）</p>
                  <p>3. 复制地址栏完整 URL，粘贴到上方输入框，点「完成登录」</p>
                  <p class="mt-1 opacity-70">
                    为什么不能全自动：官方客户端的回调就是这个打不开的自定义域，浏览器没法把授权码送回本机；
                    能全自动的设备码登录又被 TIDAL 限成 AAC 有损。要无损，只能这样手动接一次。
                  </p>
                </div>
              </template>
            </div>
            <div class="my-2 border-t border-surface-variant/10"></div>


            <div class="flex flex-col gap-1">
              <SButton
                variant="ghost"
                size="tiny"
                class="self-start text-on-surface-variant"
                @click="tidalAdvancedOpen = !tidalAdvancedOpen"
              >
                <template #icon>
                  <IconLucideChevronDown
                    class="size-3.5 transition-transform duration-200"
                    :class="tidalAdvancedOpen ? 'rotate-180' : ''"
                  />
                </template>
                自定义 Client ID / Secret（可选）
              </SButton>
              <div v-if="tidalAdvancedOpen" class="flex flex-col gap-2 mt-1">
                <div class="flex flex-col gap-1.5">
                  <label class="text-xs text-on-surface-variant">Client ID</label>
                  <SInput
                    v-model="tidalClientId"
                    placeholder="可选，未填则使用客户端内置默认值"
                    :disabled="tidalRequestLoading || tidalPollStatus === 'polling'"
                  />
                </div>
                <div class="flex flex-col gap-1.5">
                  <label class="text-xs text-on-surface-variant">Client Secret</label>
                  <SInput
                    v-model="tidalClientSecret"
                    type="password"
                    placeholder="可选"
                    :disabled="tidalRequestLoading || tidalPollStatus === 'polling'"
                  />
                </div>
              </div>
            </div>
            <div class="my-2 border-t border-surface-variant/10"></div>


            <div class="flex flex-col gap-1">
              <SButton
                variant="ghost"
                size="tiny"
                class="self-start text-on-surface-variant"
                @click="tidalDeviceOpen = !tidalDeviceOpen"
              >
                <template #icon>
                  <IconLucideChevronDown
                    class="size-3.5 transition-transform duration-200"
                    :class="tidalDeviceOpen ? 'rotate-180' : ''"
                  />
                </template>
                改用设备码登录（自动，无需复制）
              </SButton>
              <div v-if="tidalDeviceOpen" class="mt-1 flex flex-col gap-2">
                <SAlert type="warning">
                  这条路 TIDAL 只给 AAC 有损：实测同一账号、同一首歌，官方客户端得到 flac 16/44.1，
                  设备码客户端只有 mp4a.40.2。只在对音质没要求、或官方授权走不通时用。
                </SAlert>


                <template v-if="!tidalDeviceInfo">
                  <SButton
                    :loading="tidalRequestLoading"
                    type="primary"
                    @click="onTidalRequestDeviceCode"
                  >
                    开始设备码登录
                  </SButton>
                  <div
                    class="rounded-lg bg-surface-variant/5 px-3 py-2 text-xs leading-relaxed text-on-surface-variant"
                  >
                    <p>1. 点上方按钮，浏览器会自动打开 TIDAL 授权页（设备码已填好）</p>
                    <p>2. 在页面上登录并点「授权」</p>
                    <p>3. 本窗口自动检测到授权并完成登录，无需回到这里粘贴任何东西</p>
                  </div>
                </template>


                <template v-else>
                  <div class="flex flex-col gap-1.5 rounded-lg bg-surface-variant/10 px-3 py-3">
                    <span class="text-xs text-on-surface-variant">
                      设备码（浏览器没自动打开时可手动输入）
                    </span>
                    <div class="flex items-center gap-2">
                      <code
                        class="flex-1 text-base font-mono font-semibold text-on-surface select-all break-all"
                      >
                        {{ tidalDeviceInfo.userCode }}
                      </code>
                      <SButton variant="secondary" size="small" @click="copyTidalUserCode">
                        复制
                      </SButton>
                    </div>
                  </div>

                  <SButton
                    type="primary"
                    :disabled="tidalPollStatus === 'success'"
                    @click="openTidalAuthUrl"
                  >
                    在浏览器中打开 TIDAL 授权
                  </SButton>


                  <SAlert :type="tidalAlertType">
                    {{ tidalPollMessage }}
                  </SAlert>


                  <SButton
                    v-if="
                      tidalPollStatus === 'expired' ||
                      tidalPollStatus === 'denied' ||
                      tidalPollStatus === 'error'
                    "
                    variant="secondary"
                    size="small"
                    @click="onTidalRequestDeviceCode"
                  >
                    重新获取设备码
                  </SButton>
                  <SButton
                    v-else-if="tidalPollStatus === 'polling'"
                    variant="secondary"
                    size="small"
                    @click="cleanTidalState"
                  >
                    取消
                  </SButton>
                </template>
              </div>
            </div>
          </template>
        </div>
      </template>
    </STabs>
  </SDialog>
</template>
