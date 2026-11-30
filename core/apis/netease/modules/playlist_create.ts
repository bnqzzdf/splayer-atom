
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const playlistCreate: NeteaseModule = (query, request) => {
  const data = {
    name: query.name,
    privacy: query.privacy ?? 0,
    type: query.type ?? "NORMAL",
  };
  return request("/api/playlist/create", data, createOption(query, "weapi"));
};

export default playlistCreate;
