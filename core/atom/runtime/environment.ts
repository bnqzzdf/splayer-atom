import os from "node:os";
import path from "node:path";

declare const __APP_VERSION__: string;

const envText = (name: string): string | null => {
  const value = process.env[name]?.trim();
  return value ? value : null;
};

const defaultUserDataDir = (): string => {
  if (process.platform === "linux") {
    return path.join(
      envText("XDG_DATA_HOME") ?? path.join(os.homedir(), ".local", "share"),
      "splayer-atom",
    );
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "SPlayer Atom");
  }
  return path.join(envText("APPDATA") ?? os.homedir(), "SPlayer Atom");
};

export const runtimeEnvironment = {
  get appName(): string {
    return envText("ATOM_APP_NAME") ?? "SPlayer Atom";
  },
  get appVersion(): string {
    return (
      envText("ATOM_APP_VERSION") ??
      (typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0")
    );
  },
  get isPackaged(): boolean {
    return process.env.ATOM_APP_PACKAGED === "1";
  },
  get userDataDir(): string {
    return envText("ATOM_USER_DATA_DIR") ?? defaultUserDataDir();
  },
  get dataDir(): string | null {
    return envText("ATOM_DATA_DIR");
  },
  get cacheDir(): string | null {
    return envText("ATOM_CACHE_DIR");
  },
  get defaultCoreCacheDir(): string {
    if (process.platform === "linux") {
      return path.join(
        envText("XDG_CACHE_HOME") ?? path.join(os.homedir(), ".cache"),
        "splayer-atom",
      );
    }
    if (process.platform === "darwin") {
      return path.join(os.homedir(), "Library", "Caches", "SPlayer Atom");
    }
    return path.join(envText("LOCALAPPDATA") ?? os.homedir(), "SPlayer Atom", "Cache");
  },
  get stdioOnlyLogs(): boolean {
    return process.env.ATOM_LOG_STDIO_ONLY === "1";
  },
  get musicDir(): string {
    return envText("ATOM_MUSIC_DIR") ?? path.join(os.homedir(), "Music");
  },
  get tempDir(): string {
    return envText("ATOM_TEMP_DIR") ?? os.tmpdir();
  },
  get resourcesDir(): string {
    return envText("ATOM_RESOURCES_DIR") ?? process.cwd();
  },
  get nativeDir(): string | null {
    return envText("ATOM_NATIVE_DIR");
  },
};
