
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const search: NeteaseModule = (query, request) => {
  if (query.type && String(query.type) === "2000") {
    const voice = {
      keyword: query.keywords,
      scene: "normal",
      limit: query.limit ?? 30,
      offset: query.offset ?? 0,
    };
    return request("/api/search/voice/get", voice, createOption(query));
  }
  const data = {
    s: query.keywords,
    type: query.type ?? 1,
    limit: query.limit ?? 30,
    offset: query.offset ?? 0,
  };
  return request("/api/search/get", data, createOption(query));
};

export default search;
