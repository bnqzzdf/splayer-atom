
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const albumSub: NeteaseModule = (query, request) => {
  const path = query.t === 2 ? "/api/album/unsub" : "/api/album/sub";
  const data = { id: query.id };
  return request(path, data, createOption(query, "weapi"));
};

export default albumSub;
