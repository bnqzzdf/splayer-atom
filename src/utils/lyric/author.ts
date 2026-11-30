import type { LyricFormat } from "@shared/types/lyrics";

export const extractLyricAuthors = (content: string, format: LyricFormat): string[] => {
  if (format === "ttml") {
    const logins = [...content.matchAll(/key="ttmlAuthorGithubLogin"\s+value="([^"]*)"/g)]
      .map((m) => m[1].trim())
      .filter(Boolean);
    if (logins.length > 0) {
      return Array.from(new Set(logins));
    }
    const bases = [...content.matchAll(/key="ttmlAuthorGithub"\s+value="([^"]*)"/g)]
      .map((m) => {
        const val = m[1].trim();
        const parts = val.split("/");
        return parts[parts.length - 1] || val;
      })
      .filter(Boolean);
    return Array.from(new Set(bases));
  }
  if (format === "lrc") {
    const match = content.match(/\[by:([^\]]+)\]/i)?.[1]?.trim();
    return match ? [match] : [];
  }
  return [];
};
