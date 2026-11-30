
import { existsSync } from "node:fs";
import path from "node:path";
import type { DownloadFolderScheme } from "@shared/types/download";

interface TemplateVars {
  artist: string;
  albumArtist?: string;
  title: string;
  album: string;
  track?: number;
  disc?: number;
}

const ILLEGAL = /[\\/:*?"<>|]/g;

export const sanitizeSegment = (name: string): string =>
  name
    .replace(ILLEGAL, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .trim();

export const truncateUtf8 = (value: string, maxBytes: number): string => {
  let result = "";
  for (const character of value) {
    const next = result + character;
    if (Buffer.byteLength(next, "utf8") > maxBytes) break;
    result = next;
  }
  return result.replace(/[ ._-]+$/, "").trim();
};

export const truncateFilename = (baseName: string, ext: string, maxBytes = 255): string =>
  truncateUtf8(baseName, Math.max(1, maxBytes - Buffer.byteLength(ext, "utf8")));

const fillTemplate = (template: string, vars: TemplateVars): string =>
  template
    .replace(/\{artist\}/g, vars.artist)
    .replace(/\{title\}/g, vars.title)
    .replace(/\{album\}/g, vars.album);

const folderSegments = (scheme: DownloadFolderScheme, vars: TemplateVars): string[] => {
  const albumArtist = vars.albumArtist || vars.artist || "Unknown Artist";
  const album = vars.album || "Unknown Album";
  const legacyScheme = scheme as string;
  const raw =
    scheme === "album" || legacyScheme === "artist-album"
      ? [albumArtist, album]
      : scheme === "album-disc"
        ? [albumArtist, album, vars.disc && vars.disc > 0 ? `CD ${vars.disc}` : ""]
        : legacyScheme === "artist"
          ? [vars.artist || "Unknown Artist"]
          : [];
  return raw.map((segment) => truncateUtf8(sanitizeSegment(segment), 255)).filter(Boolean);
};

export const renderDownloadPath = (
  scheme: DownloadFolderScheme,
  fileTemplate: string,
  vars: TemplateVars,
): { relDir: string; baseName: string } => {
  const titleName =
    sanitizeSegment(fillTemplate(fileTemplate, vars)) || sanitizeSegment(vars.title) || "untitled";
  const numberPrefix =
    vars.track && vars.track > 0
      ? `${vars.disc && vars.disc > 0 ? `${String(vars.disc).padStart(2, "0")}-` : ""}${String(vars.track).padStart(2, "0")} `
      : "";
  return {
    relDir: folderSegments(scheme, vars).join("/"),
    baseName: `${numberPrefix}${titleName}`,
  };
};

export const dedupePath = (pathWithoutExt: string, ext: string): string => {
  const directory = path.dirname(pathWithoutExt);
  const baseName = path.basename(pathWithoutExt);
  const buildTarget = (suffix: string): string => {
    const suffixBytes = Buffer.byteLength(suffix, "utf8");
    const baseBudget = Math.max(1, 255 - Buffer.byteLength(ext, "utf8") - suffixBytes);
    return path.join(directory, `${truncateUtf8(baseName, baseBudget)}${suffix}${ext}`);
  };
  let target = buildTarget("");
  for (let seq = 2; existsSync(target); seq++) {
    target = buildTarget(` (${seq})`);
  }
  return target;
};

const MIME_EXT: Record<string, string> = {
  "audio/flac": ".flac",
  "audio/x-flac": ".flac",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/aac": ".aac",
  "audio/ogg": ".ogg",
  "audio/opus": ".opus",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
};

const KNOWN_EXTS = new Set([
  ".flac",
  ".mp3",
  ".m4a",
  ".aac",
  ".ogg",
  ".opus",
  ".wav",
  ".ape",
  ".wv",
  ".aiff",
]);

export const extensionFromDisposition = (disposition: string | null): string | undefined => {
  if (!disposition) return undefined;
  const parameter = (name: string): string | undefined => {
    const match = disposition.match(
      new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;]*))`, "i"),
    );
    return (match?.[1] ?? match?.[2])?.trim();
  };
  const encoded = parameter("filename\\*");
  if (encoded) {
    const parts = encoded.match(/^([^']*)'[^']*'(.*)$/);
    if (!parts || /^utf-8$/i.test(parts[1])) {
      try {
        const ext = path.extname(decodeURIComponent(parts ? parts[2] : encoded)).toLowerCase();
        if (KNOWN_EXTS.has(ext)) return ext;
      } catch {
      }
    }
  }
  const filename = parameter("filename");
  if (!filename) return undefined;
  const ext = path.extname(filename).toLowerCase();
  return KNOWN_EXTS.has(ext) ? ext : undefined;
};

export const resolveExtension = (
  declaredFormat: string | undefined,
  contentType: string | null,
  url: string,
  contentDisposition: string | null = null,
  fallback = ".mp3",
): string => {
  if (declaredFormat) {
    const ext = declaredFormat.startsWith(".") ? declaredFormat : `.${declaredFormat}`;
    if (KNOWN_EXTS.has(ext.toLowerCase())) return ext.toLowerCase();
  }
  const responseExt = extensionFromDisposition(contentDisposition);
  if (responseExt) return responseExt;
  if (contentType) {
    const mime = contentType.split(";")[0].trim().toLowerCase();
    if (MIME_EXT[mime]) return MIME_EXT[mime];
  }
  const match = url.split("?")[0].match(/\.([a-z0-9]{2,5})$/i);
  if (match) {
    const ext = `.${match[1].toLowerCase()}`;
    if (KNOWN_EXTS.has(ext)) return ext;
  }
  return fallback;
};
