import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { runtimeEnvironment } from "../atom/runtime/environment";
import type { CoreDirectoryListing } from "@shared/types/coreFilesystem";

export const resolveCoreDirectory = async (input: string): Promise<string> => {
  const candidate = input.trim();
  if (!candidate) throw new Error("CORE_DIRECTORY_REQUIRED");
  const resolved = path.resolve(candidate);
  const stat = await fs.stat(resolved);
  if (!stat.isDirectory()) throw new Error("CORE_DIRECTORY_NOT_FOUND");
  return fs.realpath(resolved);
};

const defaultDirectory = async (): Promise<string> => {
  for (const candidate of [
    runtimeEnvironment.musicDir,
    "/media",
    "/mnt",
    "/home",
    os.homedir(),
    path.parse(process.cwd()).root,
  ]) {
    try {
      return await resolveCoreDirectory(candidate);
    } catch {
    }
  }
  return path.parse(process.cwd()).root;
};

export const listCoreDirectories = async (input?: string): Promise<CoreDirectoryListing> => {
  const current = input?.trim() ? await resolveCoreDirectory(input) : await defaultDirectory();
  const entries = await fs.readdir(current, { withFileTypes: true });
  const directories = (
    await Promise.all(
      entries.map(async (entry) => {
        const child = path.join(current, entry.name);
        if (entry.isDirectory()) return { name: entry.name, path: child };
        if (!entry.isSymbolicLink()) return null;
        try {
          const stat = await fs.stat(child);
          return stat.isDirectory() ? { name: entry.name, path: await fs.realpath(child) } : null;
        } catch {
          return null;
        }
      }),
    )
  )
    .filter((entry): entry is { name: string; path: string } => entry !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
  const parent = path.dirname(current);
  return {
    path: current,
    parent: parent === current ? null : parent,
    directories,
  };
};
