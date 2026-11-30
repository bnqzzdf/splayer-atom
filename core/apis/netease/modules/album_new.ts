
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const ALBUM_AREAS = new Set(["ALL", "ZH", "EA", "KR", "JP"]);

const albumNew: NeteaseModule = (query, request) => {
  const area = String(query.area ?? "ALL").toUpperCase();
  const data = {
    area: ALBUM_AREAS.has(area) ? area : "ALL",
    offset: Number(query.offset ?? 0) || 0,
    total: true,
    limit: query.limit ?? 30,
  };
  return request("/api/album/new", data, createOption(query, "weapi"));
};

export default albumNew;
