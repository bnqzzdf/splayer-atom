
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const fmTrash: NeteaseModule = (query, request) => {
  const data = {
    songId: query.id,
    alg: query.alg ?? "RT",
    time: query.time ?? 25,
  };
  return request("/api/radio/trash/add", data, createOption(query, "weapi"));
};

export default fmTrash;
