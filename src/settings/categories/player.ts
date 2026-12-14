import type { SettingCategory } from "@/types/settings-schema";
import DeviceSelector from "@/components/settings/custom/DeviceSelector.vue";
import AlsaPlaybackModeSelector from "@/components/settings/custom/AlsaPlaybackModeSelector.vue";
import DirectModeNotice from "@/components/settings/custom/DirectModeNotice.vue";
import {
  isAlsaHardwareOutputSelected,
  isSampleProcessingUnavailableSelected,
  isUpnpOutputSelected,
} from "@/core/player/directMode";
import IconLucidePlay from "~icons/lucide/play";

const playerCategory: SettingCategory = {
  id: "player",
  icon: IconLucidePlay,
  sections: [
    {
      id: "playControl",
      items: [
        {
          key: "directModeNotice",
          type: "custom",
          component: DirectModeNotice,
          fullWidth: true,
          searchable: false,
          visible: isSampleProcessingUnavailableSelected,
        },
        {
          key: "autoPlay",
          type: "switch",
          binding: { store: "settings", path: "system.player.autoPlay" },
          defaultValue: true,
        },
        {
          key: "rememberLastTrack",
          type: "switch",
          binding: { store: "settings", path: "system.player.rememberLastTrack" },
          defaultValue: false,
        },
        {
          key: "fadeEnabled",
          type: "switch",
          binding: { store: "settings", path: "system.player.fadeEnabled" },
          defaultValue: true,
          disabled: isSampleProcessingUnavailableSelected,
          children: [
            {
              key: "fadeDuration",
              type: "slider",
              binding: { store: "settings", path: "system.player.fadeDuration" },
              min: 100,
              max: 600,
              step: 100,
              defaultValue: 200,
              marks: { 100: "100", 200: "200", 600: "600" },
              disabled: isSampleProcessingUnavailableSelected,
            },
          ],
        },
        {
          key: "loudnessNormalization",
          type: "switch",
          binding: { store: "settings", path: "system.player.loudnessNormalization" },
          defaultValue: false,
          disabled: isSampleProcessingUnavailableSelected,
          tag: { text: "Beta" },
        },
        {
          key: "clippingProtection",
          type: "switch",
          binding: { store: "settings", path: "system.player.clippingProtection" },
          defaultValue: true,
          disabled: isSampleProcessingUnavailableSelected,
        },
      ],
    },
    {
      id: "audioSource",
      items: [
        {
          key: "songLevel",
          type: "select",
          binding: { store: "settings", path: "system.player.songLevel" },
          options: [
            { value: "lq", labelKey: "settings.songLevel.lq" },
            { value: "sq", labelKey: "settings.songLevel.sq" },
            { value: "hq", labelKey: "settings.songLevel.hq" },
            { value: "lossless", labelKey: "settings.songLevel.lossless" },
            { value: "hi-res", labelKey: "settings.songLevel.hi-res" },
          ],
          defaultValue: "hq",
        },
        {
          key: "allowTrialPlay",
          type: "switch",
          binding: { store: "settings", path: "system.player.allowTrialPlay" },
          defaultValue: false,
        },
        {
          key: "preloadNextTrack",
          type: "switch",
          binding: { store: "settings", path: "system.player.preloadNextTrack" },
          defaultValue: false,
        },
      ],
    },
    {
      id: "scrobble",
      tag: { text: "Beta" },
      items: [
        {
          key: "neteaseScrobbleEnabled",
          type: "switch",
          binding: { store: "settings", path: "system.system.neteaseScrobbleEnabled" },
          defaultValue: false,
          children: [
            {
              key: "neteaseScrobbleMode",
              type: "select",
              binding: { store: "settings", path: "system.system.neteaseScrobbleMode" },
              options: [
                { value: "legacy", labelKey: "settings.neteaseScrobbleMode.legacy" },
                { value: "ncbl", labelKey: "settings.neteaseScrobbleMode.ncbl" },
              ],
              defaultValue: "ncbl",
            },
          ],
        },
      ],
    },
    {
      id: "device",
      items: [
        {
          key: "outputDevice",
          type: "custom",
          component: DeviceSelector,
        },
        {
          key: "alsaPlaybackMode",
          type: "custom",
          component: AlsaPlaybackModeSelector,
          visible: isAlsaHardwareOutputSelected,
        },
        {
          key: "sacdUpnpFormat",
          type: "select",
          binding: { store: "settings", path: "system.player.sacdUpnpFormat" },
          options: [
            { value: "dff", labelKey: "settings.sacdUpnpFormat.dff" },
            { value: "dsf", labelKey: "settings.sacdUpnpFormat.dsf" },
          ],
          defaultValue: "dff",
          visible: isUpnpOutputSelected,
        },
        {
          key: "squeezeliteEnabled",
          type: "switch",
          binding: { store: "settings", path: "system.player.squeezeliteEnabled" },
          defaultValue: false,
          children: [
            {
              key: "squeezelitePort",
              type: "number",
              binding: { store: "settings", path: "system.player.squeezelitePort" },
              min: 1024,
              max: 65535,
              step: 1,
              defaultValue: 3483,
            },
          ],
        },
        {
          key: "pauseOnDeviceSwitch",
          type: "switch",
          binding: { store: "settings", path: "system.player.pauseOnDeviceSwitch" },
          defaultValue: false,
        },
      ],
    },
  ],
};

export default playerCategory;
