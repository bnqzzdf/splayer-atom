
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const song_download_url: NeteaseModule = (query, request) => {
  const data = {
    id: query.id,
    level: query.level ?? "exhigh",
  };
  return request("/api/song/enhance/download/url/v1", data, createOption(query));
};

export default song_download_url;
