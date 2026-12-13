import type { PlaybackTheme, PluginMenuItem, PluginMenuLocation } from "@shared/types/plugin";
import type { TrackInfoContext, TrackInfoEntry, TrackInfoResult } from "@shared/types/trackInfo";

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown, limit = 160): string =>
  typeof value === "string" ? value.trim().slice(0, limit) : "";

const list = (value: unknown, limit: number): unknown[] =>
  Array.isArray(value) ? value.slice(0, limit) : [];

const url = (value: unknown): string => {
  try {
    const parsed = new URL(text(value, 2000));
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? parsed.href : "";
  } catch {
    return "";
  }
};

const luminance = (hex: string): number => {
  const components = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const [r, g, b] = components.map((component) =>
    component <= 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const readable = (background: string[], foreground: "light" | "dark"): boolean => {
  const text = luminance(foreground === "light" ? "#fafafb" : "#121519");
  return background.every((color) => {
    const base = luminance(color);
    return (Math.max(base, text) + 0.05) / (Math.min(base, text) + 0.05) >= 4.5;
  });
};

export const sanitizePlaybackThemes = (value: unknown): PlaybackTheme[] => {
  const result: PlaybackTheme[] = [];
  for (const item of list(value, 12)) {
    const { id, label, background, foreground, coverShape, motion } = object(item);
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) || !text(label)) continue;
    const [start, end] = list(background, 2);
    if (
      typeof start !== "string" ||
      typeof end !== "string" ||
      !/^#[0-9a-f]{6}$/i.test(start) ||
      !/^#[0-9a-f]{6}$/i.test(end) ||
      result.some((theme) => theme.id === id)
    )
      continue;
    const preferred = foreground === "dark" ? "dark" : "light";
    const alternative = preferred === "dark" ? "light" : "dark";
    const colors = [start, end] as [string, string];
    const textColor = readable(colors, preferred)
      ? preferred
      : readable(colors, alternative)
        ? alternative
        : null;
    if (!textColor) continue;
    result.push({
      id,
      label: text(label),
      background: colors,
      foreground: textColor,
      coverShape: coverShape === "square" || coverShape === "circle" ? coverShape : "rounded",
      motion: motion === "drift" ? "drift" : "still",
    });
  }
  return result;
};

export const menuLocations = (item: PluginMenuItem, apiLevel: number): PluginMenuLocation[] =>
  apiLevel < 4 || !Array.isArray(item.locations)
    ? ["trackMenu"]
    : item.locations.filter((location) => location === "trackMenu" || location === "nowPlaying");

export const readTrackInfoContext = (value: unknown): TrackInfoContext | null => {
  const track = object(value);
  const title = text(track.title, 1024);
  const source = text(track.source, 48);
  if (!title || !source) return null;
  const positiveInt = (raw: unknown): number | undefined =>
    typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? raw : undefined;
  const result: TrackInfoContext = {
    title,
    source,
    artists: list(track.artists, 16)
      .map((name) => text(name))
      .filter(Boolean),
    album: text(track.album, 512) || undefined,
    durationMs:
      typeof track.durationMs === "number" && Number.isFinite(track.durationMs)
        ? Math.max(0, track.durationMs)
        : 0,
    platformId:
      source === "local" || source === "streaming"
        ? undefined
        : text(track.platformId) || undefined,
  };
  const composer = text(track.composer, 256);
  const work = text(track.work, 512);
  const movement = text(track.movement, 512);
  const catalogNumber = text(track.catalogNumber, 128);
  const conductor = text(track.conductor, 256);
  const ensemble = text(track.ensemble, 256);
  const disc = positiveInt(track.disc);
  const trackNum = positiveInt(track.track);
  const mbWorkId = text(track.mbWorkId, 64);
  const mbRecordingId = text(track.mbRecordingId, 64);
  const mbReleaseId = text(track.mbReleaseId, 64);
  if (composer) result.composer = composer;
  if (work) result.work = work;
  if (movement) result.movement = movement;
  if (catalogNumber) result.catalogNumber = catalogNumber;
  if (conductor) result.conductor = conductor;
  if (ensemble) result.ensemble = ensemble;
  if (disc !== undefined) result.disc = disc;
  if (trackNum !== undefined) result.track = trackNum;
  if (mbWorkId) result.mbWorkId = mbWorkId;
  if (mbRecordingId) result.mbRecordingId = mbRecordingId;
  if (mbReleaseId) result.mbReleaseId = mbReleaseId;
  return result;
};

export const sanitizeTrackInfoResult = (value: unknown): TrackInfoResult => {
  const result = object(value);
  if (result.status === "empty") return { status: "empty" };
  if (result.status !== "ok" || !Array.isArray(result.entries)) return { status: "unavailable" };
  const entries: TrackInfoEntry[] = [];
  for (const value of list(result.entries, 50)) {
    const item = object(value);
    const id = text(item.id);
    const title = text(item.title);
    if (!id || !title || entries.some((entry) => entry.id === id)) continue;
    const links = list(item.links, 8)
      .map((link) => ({
        label: text(object(link).label),
        url: url(object(link).url),
      }))
      .filter((link) => link.label && link.url);
    const facts = list(item.facts, 24)
      .map((fact) => ({
        label: text(object(fact).label),
        value: text(object(fact).value, 512),
      }))
      .filter((fact) => fact.label && fact.value);
    entries.push({
      id,
      title,
      text: text(item.text, 12_000) || undefined,
      thumbnail: url(item.thumbnail) || undefined,
      images: list(item.images, 12).map(url).filter(Boolean),
      facts,
      links,
    });
  }
  return entries.length ? { status: "ok", entries } : { status: "empty" };
};
