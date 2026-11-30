import type { DownloadRequest } from "@shared/types/download";
import { resolveDownloadLyric } from "@/services/download/lyric";
import { buildDownloadLyric } from "@/utils/lyric/serialize";

export const prepareDownloadLyrics = async (
  payload: Pick<DownloadRequest, "track" | "tagOptions" | "lyricFileFormat">,
): Promise<Pick<DownloadRequest, "lyricText" | "ttmlText">> => {
  const { tagOptions } = payload;
  let lyricText: string | undefined;
  let ttmlText: string | undefined;
  if (tagOptions.embedLyric || tagOptions.writeLrc || tagOptions.saveTtml) {
    const lyric = await resolveDownloadLyric(payload.track);
    if (lyric) {
      const input = {
        content: lyric.content,
        translation: lyric.translation,
        translationFormat: lyric.translationFormat,
        romaji: lyric.romaji,
        romajiFormat: lyric.romajiFormat,
      };
      if (tagOptions.embedLyric || tagOptions.writeLrc) {
        lyricText = buildDownloadLyric(input, lyric.format, payload.lyricFileFormat) ?? undefined;
      }
      if (tagOptions.saveTtml) {
        ttmlText = buildDownloadLyric(input, lyric.format, "ttml") ?? undefined;
      }
    }
  }
  return { lyricText, ttmlText };
};
