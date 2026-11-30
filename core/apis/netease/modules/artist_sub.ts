
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const artistSub: NeteaseModule = (query, request) => {
  const path = query.t === 2 ? "/api/artist/unsub" : "/api/artist/sub";
  const data = { artistId: query.id, artistIds: `[${query.id}]` };
  return request(path, data, createOption(query, "weapi"));
};

export default artistSub;
