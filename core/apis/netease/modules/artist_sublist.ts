
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const artistSublist: NeteaseModule = (query, request) => {
  const data = {
    limit: query.limit ?? 50,
    offset: query.offset ?? 0,
    total: true,
  };
  return request("/api/artist/sublist", data, createOption(query, "weapi"));
};

export default artistSublist;
