
export interface UserProfile {
  userId: number;
  nickname: string;
  avatarUrl?: string;
  backgroundUrl?: string;
  signature?: string;
  vipType?: number;
  gender?: number;
  province?: number;
  city?: number;
}

export interface UserSubcount {
  createdPlaylistCount: number;
  subPlaylistCount: number;
  artistCount: number;
}
