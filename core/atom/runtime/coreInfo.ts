import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CORE_PROTOCOL_VERSION } from "../../../shared/constants/coreProtocol";
import { MANAGED_PROVIDER_PLATFORMS } from "../../../shared/types/apis";
import type { CoreCapabilities, CoreInfo } from "@shared/types/core";
import type { ManagedProviderPlatform } from "../../../shared/types/apis";
import { runtimeEnvironment } from "./environment";
import { CORE_NODE_RANGE, CORE_NODE_REFERENCE } from "./nodeRuntime";
import { HOST_API_LEVEL } from "@shared/defaults/plugin-api";
import { getLibraryDataVersion, isDbOpen } from "@main/database";

interface NativeBuildMetadata {
  diretta?: boolean;
  direttaSdkRelease?: number;
  direttaCpuVariant?: string | null;
}

interface RuntimeReleaseMetadata {
  atomVersion?: string;
  atomCommit?: string;
  sourceDirty?: boolean;
  buildDate?: string | null;
  nodeBundled?: boolean;
  bunBundled?: boolean;
  direttaSdkRelease?: number | null;
  direttaCpuVariant?: string | null;
}

const envText = (name: string): string | null => {
  const value = process.env[name]?.trim();
  return value ? value : null;
};

const readRuntimeReleaseMetadata = (): RuntimeReleaseMetadata => {
  const file = path.join(runtimeEnvironment.resourcesDir, "runtime.json");
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8")) as RuntimeReleaseMetadata;
  } catch {
    return {};
  }
};

const readNativeBuildMetadata = (): NativeBuildMetadata => {
  const nativeDir = runtimeEnvironment.nativeDir;
  if (!nativeDir) return {};
  const file = path.join(nativeDir, "build.json");
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8")) as NativeBuildMetadata;
  } catch {
    return {};
  }
};

const managedProviderCapabilities = (): Pick<CoreCapabilities, ManagedProviderPlatform> => {
  const capabilities = {} as Pick<CoreCapabilities, ManagedProviderPlatform>;
  for (const platform of MANAGED_PROVIDER_PLATFORMS) capabilities[platform] = true;
  return capabilities;
};

export const getCoreCapabilities = (): CoreCapabilities => {
  const nativeBuild = readNativeBuildMetadata();
  return {
    library: true,
    playback: true,
    download: true,
    diretta: nativeBuild.diretta === true,
    ...managedProviderCapabilities(),
    remoteOutput: false,
  };
};

export const getCoreInfo = (): CoreInfo => {
  const release = readRuntimeReleaseMetadata();
  const nativeBuild = readNativeBuildMetadata();
  return {
    name: runtimeEnvironment.appName,
    version: envText("ATOM_APP_VERSION") ?? release.atomVersion ?? runtimeEnvironment.appVersion,
    commit: envText("ATOM_COMMIT") ?? release.atomCommit ?? "unknown",
    sourceDirty:
      envText("ATOM_SOURCE_DIRTY") !== null
        ? envText("ATOM_SOURCE_DIRTY") === "1"
        : release.sourceDirty === true,
    platform: process.platform,
    arch: process.arch,
    node: process.versions.node,
    nodeRange: CORE_NODE_RANGE,
    nodeReference: CORE_NODE_REFERENCE,
    runtime: process.versions.bun
      ? { name: "bun", version: process.versions.bun }
      : { name: "node", version: process.versions.node },
    direttaSdkRelease:
      nativeBuild.diretta === true
        ? (release.direttaSdkRelease ?? nativeBuild.direttaSdkRelease ?? null)
        : null,
    direttaCpuVariant:
      nativeBuild.diretta === true
        ? (release.direttaCpuVariant ?? nativeBuild.direttaCpuVariant ?? null)
        : null,
    protocol: { version: CORE_PROTOCOL_VERSION },
    pluginApiLevel: HOST_API_LEVEL,
    ...(isDbOpen() ? { libraryVersion: getLibraryDataVersion() } : {}),
    capabilities: getCoreCapabilities(),
  };
};

export const getCoreRuntimeBuildDetails = (): {
  buildDate: string | null;
  nodeBundled: boolean | null;
  bunBundled: boolean | null;
  packaged: boolean;
} => {
  const release = readRuntimeReleaseMetadata();
  return {
    buildDate: release.buildDate ?? null,
    nodeBundled: typeof release.nodeBundled === "boolean" ? release.nodeBundled : null,
    bunBundled: typeof release.bunBundled === "boolean" ? release.bunBundled : null,
    packaged: runtimeEnvironment.isPackaged,
  };
};
