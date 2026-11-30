
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const recommendResource: NeteaseModule = (query, request) => {
  return request("/api/v1/discovery/recommend/resource", {}, createOption(query, "weapi"));
};

export default recommendResource;
