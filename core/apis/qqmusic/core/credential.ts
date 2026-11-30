export interface QQMusicCredential {
  musickey?: string;
  musicid?: number | string;
  str_musicid?: string;
  refresh_key?: string;
  refresh_token?: string;
  access_token?: string;
  encryptUin?: string;
  openid?: string;
  unionid?: string;
  expired_at?: number;
  musickeyCreateTime?: number;
  keyExpiresIn?: number;
  loginType?: number;
  nick?: string;
  nickname?: string;
  logo?: string;
  avatarUrl?: string;
}

export const sessionToCookieHeader = (session: Record<string, string>): string | undefined => {
  const entries = Object.entries(session).filter(([_, value]) => !!value);
  return entries.length > 0
    ? entries.map(([key, value]) => `${key}=${value}`).join("; ")
    : undefined;
};

export const getCredentialMusicId = (credential: QQMusicCredential, fallback = ""): string =>
  String(credential.str_musicid || credential.musicid || fallback).replace(/^o/, "");

export const credentialToSession = (
  credential: QQMusicCredential,
  loginType: 1 | 2,
  fallbackMusicId = "",
): Record<string, string> => {
  const musicId = getCredentialMusicId(credential, fallbackMusicId);
  const session: Record<string, string> = {
    uin: musicId,
    qm_str_musicid: musicId,
    qm_keyst: credential.musickey || "",
    qqmusic_key: credential.musickey || "",
    tmeLoginType: String(credential.loginType || loginType),
  };

  if (loginType === 1) session.wxuin = musicId;
  if (credential.encryptUin) session.euin = credential.encryptUin;
  if (credential.openid)
    session[loginType === 1 ? "wxopenid" : "psrf_qqopenid"] = credential.openid;
  if (credential.unionid) session.psrf_qqunionid = credential.unionid;
  if (credential.refresh_token)
    session[loginType === 1 ? "wxrefresh_token" : "psrf_qqrefresh_token"] =
      credential.refresh_token;
  if (credential.access_token) session.psrf_qqaccess_token = credential.access_token;
  if (credential.refresh_key) session.qm_refresh_key = credential.refresh_key;
  if (credential.expired_at) session.psrf_access_token_expiresAt = String(credential.expired_at);
  if (credential.musickeyCreateTime)
    session.psrf_musickey_createtime = String(credential.musickeyCreateTime);
  if (credential.keyExpiresIn) session.qm_key_expires_in = String(credential.keyExpiresIn);

  return session;
};
