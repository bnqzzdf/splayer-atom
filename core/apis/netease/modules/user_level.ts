
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const userLevel: NeteaseModule = (query, request) =>
  request("/api/user/level", {}, createOption(query, "weapi"));

export default userLevel;
