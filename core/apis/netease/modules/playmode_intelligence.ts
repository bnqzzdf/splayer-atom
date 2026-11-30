
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const playmodeIntelligence: NeteaseModule = (query, request) => {
  const data = {
    songId: query.id,
    type: "fromPlayOne",
    playlistId: query.pid,
    startMusicId: query.sid ?? query.id,
    count: query.count ?? 1,
  };
  return request("/api/playmode/intelligence/list", data, createOption(query, "weapi"));
};

export default playmodeIntelligence;
