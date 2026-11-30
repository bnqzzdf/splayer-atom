import type { Track } from "./player";
import type { Platform } from "./platform";

export type CommentSourceKind = "builtin" | "plugin";

export type CommentTab = "hot" | "new";

export interface CommentSource {
  id: string;
  name: string;
  kind: CommentSourceKind;
  platform?: Platform;
  tabs?: CommentTab[];
  pluginId?: string;
  pluginSource?: string;
}

export interface MusicCommentItem {
  id: string;
  userId?: string;
  userName: string;
  avatar?: string;
  text: string;
  time?: number;
  location?: string;
  likedCount?: number;
  images?: string[];
  replyTotal?: number;
  reply?: MusicCommentItem[];
  hasMoreReply?: boolean;
}

export interface MusicCommentPage {
  list: MusicCommentItem[];
  total: number;
  page: number;
  limit: number;
  nextCursor?: string;
}

export interface MusicCommentQuery {
  sourceId: string;
  track: Track;
  type: CommentTab;
  page: number;
  limit: number;
  cursor?: string;
}

export type MusicCommentResponse =
  { ok: true; data: MusicCommentPage } | { ok: false; error: string };

export interface CommentsApi {
  sources: () => Promise<CommentSource[]>;
  get: (args: MusicCommentQuery) => Promise<MusicCommentResponse>;
}
