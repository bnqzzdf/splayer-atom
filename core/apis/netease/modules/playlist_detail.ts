
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const playlistDetail: NeteaseModule = (query, request) => {
  const data = {
    id: query.id,
    n: 100000,
    s: query.s ?? 8,
  };
  return request("/api/v6/playlist/detail", data, createOption(query));
};

export default playlistDetail;
