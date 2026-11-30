import fs from "node:fs";
import path from "node:path";
import { writeFileSync as atomicWriteSync } from "atomically";
import { defaultSystemConfig } from "@shared/defaults/settings";
import type { SystemConfig } from "@shared/types/settings";
import type { ConfigPath, PathValue } from "./types";
import { deepMerge, getByPath, setByPath } from "./utils";
import { migrations } from "./migrations";
import { configDir } from "@main/utils/paths";
import { CONFIG_SCHEMA_VERSION } from "@main/atom/runtime/configSchema";

const configPath = path.join(configDir, "settings.json");
const META_KEY = "__configVersion";

const readFile = (): Record<string, unknown> => {
  try {
    return JSON.parse(fs.readFileSync(configPath, "utf-8"));
  } catch {
    return {};
  }
};

const FLUSH_DEBOUNCE_MS = 200;
let flushTimer: NodeJS.Timeout | null = null;

const writeNow = (config: SystemConfig): void => {
  try {
    const dir = path.dirname(configPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    atomicWriteSync(configPath, JSON.stringify(config, null, 2));
  } catch {}
};

const flushImmediate = (config: SystemConfig): void => {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  writeNow(config);
};

const flush = (config: SystemConfig): void => {
  if (flushTimer !== null) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    writeNow(config);
  }, FLUSH_DEBOUNCE_MS);
};

const init = (): SystemConfig => {
  const raw = readFile();
  const data = deepMerge(defaultSystemConfig, raw);
  const freshInstall = Object.keys(raw).length === 0;

  const rawVersion = raw[META_KEY] ?? 0;
  if (!Number.isInteger(rawVersion) || Number(rawVersion) < 0) {
    throw new Error(`Invalid config schema version: ${String(rawVersion)}`);
  }
  let currentVersion = Number(rawVersion);
  if (currentVersion > CONFIG_SCHEMA_VERSION) {
    throw new Error(
      `Config schema ${currentVersion} is newer than supported ${CONFIG_SCHEMA_VERSION}`,
    );
  }

  if (freshInstall) {
    currentVersion = CONFIG_SCHEMA_VERSION;
  } else {
    const pending = migrations
      .filter((m) => m.version > currentVersion)
      .sort((a, b) => a.version - b.version);
    for (const m of pending) {
      m.migrate(data);
      currentVersion = m.version;
    }
  }
  if (currentVersion < CONFIG_SCHEMA_VERSION) currentVersion = CONFIG_SCHEMA_VERSION;
  (data as unknown as Record<string, unknown>)[META_KEY] = currentVersion;

  flushImmediate(data);
  return data;
};

const data: SystemConfig = init();

export const store = {
  get<P extends ConfigPath>(keyPath: P): PathValue<SystemConfig, P> {
    return getByPath(data, keyPath) as PathValue<SystemConfig, P>;
  },

  set(keyPath: ConfigPath | (string & {}), value: unknown): void {
    setByPath(data, keyPath, value);
    flush(data);
  },

  flushImmediate: () => flushImmediate(data),
};
