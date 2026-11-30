import { store } from "@main/store";


export const KG_GATEWAY_URL = "https://gateway.kugou.com";

export const KG_APPID = 1005;
export const KG_CLIENTVER = 20489;

export const KG_LITE_APPID = 3116;
export const KG_LITE_CLIENTVER = 11440;

export const isKugouConceptMode = (): boolean =>
  store.get("system.kugouLoginVersion") === "concept";

export const getKgAppid = (): number => (isKugouConceptMode() ? KG_LITE_APPID : KG_APPID);

export const getKgClientver = (): number =>
  isKugouConceptMode() ? KG_LITE_CLIENTVER : KG_CLIENTVER;

export const KG_MOBILECDN_URL = "http://mobilecdn.kugou.com/api/v3/search/song";

export const KG_SEARCH_URL = "https://songsearch.kugou.com/song_search_v2";

export const KG_LYRIC_SEARCH_URL = "http://lyrics.kugou.com/search";
export const KG_LYRIC_DOWNLOAD_URL = "http://lyrics.kugou.com/download";

export const KG_LYRIC_HEADERS: Record<string, string> = {
  "KG-RC": "1",
  "KG-THash": "expand_search_manager.cpp:852736169:451",
  "User-Agent": "KuGou2012-9020-ExpandSearchManager",
};

const ENTITY_MAP: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&#039;": "'",
};

export const decodeName = (str: string | null | undefined): string => {
  if (!str) return "";
  return str.replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;|&apos;|&#039;/g, (s) => ENTITY_MAP[s] ?? s);
};

export const secureUrl = (url: string | undefined): string =>
  url?.replace(/^http:\/\//, "https://") ?? "";

export const fillCover = (url: string | undefined, size = 300): string | undefined => {
  if (!url) return undefined;
  const replaced = url.replace(/\{size\}/g, String(size));
  return secureUrl(replaced);
};

export const formatSingerName = (
  singers: Array<{ name?: string }> | undefined,
  join = " / ",
): string => {
  if (!singers?.length) return "";
  return singers
    .map((s) => s.name)
    .filter((n): n is string => !!n)
    .map(decodeName)
    .join(join);
};

export const intervalToSeconds = (interval: string | number | undefined): number => {
  if (typeof interval === "number") return Math.floor(interval);
  if (!interval) return 0;
  const parts = String(interval).split(":").map(Number);
  let seconds = 0;
  let unit = 1;
  while (parts.length) {
    const v = parts.pop();
    if (Number.isFinite(v)) seconds += (v as number) * unit;
    unit *= 60;
  }
  return Math.floor(seconds);
};
