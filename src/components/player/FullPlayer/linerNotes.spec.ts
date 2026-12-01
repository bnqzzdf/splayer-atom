import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { computed, ref } from "vue";
import { createI18n } from "vue-i18n";
import { expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import type { PluginInfo } from "@shared/types/plugin";
import type { MusicCommentResponse } from "@shared/types/comment";
import MusicCommentsDialog from "@/components/modals/MusicCommentsDialog.vue";
import { commentsClient, LINER_NOTES_SOURCE_ID } from "@/core/commentsClient";
import messages from "@/i18n/locales/zh-CN.json";
import { useMediaStore } from "@/stores/media";
import { usePluginsStore } from "@/stores/plugins";
import { useStatusStore } from "@/stores/status";
import PlayerData from "./PlayerData.vue";
import { useTrackInfoShortcut } from "./useTrackInfoShortcut";

vi.mock("@/services/lyric/loader", () => ({ watchLyricPreference: vi.fn() }));

const track: Track = {
  id: "1",
  title: "Come Together",
  source: "netease",
  artists: [{ name: "The Beatles" }],
  album: { name: "Abbey Road" },
  duration: 259000,
};

const plugin: PluginInfo = {
  manifest: {
    id: "atom.liner-notes",
    name: "Track Info",
    version: "1.0.0",
    type: "source",
    apiLevel: 3,
    grant: ["network"],
    hash: "test",
    installedAt: 0,
    fileName: "liner-notes.js",
  },
  enabled: true,
  status: {
    state: "ready",
    sources: { "liner-notes": { name: "曲目资料", actions: ["musicSearch", "musicComment"] } },
  },
};

it.each([false, true])(
  "opens liner notes from full-player metadata (simple=%s)",
  async (simple) => {
    const pinia = createPinia();
    const status = useStatusStore(pinia);
    const plugins = usePluginsStore(pinia);
    const media = useMediaStore(pinia);
    media.track = track;
    vi.spyOn(commentsClient, "sources").mockResolvedValue([
      { id: "builtin:netease", name: "网易云", kind: "builtin", platform: "netease" },
      { id: LINER_NOTES_SOURCE_ID, name: "曲目资料", kind: "plugin" },
    ]);
    const result = (type: string): MusicCommentResponse => ({
      ok: true,
      data: {
        list: [
          { id: type, userName: "MusicBrainz", text: type === "hot" ? "George Martin" : "1969" },
        ],
        total: 1,
        page: 1,
        limit: 20,
      },
    });
    const get = vi
      .spyOn(commentsClient, "get")
      .mockImplementation(async ({ type }) => result(type));
    let finish: (value: MusicCommentResponse) => void = () => {};
    get.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const wrapper = mount(
      {
        components: { PlayerData, MusicCommentsDialog },
        setup: () => ({
          simple,
          ...useTrackInfoShortcut(
            computed(() => media.track),
            ref(true),
          ),
        }),
        template:
          '<PlayerData :simple="simple" :track-info-ready="trackInfoReady" @open-track-info="openTrackInfo" /><MusicCommentsDialog />',
      },
      {
        global: {
          plugins: [
            pinia,
            createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": messages } }),
          ],
          stubs: {
            SButton: { template: "<button><slot /></button>" },
            SDialog: {
              props: ["open", "title"],
              template: "<section v-if='open'><h2>{{ title }}</h2><slot /></section>",
            },
            STabs: {
              props: ["tabs"],
              template:
                "<button v-for='tab in tabs' :key='tab.key' @click='$emit(\"update:modelValue\", tab.key)'>{{ tab.label }}</button>",
            },
            SMarquee: { template: "<span><slot /></span>" },
            SCard: { template: "<div><slot /></div>" },
            SPopover: true,
            SPopselect: true,
            SSelect: true,
            SLoading: true,
            IconLucideMic: true,
            IconLucideDisc3: true,
            IconLucideMessageCircleOff: true,
          },
        },
      },
    );

    try {
      const shortcut = () => wrapper.findAll('button[aria-label="曲目资料"]')[0];
      expect(shortcut()).toBeUndefined();
      plugins.list = [{ ...plugin, status: { state: "loading" } }];
      await flushPromises();
      expect(shortcut()).toBeUndefined();

      plugins.list = [plugin];
      await flushPromises();
      expect(get).toHaveBeenCalledTimes(1);
      expect(shortcut()).toBeUndefined();
      media.track = { ...track, cover: "https://example.com/cover.jpg" };
      await flushPromises();
      expect(get).toHaveBeenCalledTimes(1);
      finish(result("hot"));
      await flushPromises();
      expect(shortcut()?.text()).toBe("");
      await shortcut()!.trigger("click");
      await flushPromises();
      expect(get.mock.calls.map(([query]) => [query.sourceId, query.track.id, query.type])).toEqual(
        [
          [LINER_NOTES_SOURCE_ID, track.id, "hot"],
          [LINER_NOTES_SOURCE_ID, track.id, "new"],
        ],
      );
      expect(wrapper.get("h2").text()).toBe("「Come Together」的曲目资料");
      expect(wrapper.text()).toContain("George Martin");
      const editions = wrapper.findAll("button").find((button) => button.text() === "发行版本 (1)");
      await editions!.trigger("click");
      expect(wrapper.text()).toContain("1969");

      status.showComments({ ...track, id: "2", source: "local" });
      await flushPromises();
      expect(get.mock.lastCall?.[0]).toMatchObject({
        sourceId: "builtin:netease",
        track: { id: "2" },
      });
      expect(wrapper.get("h2").text()).toBe("「Come Together」的评论");
      expect(wrapper.text()).toContain("热门 (1)");

      get.mockResolvedValueOnce({ ok: true, data: { list: [], total: 0, page: 1, limit: 20 } });
      media.track = { ...track, id: "3" };
      await flushPromises();
      expect(get.mock.lastCall?.[0].track.id).toBe("3");
      expect(shortcut()).toBeUndefined();

      plugins.list = [{ ...plugin, enabled: false }];
      await flushPromises();
      expect(shortcut()).toBeUndefined();
    } finally {
      wrapper.unmount();
    }
  },
);
