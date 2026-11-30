
import { createOption } from "../core/option";
import { NeteaseRequestError } from "../core/request";
import type { NeteaseModule } from "../core/types";

const playlistTracks: NeteaseModule = async (query, request) => {
  const tracks = String(query.tracks ?? "").split(",");
  const buildData = (ids: string[]) => ({
    op: query.op,
    pid: query.pid,
    trackIds: JSON.stringify(ids),
    imme: "true",
  });
  try {
    return await request("/api/playlist/manipulate/tracks", buildData(tracks), createOption(query));
  } catch (err) {
    if (err instanceof NeteaseRequestError && err.response.body?.code === 512) {
      return request(
        "/api/playlist/manipulate/tracks",
        buildData([...tracks, ...tracks]),
        createOption(query),
      );
    }
    throw err;
  }
};

export default playlistTracks;
