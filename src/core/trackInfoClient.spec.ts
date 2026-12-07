import type { MusicCommentItem } from "@shared/types/comment";
import type { PluginAction, PluginInfo } from "@shared/types/plugin";
import type { Track } from "@shared/types/player";
import { expect, it, vi } from "vitest";
import { commentsClient, LINER_NOTES_SOURCE_ID } from "./commentsClient";
import { request } from "./controlClient";
import { getTrackInfoProviders, trackInfoClient } from "./trackInfoClient";

vi.mock("./controlClient", () => ({ request: vi.fn() }));

const source = (
  id: string,
  apiLevel: number,
  key: string,
  actions: PluginAction[],
): PluginInfo => ({
  enabled: true,
  manifest: {
    id,
    apiLevel,
    name: "Source",
    version: "1",
    hash: "sha",
    installedAt: 0,
    fileName: "source.js",
    grant: [],
  },
  status: { state: "ready", sources: { [key]: { name: "Source", actions } } },
});

const track: Track = {
  id: "private-id",
  source: "local",
  path: "/music/folder/song.flac",
  title: "Come Together",
  duration: 259000,
  artists: [{ name: "The Beatles" }],
};

it("discovers native providers independently of the legacy adapter and respects enabled status", () => {
  const plugins = [
    source("atom.liner-notes", 3, "liner-notes", ["musicSearch", "musicComment"]),
    source("local.facts", 4, "facts", ["trackInfo"]),
    { ...source("other.facts", 4, "facts", ["trackInfo"]), enabled: false },
    source("legacy.comments", 3, "comments", ["musicSearch", "musicComment"]),
  ];
  expect(
    getTrackInfoProviders(plugins).map(({ pluginId, legacy, editions }) => ({
      pluginId,
      legacy,
      editions,
    })),
  ).toEqual([
    { pluginId: "atom.liner-notes", legacy: true, editions: true },
    { pluginId: "local.facts", legacy: false, editions: false },
  ]);
});

it("projects a native lookup without local paths and converts existing comment-shaped notes", async () => {
  const [native] = getTrackInfoProviders([source("local.facts", 4, "facts", ["trackInfo"])]);
  vi.mocked(request).mockResolvedValue({ status: "empty" });
  await expect(trackInfoClient.get(native, track, "overview")).resolves.toEqual({
    status: "empty",
  });
  const [path, init] = vi.mocked(request).mock.lastCall!;
  expect(path).toBe("/plugins/track-info");
  expect(JSON.parse(String(init?.body))).toEqual({
    pluginId: "local.facts",
    source: "facts",
    section: "overview",
    track: {
      title: "Come Together",
      artists: ["The Beatles"],
      durationMs: 259000,
      source: "local",
    },
  });

  const [legacy] = getTrackInfoProviders([
    source("atom.liner-notes", 3, "liner-notes", ["musicSearch", "musicComment"]),
  ]);
  const truncated = { id: null, userName: null, text: null } as unknown as MusicCommentItem;
  const get = vi.spyOn(commentsClient, "get").mockResolvedValue({
    ok: true,
    data: {
      list: [
        {
          id: "wiki",
          userName: "Wiki",
          text: "About the recording",
          reply: [
            { id: "source", userName: "Source", text: "https://example.org" },
            { id: "work", userName: "Work", text: "Come Together" },
          ],
        },
        truncated,
      ],
      total: 1,
      page: 1,
      limit: 50,
    },
  });
  await expect(trackInfoClient.get(legacy, track, "overview")).resolves.toMatchObject({
    status: "ok",
    entries: [
      {
        id: "wiki",
        title: "Wiki",
        links: [{ label: "Source", url: "https://example.org/" }],
        facts: [{ label: "Work", value: "Come Together" }],
      },
    ],
  });
  expect(get).toHaveBeenCalledWith(
    expect.objectContaining({ sourceId: LINER_NOTES_SOURCE_ID, type: "hot" }),
  );

  get.mockResolvedValueOnce({
    ok: true,
    data: { list: [truncated], total: 1, page: 1, limit: 50 },
  });
  await expect(trackInfoClient.get(legacy, track, "editions")).resolves.toEqual({ status: "empty" });
});
