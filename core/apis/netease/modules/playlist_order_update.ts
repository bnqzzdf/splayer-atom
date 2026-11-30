
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const playlistOrderUpdate: NeteaseModule = (query, request) => {
  const data = { ids: query.ids };
  return request("/api/playlist/order/update", data, createOption(query, "weapi"));
};

export default playlistOrderUpdate;
