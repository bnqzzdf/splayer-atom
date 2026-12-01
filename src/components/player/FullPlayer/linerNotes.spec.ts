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
import TrackInfoDialog from "./TrackInfoDialog.vue";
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
          {
            id: type,
            userName: "MusicBrainz",
            text: type === "hot" ? "George Martin" : "1969",
            reply:
              type === "hot"
                ? [
                    {
                      id: "wiki-link",
                      userName: "词条来源",
                      text: "https://zh.wikipedia.org/wiki/Abbey_Road",
                    },
                  ]
                : undefined,
          },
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
        components: { PlayerData, MusicCommentsDialog, TrackInfoDialog },
        setup: () => ({
          simple,
          ...useTrackInfoShortcut(
            computed(() => media.track),
            ref(true),
          ),
        }),
        template:
          '<PlayerData :simple="simple" :track-info-ready="trackInfoReady" @open-track-info="openTrackInfo" /><TrackInfoDialog v-model:open="trackInfoOpen" :request="trackInfoRequest" /><MusicCommentsDialog />',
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
            SSelect: {
              props: ["options"],
              template:
                "<select><option v-for='item in options' :key='item.value'>{{ item.label }}</option></select>",
            },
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
      expect(get).toHaveBeenCalledTimes(1);
      expect(status.commentsOpen).toBe(false);
      const info = wrapper.get("section");
      expect(info.get("h2").text()).toBe("曲目资料");
      expect(info.find("select").exists()).toBe(false);
      expect(info.text()).toContain("George Martin");
      expect(info.get("a").text()).toBe("词条来源");
      expect(info.get("a").attributes("href")).toBe("https://zh.wikipedia.org/wiki/Abbey_Road");
      const editions = info.findAll("button").find((button) => button.text() === "发行版本");
      await editions!.trigger("click");
      await flushPromises();
      expect(info.text()).toContain("1969");
      expect(get.mock.calls.map(([query]) => [query.sourceId, query.track.id, query.type])).toEqual(
        [
          [LINER_NOTES_SOURCE_ID, track.id, "hot"],
          [LINER_NOTES_SOURCE_ID, track.id, "new"],
        ],
      );

      status.showComments({ ...track, id: "2", source: "local" });
      await flushPromises();
      expect(get.mock.lastCall?.[0]).toMatchObject({
        sourceId: "builtin:netease",
        track: { id: "2" },
      });
      const comments = wrapper.findAll("section")[1]!;
      expect(comments.get("h2").text()).toBe("「Come Together」的评论");
      expect(comments.text()).toContain("热门 (1)");
      expect(comments.get("select").text()).toBe("网易云");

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
