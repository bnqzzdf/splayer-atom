
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const albumSublist: NeteaseModule = (query, request) => {
  const data = {
    limit: query.limit ?? 50,
    offset: query.offset ?? 0,
    total: true,
  };
  return request("/api/album/sublist", data, createOption(query, "weapi"));
};

export default albumSublist;
