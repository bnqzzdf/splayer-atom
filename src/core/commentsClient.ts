import type {
  CommentSource,
  CommentsApi,
  MusicCommentQuery,
  MusicCommentResponse,
} from "@shared/types/comment";
import { toServerTrack } from "./controlAssets";
import { request } from "./controlClient";

export const LINER_NOTES_PLUGIN_ID = "atom.liner-notes";
export const LINER_NOTES_SOURCE = "liner-notes";
export const LINER_NOTES_SOURCE_ID = `plugin:${LINER_NOTES_PLUGIN_ID}:${LINER_NOTES_SOURCE}`;

export const commentsClient: CommentsApi = {
  sources: () => request<CommentSource[]>("/comments/sources"),
  get: (args: MusicCommentQuery) =>
    request<MusicCommentResponse>("/comments/music", {
      method: "POST",
      body: JSON.stringify({ ...args, track: toServerTrack(args.track) }),
    }).catch((error) => ({
      ok: false as const,
      error: error instanceof Error ? error.message : String(error),
    })),
};
