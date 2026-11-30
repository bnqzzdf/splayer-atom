
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const comment_music: NeteaseModule = (query, request) => {
  const data = {
    rid: query.id,
    limit: query.limit ?? 20,
    offset: query.offset ?? 0,
    beforeTime: query.before ?? 0,
  };
  return request(
    `/api/v1/resource/comments/R_SO_4_${query.id}`,
    data,
    createOption(query, "weapi"),
  );
};

export default comment_music;
