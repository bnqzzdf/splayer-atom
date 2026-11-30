
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const likelist: NeteaseModule = (query, request) => {
  const data = { uid: query.uid };
  return request("/api/song/like/get", data, createOption(query, "weapi"));
};

export default likelist;
