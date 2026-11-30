
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const userSubcount: NeteaseModule = (query, request) =>
  request("/api/subcount", {}, createOption(query, "weapi"));

export default userSubcount;
