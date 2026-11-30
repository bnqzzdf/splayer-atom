
import { cookieToJson } from "../core/cookie";
import { createOption } from "../core/option";
import type { NeteaseModule } from "../core/types";

const song_url: NeteaseModule = (query, request) => {
  const ids = query.id ?? query.ids;
  const level = String(query.level ?? "exhigh");
  const data: Record<string, unknown> = {
    ids: `[${String(ids).split(",").join(",")}]`,
    level,
    encodeType: "flac",
  };
  if (level === "sky") {
    data.immerseType = query.immerseType ?? "c51";
  }
  const option = createOption(query, "xeapi");
  if (level === "vivid") {
    data.encodeType = "mp3";
    const cookie = option.cookie;
    option.cookie = {
      ...(typeof cookie === "string" ? cookieToJson(cookie) : cookie),
      os: "android",
      appver: "9.5.61",
    };
  }
  return request("/api/song/enhance/player/url/v1", data, option);
};

export default song_url;
