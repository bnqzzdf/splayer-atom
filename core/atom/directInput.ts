import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeExactHttpInput } from "@main/atom/exactInput";
import { playerLog } from "@main/utils/logger";

interface InFlightMaterialization {
  controller: AbortController;
  promise: Promise<string>;
}

const inFlight = new Map<string, InFlightMaterialization>();

const tempRoot = (): string =>
  path.join(os.tmpdir(), "splayer-atom-direct-input", String(process.pid));

const extensionForSource = (source: string): string => {
  try {
    const ext = path.extname(new URL(source).pathname).toLowerCase();
    if (/^\.[a-z0-9]{1,8}$/.test(ext)) return ext;
  } catch {}
  return ".audio";
};

const materializedPath = (source: string): string => {
  const hash = crypto.createHash("sha1").update(source).digest("hex").slice(0, 20);
  return path.join(tempRoot(), `${hash}${extensionForSource(source)}`);
};

const isReusable = async (filePath: string): Promise<boolean> => {
  try {
    const stat = await fsp.stat(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
};

export const materializeDirectInput = async (source: string): Promise<string> => {
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    throw new Error("Direct input materialization 仅接受 HTTP(S) 音源");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Direct input materialization 仅接受 HTTP(S) 音源");
  }

  const finalPath = materializedPath(source);
  if (await isReusable(finalPath)) return finalPath;

  const existing = inFlight.get(source);
  if (existing) return existing.promise;

  const controller = new AbortController();
  const promise = writeExactHttpInput(source, finalPath, controller.signal)
    .then(({ format }) => {
      playerLog.debug(`Direct 在线输入格式探测: ${format} (${source})`);
      return finalPath;
    })
    .finally(() => inFlight.delete(source));
  inFlight.set(source, { controller, promise });
  return promise;
};

export const discardDirectInput = async (filePath: string): Promise<void> => {
  const root = path.resolve(tempRoot());
  const candidate = path.resolve(filePath);
  if (!candidate.startsWith(`${root}${path.sep}`)) return;
  await fsp.rm(candidate, { force: true }).catch(() => {});
};

export const pruneDirectInputs = async (keepPath: string): Promise<void> => {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(tempRoot(), { withFileTypes: true });
  } catch {
    return;
  }
  const keep = path.resolve(keepPath);
  await Promise.all(
    entries.map(async (entry) => {
      if (!entry.isFile() || entry.name.endsWith(".part")) return;
      const filePath = path.resolve(tempRoot(), entry.name);
      if (filePath === keep) return;
      await fsp.rm(filePath, { force: true }).catch(() => {});
    }),
  );
};

export const cleanupDirectInputs = async (): Promise<void> => {
  const pending = [...inFlight.values()];
  for (const entry of pending) entry.controller.abort();
  await Promise.allSettled(pending.map((entry) => entry.promise));
  await fsp.rm(tempRoot(), { recursive: true, force: true });
};
