<script setup lang="ts">
import type { AudioQuality, PlayerOutputPath, PlayerSignalPathTransport } from "@shared/types/player";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { getOutputDisplayName } from "@/core/outputDevices";
import { getDisplayQualityLevel, getQualityLabel, getQualityLevel } from "@/utils/quality";

const props = withDefaults(
  defineProps<{
    cover?: boolean;
    compact?: boolean;
  }>(),
  {
    cover: false,
    compact: false,
  },
);

const { t } = useI18n();
const media = useMediaStore();
const status = useStatusStore();

const displayTrack = computed(() => media.track ?? status.currentTrack);
const quality = computed<AudioQuality | undefined>(
  () => media.detail?.quality ?? displayTrack.value?.quality,
);
const signalPath = computed(() => status.output.signalPath ?? null);

const effectiveCodec = computed(() =>
  (signalPath.value?.inputCodec || quality.value?.codec || "").trim(),
);
const effectiveSampleRate = computed(
  () => signalPath.value?.inputSampleRate ?? quality.value?.sampleRate ?? 0,
);
const effectiveBitsPerSample = computed(
  () => signalPath.value?.inputBitsPerSample ?? quality.value?.bitsPerSample ?? 0,
);
const effectiveChannels = computed(
  () => signalPath.value?.inputChannels ?? quality.value?.channels ?? 0,
);

const effectiveQuality = computed<AudioQuality | undefined>(() => {
  if (!quality.value && !effectiveCodec.value && !effectiveSampleRate.value) return undefined;
  return {
    codec: effectiveCodec.value || quality.value?.codec || "unknown",
    sampleRate: effectiveSampleRate.value,
    bitsPerSample: effectiveBitsPerSample.value,
    bitRate: quality.value?.bitRate ?? 0,
    channels: effectiveChannels.value,
  };
});

const isDsd = computed(() => {
  const level = getDisplayQualityLevel(effectiveQuality.value);
  return level === "dsd" || level === "sacd";
});

const isCue = computed(
  () => signalPath.value?.isCue === true || Boolean(displayTrack.value?.cuePath),
);
const isSacd = computed(
  () =>
    signalPath.value?.isSacd === true ||
    effectiveCodec.value.toLowerCase().startsWith("sacd"),
);

const formatSampleRateShort = (rate: number): string => {
  if (!Number.isFinite(rate) || rate <= 0) return "";
  if (rate >= 1_000_000) return `${(rate / 1_000_000).toFixed(2).replace(/\.?0+$/, "")} MHz`;
  const khz = rate / 1000;
  return Number.isInteger(khz) ? `${khz.toFixed(0)}` : `${khz.toFixed(1)}`;
};

const formatSampleRateFull = (rate: number): string => {
  if (!Number.isFinite(rate) || rate <= 0) return "";
  if (rate >= 1_000_000) return `${(rate / 1_000_000).toFixed(2)} MHz`;
  const khz = rate / 1000;
  return `${Number.isInteger(khz) ? khz.toFixed(0) : khz.toFixed(1)} kHz`;
};

const shortFormatTag = computed(() => {
  if (isDsd.value) return getQualityLabel(effectiveQuality.value);
  const bits = effectiveBitsPerSample.value;
  const rate = effectiveSampleRate.value;
  if (bits > 0 && rate > 0) {
    return `${bits}/${formatSampleRateShort(rate)}`;
  }
  return getQualityLabel(effectiveQuality.value);
});

const transportShortLabel = (transport: PlayerSignalPathTransport): string => {
  switch (transport) {
    case "diretta":
      return "Diretta";
    case "alsa-direct":
      return "ALSA Direct";
    case "alsa-processed":
      return "ALSA";
    case "upnp":
      return "UPnP";
    case "squeezelite":
      return "Squeezelite";
  }
};

const transportFullLabel = (transport: PlayerSignalPathTransport): string => {
  switch (transport) {
    case "diretta":
      return t("classical.signalPath.transportDiretta");
    case "alsa-direct":
      return t("classical.signalPath.transportAlsaDirect");
    case "alsa-processed":
      return t("classical.signalPath.transportAlsaProcessed");
    case "upnp":
      return t("classical.signalPath.transportUpnp");
    case "squeezelite":
      return t("classical.signalPath.transportSqueezelite");
  }
};

const enginePathLabel = (path: PlayerOutputPath): string => {
  switch (path) {
    case "native-dsd":
      return t("classical.signalPath.pathNativeDsd");
    case "exact-pcm":
      return t("classical.signalPath.pathExactPcm");
    case "decoded-pcm":
      return t("classical.signalPath.pathDecodedPcm");
    case "processed-pcm":
      return t("classical.signalPath.pathProcessedPcm");
    default:
      return t("classical.signalPath.pathUnknown");
  }
};

const enginePathHint = (path: PlayerOutputPath, bitPerfect: boolean): string => {
  if (path === "native-dsd") return t("classical.signalPath.hintNativeDsd");
  if (path === "exact-pcm" || bitPerfect) return t("classical.signalPath.hintExactPcm");
  if (path === "decoded-pcm") return t("classical.signalPath.hintDecodedPcm");
  if (path === "processed-pcm") return t("classical.signalPath.hintProcessedPcm");
  return "";
};

const badgeLabel = computed(() => {
  const sp = signalPath.value;
  if (!sp) return getQualityLabel(effectiveQuality.value);
  const prefix = transportShortLabel(sp.transport);
  if (sp.path === "native-dsd") {
    const dsd = getQualityLabel(effectiveQuality.value);
    return props.compact ? `${prefix} · ${dsd}` : `${prefix} · Native ${dsd}`;
  }
  if (sp.path === "exact-pcm") {
    const tag = shortFormatTag.value;
    return props.compact ? `${prefix} · ${tag}` : `${prefix} · PCM ${tag}`;
  }
  if (sp.path === "processed-pcm") {
    return `${prefix} · ${t("classical.signalPath.shortProcessed")}`;
  }
  if (sp.path === "decoded-pcm") {
    return `${prefix} · ${shortFormatTag.value}`;
  }
  return `${prefix} · ${shortFormatTag.value}`;
});

const showLosslessIcon = computed(() => {
  const level = getQualityLevel(effectiveQuality.value);
  return level === "hi-res" || level === "lossless";
});

const channelText = computed(() => {
  const ch = effectiveChannels.value;
  if (ch === 2) return t("quality.stereo");
  if (ch === 1) return t("quality.mono");
  if (ch > 2) return `${t("quality.multiChannel")} (${ch}ch)`;
  return "";
});

const sourceSpecLine = computed(() => {
  const parts: string[] = [];
  if (isDsd.value) {
    parts.push(getQualityLabel(effectiveQuality.value));
    if (effectiveSampleRate.value > 0) parts.push(formatSampleRateFull(effectiveSampleRate.value));
    parts.push("1-bit");
  } else {
    if (effectiveBitsPerSample.value > 0) parts.push(`${effectiveBitsPerSample.value} bit`);
    if (effectiveSampleRate.value > 0) parts.push(formatSampleRateFull(effectiveSampleRate.value));
  }
  if (channelText.value) parts.push(channelText.value);
  if (quality.value?.bitRate && quality.value.bitRate > 0) {
    parts.push(`${Math.round(quality.value.bitRate / 1000)} kbps`);
  }
  return parts.join(" · ");
});

const activeDeviceId = computed(() => status.output.deviceId ?? status.selectedOutputDevice);
const activeDeviceName = computed(() => {
  const id = activeDeviceId.value;
  if (!id) return t("settings.outputDevice.required");
  const found = status.outputDevices.find((device) => device.id === id);
  return found ? getOutputDisplayName(found) : id;
});

const dotClass = computed(() => {
  const sp = signalPath.value;
  if (!sp) return showLosslessIcon.value ? "bg-amber-400" : "bg-on-surface-variant/45";
  if (sp.bitPerfect) return "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.65)]";
  if (sp.path === "decoded-pcm") return "bg-amber-400";
  return "bg-sky-400";
});

const triggerClass = computed(() => {
  const base =
    "inline-flex items-center gap-1.5 leading-none rounded-md border border-solid cursor-pointer transition-colors select-none";
  const sizing = props.cover ? "px-1.5 py-1.2 text-[1em]" : "min-w-9 shrink-0 px-2 py-1 text-xs";
  const tone = props.cover
    ? "border-cover/30 text-cover/80 hover:border-cover/60 hover:text-cover"
    : "border-on-surface-variant/30 text-on-surface-variant hover:border-on-surface-variant/60 hover:text-on-surface";
  return `${base} ${sizing} ${tone}`;
});

const mutedTextClass = computed(() => (props.cover ? "text-cover/55" : "text-on-surface-variant"));
const primaryTextClass = computed(() => (props.cover ? "text-cover" : "text-on-surface"));
const dividerClass = computed(() => (props.cover ? "bg-cover/20" : "bg-on-surface/15"));
const badgePillClass = computed(() =>
  props.cover
    ? "border-cover/25 bg-cover/10 text-cover/85"
    : "border-on-surface/15 bg-on-surface/6 text-on-surface-variant",
);
</script>

<template>
  <SPopover
    v-if="displayTrack"
    trigger="click"
    side="top"
    :side-offset="10"
    :cover="cover"
    content-class="w-76 sm:w-82 px-3.5 py-3"
  >
    <template #trigger>
      <button
        type="button"
        :class="triggerClass"
        :title="t('classical.signalPath.title')"
        @click.stop
      >
        <span class="size-1.5 shrink-0 rounded-full" :class="dotClass" />
        <IconSpLossless
          v-if="cover && showLosslessIcon && !signalPath"
          class="text-[1.4em] -my-[0.4em]"
        />
        <span class="max-w-44 truncate tabular-nums">{{ badgeLabel }}</span>
      </button>
    </template>

    <div class="flex flex-col gap-3 text-xs">
      <div class="flex items-center justify-between gap-2">
        <span class="text-sm font-semibold" :class="primaryTextClass">
          {{ t("classical.signalPath.title") }}
        </span>
        <span
          v-if="signalPath"
          class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
          :class="
            signalPath.bitPerfect
              ? 'bg-emerald-500/15 text-emerald-400'
              : 'bg-sky-500/15 text-sky-400'
          "
        >
          <span class="size-1.5 rounded-full" :class="dotClass" />
          {{
            signalPath.bitPerfect
              ? t("classical.signalPath.bitPerfect")
              : t("classical.signalPath.processed")
          }}
        </span>
      </div>

      <div class="flex flex-col">
        <div class="flex gap-2.5">
          <div class="flex flex-col items-center pt-1">
            <span class="size-2 shrink-0 rounded-full" :class="dotClass" />
            <span v-if="signalPath || activeDeviceId" class="my-1 w-px flex-1" :class="dividerClass" />
          </div>
          <div class="min-w-0 flex-1 pb-3">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-[11px]" :class="mutedTextClass">
                {{ t("classical.signalPath.source") }}
              </span>
              <span
                v-if="effectiveCodec && effectiveCodec.toLowerCase() !== 'unknown'"
                class="rounded border border-solid px-1.5 py-0.2 text-[10px] font-semibold"
                :class="badgePillClass"
              >
                {{ effectiveCodec.toUpperCase() }}
              </span>
              <span
                v-if="isCue"
                class="rounded border border-solid px-1.5 py-0.2 text-[10px] font-semibold"
                :class="badgePillClass"
              >
                CUE
              </span>
              <span
                v-if="isSacd"
                class="rounded border border-solid px-1.5 py-0.2 text-[10px] font-semibold"
                :class="badgePillClass"
              >
                SACD ISO
              </span>
            </div>
            <div class="mt-0.5 font-medium tabular-nums" :class="primaryTextClass">
              {{ sourceSpecLine || getQualityLabel(effectiveQuality) }}
            </div>
          </div>
        </div>

        <div v-if="signalPath" class="flex gap-2.5">
          <div class="flex flex-col items-center pt-1">
            <span class="size-2 shrink-0 rounded-full" :class="dotClass" />
            <span class="my-1 w-px flex-1" :class="dividerClass" />
          </div>
          <div class="min-w-0 flex-1 pb-3">
            <div class="text-[11px]" :class="mutedTextClass">
              {{ t("classical.signalPath.engine") }}
            </div>
            <div class="mt-0.5 font-medium" :class="primaryTextClass">
              {{ enginePathLabel(signalPath.path) }}
            </div>
            <div
              v-if="enginePathHint(signalPath.path, signalPath.bitPerfect)"
              class="mt-0.5 leading-snug"
              :class="mutedTextClass"
            >
              {{ enginePathHint(signalPath.path, signalPath.bitPerfect) }}
            </div>
          </div>
        </div>

        <div v-if="signalPath || activeDeviceId" class="flex gap-2.5">
          <div class="flex flex-col items-center pt-1">
            <span class="size-2 shrink-0 rounded-full" :class="dotClass" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="text-[11px]" :class="mutedTextClass">
              {{ t("classical.signalPath.output") }}
            </div>
            <div class="mt-0.5 font-medium" :class="primaryTextClass">
              {{ signalPath ? transportFullLabel(signalPath.transport) : t("settings.outputDevice.label") }}
            </div>
            <div class="mt-0.5 truncate" :class="mutedTextClass" :title="activeDeviceName">
              {{ activeDeviceName }}
            </div>
          </div>
        </div>
      </div>
    </div>
  </SPopover>
</template>
