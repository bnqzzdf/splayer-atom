
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const artistSongs: NeteaseModule = (query, request) => {
  const data = {
    id: query.id,
    private_cloud: "true",
    work_type: 1,
    order: query.order ?? "hot",
    offset: query.offset ?? 0,
    limit: query.limit ?? 50,
  };
  return request("/api/v1/artist/songs", data, createOption(query, "weapi"));
};

export default artistSongs;
