import path from "node:path";
import { resolveCoreDirectory } from "@main/services/coreFilesystem";

export const normalizeScanRoot = async (dir: string): Promise<string> => {
  try {
    return await resolveCoreDirectory(dir);
  } catch {
    return path.resolve(dir);
  }
};

const contains = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
};

export const scanRootsOverlap = (a: string, b: string): boolean => contains(a, b) || contains(b, a);

export const hasNestedScanRoots = (dirs: string[]): boolean =>
  dirs.some((root, index) => dirs.slice(0, index).some((other) => scanRootsOverlap(root, other)));
