
import { qmRequest } from "../core/request";
import type { QMModule } from "../core/types";

interface RawToplist {
  topId?: number;
  title?: string;
  titleDetail?: string;
  intro?: string;
  updateTime?: string;
  totalNum?: number;
  listenNum?: number;
  headPicUrl?: string;
  frontPicUrl?: string;
  mbFrontPicUrl?: string;
  mbHeadPicUrl?: string;
  pic?: string;
  song?: Array<{ cover?: string }>;
}

interface RawGroup {
  groupId?: number;
  groupName?: string;
  toplist?: RawToplist[];
}

const toplist: QMModule = async () => {
  const data = await qmRequest<{ group?: RawGroup[] }>(
    "musicToplist.ToplistInfoServer",
    "GetAll",
    {},
  );

  const groups = (data?.group ?? [])
    .map((group) => {
      const items = (group.toplist ?? [])
        .map((item) => {
          const id = item.topId != null ? String(item.topId) : "";
          const name = item.title ?? "";
          if (!id || !name) return null;
          const cover =
            item.headPicUrl ||
            item.mbHeadPicUrl ||
            item.frontPicUrl ||
            item.mbFrontPicUrl ||
            item.pic ||
            item.song?.[0]?.cover ||
            "";
          return {
            id,
            name,
            cover: cover.replace(/^http:\/\//, "https://"),
            total: item.totalNum ?? 0,
            playCount: item.listenNum ?? 0,
            updateTime: item.updateTime ?? "",
            description: item.intro ?? "",
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      return {
        id: group.groupId != null ? String(group.groupId) : "",
        name: group.groupName ?? "",
        items,
      };
    })
    .filter((group) => group.items.length > 0);

  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  return { code: 200, total, groups };
};

export default toplist;
