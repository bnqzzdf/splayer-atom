
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const artistAlbum: NeteaseModule = (query, request) => {
  const data = {
    limit: query.limit ?? 30,
    offset: query.offset ?? 0,
    total: true,
  };
  return request(`/api/artist/albums/${query.id}`, data, createOption(query, "weapi"));
};

export default artistAlbum;
