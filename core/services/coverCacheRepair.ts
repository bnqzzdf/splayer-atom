import path from "node:path";
import fs from "node:fs/promises";
import { getCoverSourcePath } from "@main/database";
import { toCacheUrl } from "@main/atom/cacheUrl";
import { getCoverCacheDir } from "@main/utils/config";
import { sacdIsoPathFromVirtual } from "@main/utils/localPhysicalSource";
import { libraryLog } from "@main/utils/logger";
import { getEngine } from "./engine";

const GENERATED_COVER_FILE = /^(?:cover|directory_cover)_[0-9a-f]{16}_thumb\.jpg$/i;
const repairs = new Map<string, Promise<boolean>>();
const waitQueue: Array<() => void> = [];
const MAX_CONCURRENT_REPAIRS = 4;
const MAX_QUEUED_REPAIRS = 64;
const REPAIR_WAIT_MS = 6_000;
let activeRepairs = 0;

const repair = async (filename: string): Promise<boolean> => {
  if (!GENERATED_COVER_FILE.test(filename) || path.basename(filename) !== filename) return false;
  const cover = `cache://covers/${filename}`;
  const source = getCoverSourcePath(cover);
  if (!source) return false;
  const physicalSource = sacdIsoPathFromVirtual(source) ?? source;
  try {
    const scanned = await getEngine().probeScannedTrack(physicalSource, getCoverCacheDir());
    const regenerated = toCacheUrl(scanned.cover);
    if (!regenerated || !scanned.cover) return false;
    if (regenerated !== cover) {
      await fs.mkdir(getCoverCacheDir(), { recursive: true });
      await fs.copyFile(scanned.cover, path.join(getCoverCacheDir(), filename));
    }
    return true;
  } catch (error) {
    libraryLog.warn(`重建封面缓存失败 [${physicalSource}]: ${String(error)}`);
    return false;
  }
};

const enqueueRepair = (filename: string): Promise<boolean> => {
  const run = (): Promise<boolean> => {
    activeRepairs++;
    return repair(filename).finally(() => {
      repairs.delete(filename);
      activeRepairs--;
      const next = waitQueue.shift();
      if (next) next();
    });
  };

  if (activeRepairs < MAX_CONCURRENT_REPAIRS) return run();
  if (waitQueue.length >= MAX_QUEUED_REPAIRS) return Promise.resolve(false);

  return new Promise<boolean>((resolve) => {
    waitQueue.push(() => {
      void run().then(resolve, () => resolve(false));
    });
  });
};

export const repairMissingCoverCache = (filename: string): Promise<boolean> => {
  let pending = repairs.get(filename);
  if (!pending) {
    pending = enqueueRepair(filename);
    if (activeRepairs > 0 || waitQueue.length > 0) {
      repairs.set(filename, pending);
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    pending,
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), REPAIR_WAIT_MS);
      timer.unref();
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
};
