import path from "node:path";
import { runtimeEnvironment } from "../atom/runtime/environment";

export const dataRoot =
  runtimeEnvironment.dataDir ?? path.join(runtimeEnvironment.userDataDir, "app-data");

export const configDir = path.join(dataRoot, "config");

export const databaseDir = path.join(dataRoot, "database");

export const defaultCacheDir = runtimeEnvironment.cacheDir ?? path.join(dataRoot, "cache");

export const pluginsDir = path.join(dataRoot, "plugins");
