import path from "node:path";

export const resolveCacheUrl = (
  url: string | undefined | null,
  root: string,
): string | undefined => {
  if (!url?.startsWith("cache://")) return undefined;
  let relative: string;
  try {
    relative = decodeURIComponent(url.slice("cache://".length).split("?")[0]);
  } catch {
    return undefined;
  }
  const resolved = path.resolve(root, relative);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (resolved === root || !resolved.startsWith(rootWithSep)) return undefined;
  return resolved;
};
