import { createHash } from "node:crypto";
import path from "node:path";
import { sacdIsoPathFromVirtual } from "./localPhysicalSource";

const DISC_LABEL =
  /^(?:cd|disc|disk|sacd|dvd)\s*[-_. ]*0*(\d+)(?:\s*(?:of|\/)\s*\d+)?(?:\s*[-_.].*)?$/i;

const physicalPath = (value: string): string => sacdIsoPathFromVirtual(value) ?? value;

const discNumberFromLabel = (value: string): number | undefined => {
  const match = DISC_LABEL.exec(value.trim());
  if (!match) return undefined;
  const valueNumber = Number(match[1]);
  return Number.isInteger(valueNumber) && valueNumber > 0 ? valueNumber : undefined;
};

export const inferDiscNumberFromPath = (value: string | undefined): number | undefined => {
  if (!value) return undefined;
  const source = physicalPath(value);
  const parent = path.basename(path.dirname(source));
  const fromParent = discNumberFromLabel(parent);
  if (fromParent) return fromParent;

  const ext = path.extname(source);
  const stem = path.basename(source, ext);
  return discNumberFromLabel(stem);
};

export const localAlbumRoot = (value: string): string => {
  const source = physicalPath(value);
  let directory = path.dirname(source);
  if (discNumberFromLabel(path.basename(directory))) directory = path.dirname(directory);
  return path.resolve(directory);
};

export const localAlbumKey = (albumName: string, sourcePath: string): string =>
  `${albumName.trim()}\0${localAlbumRoot(sourcePath)}`;

export const createLocalAlbumIdFromKey = (key: string): string =>
  createHash("sha256").update(key).digest("hex").slice(0, 20);

export const createLocalAlbumId = (albumName: string, sourcePath: string): string =>
  createLocalAlbumIdFromKey(localAlbumKey(albumName, sourcePath));
