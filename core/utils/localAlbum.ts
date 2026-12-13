import { createHash } from "node:crypto";
import path from "node:path";
import { sacdIsoPathFromVirtual } from "./localPhysicalSource";

const DISC_LABEL =
  /^(?:cd|disc|disk|sacd|dvd|vol\.?|volume|part|book)\s*[-_. ]*(?:0*(\d+)|([ivxlcdm]+))(?:\s*(?:of|\/)\s*(?:\d+|[ivxlcdm]+))?(?:\s*[-_.:\s].*)?$/i;

const BOX_DIR_LABEL =
  /^(?:box|set|cd|disc|disk|sacd|dvd|vol\.?|volume|part|book)\s*[-_. ]*(?:\d+|[ivxlcdm]+)(?:\s*(?:of|\/)\s*(?:\d+|[ivxlcdm]+))?(?:\s*[-_.:\s].*)?$/i;

const physicalPath = (value: string): string => sacdIsoPathFromVirtual(value) ?? value;

const romanToInt = (roman: string): number | undefined => {
  const upper = roman.toUpperCase();
  if (!/^[IVXLCDM]+$/.test(upper)) return undefined;
  const values: Record<string, number> = {
    I: 1,
    V: 5,
    X: 10,
    L: 50,
    C: 100,
    D: 500,
    M: 1000,
  };
  let total = 0;
  let prev = 0;
  for (let i = upper.length - 1; i >= 0; i--) {
    const cur = values[upper[i]!]!;
    total += cur < prev ? -cur : cur;
    prev = cur;
  }
  return total > 0 && total <= 200 ? total : undefined;
};

export const discNumberFromLabel = (value: string): number | undefined => {
  const match = DISC_LABEL.exec(value.trim());
  if (!match) return undefined;
  if (match[1]) {
    const valueNumber = Number(match[1]);
    return Number.isInteger(valueNumber) && valueNumber > 0 ? valueNumber : undefined;
  }
  if (match[2]) return romanToInt(match[2]);
  return undefined;
};

export const isDiscDirectoryName = (value: string): boolean =>
  discNumberFromLabel(value) !== undefined || BOX_DIR_LABEL.test(value.trim());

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
  for (let depth = 0; depth < 2; depth++) {
    const base = path.basename(directory);
    const parent = path.dirname(directory);
    if (!base || parent === directory) break;
    if (depth === 0 ? discNumberFromLabel(base) !== undefined : isDiscDirectoryName(base)) {
      directory = parent;
    } else {
      break;
    }
  }
  return path.resolve(directory);
};

export const localAlbumKey = (albumName: string, sourcePath: string): string =>
  `${albumName.trim()}\0${localAlbumRoot(sourcePath)}`;

export const createLocalAlbumIdFromKey = (key: string): string =>
  createHash("sha256").update(key).digest("hex").slice(0, 20);

export const createLocalAlbumId = (albumName: string, sourcePath: string): string =>
  createLocalAlbumIdFromKey(localAlbumKey(albumName, sourcePath));
