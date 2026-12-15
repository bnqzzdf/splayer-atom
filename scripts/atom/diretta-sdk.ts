import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const DIRETTA_SDK_RELEASE = 148;
export const DIRETTA_CPU_VARIANTS = ["v2", "v3", "v4", "zen4"] as const;
export type DirettaX86CpuVariant = (typeof DIRETTA_CPU_VARIANTS)[number];
export type DirettaCpuVariant = DirettaX86CpuVariant | "arm64";
export type DirettaSdkProfile = "blue-148-rev1" | "legacy-148-rev1";

export interface DirettaSdkProvenance {
  release: number;
  profile: DirettaSdkProfile;
  fingerprint: string;
}

export const parseDirettaCpuVariant = (value: string): DirettaCpuVariant => {
  if (value === "arm64" || (DIRETTA_CPU_VARIANTS as readonly string[]).includes(value)) {
    return value as DirettaCpuVariant;
  }
  throw new Error(
    `不支持的 Diretta CPU variant: ${value}，可选值为 ${DIRETTA_CPU_VARIANTS.join(", ")}, arm64`,
  );
};

export const readDirettaSdkRelease = (sdkRoot: string): number => {
  const releaseFile = path.join(sdkRoot, "Host", "Release.hpp");
  let source: string;
  try {
    source = readFileSync(releaseFile, "utf8");
  } catch (error) {
    throw new Error(`无法读取 Diretta SDK release metadata: ${releaseFile}`, { cause: error });
  }
  const match = source.match(/\bReleaseNo\s*=\s*(\d+)\s*;/);
  if (!match) {
    throw new Error(`无法识别 Diretta SDK release metadata: ${releaseFile}`);
  }
  return Number.parseInt(match[1], 10);
};

export const readDirettaSdkProvenance = (sdkRoot: string): DirettaSdkProvenance => {
  const release = readDirettaSdkRelease(sdkRoot);
  const hostDir = path.join(sdkRoot, "Host");
  const findHeaderPath = path.join(hostDir, "Find.hpp");
  let findHeader: string;
  try {
    findHeader = readFileSync(findHeaderPath, "utf8");
  } catch (error) {
    throw new Error(`无法读取 Diretta SDK Find.hpp: ${findHeaderPath}`, { cause: error });
  }
  if (!/\bstd::uint16_t\s+LimitVersion\s*;/.test(findHeader)) {
    throw new Error(
      "Diretta SDK 布局不兼容：Find.hpp 缺少 rev1 LimitVersion 接口（拒绝 Blue 20261208 等 rev2 精确版本门 SDK）",
    );
  }

  let profile: DirettaSdkProfile;
  let udpHeader: string;
  if (existsSync(path.join(hostDir, "acqua", "UDPV6.hpp"))) {
    const syncHeaderPath = path.join(hostDir, "Sync.hpp");
    let syncHeader: string;
    try {
      syncHeader = readFileSync(syncHeaderPath, "utf8");
    } catch (error) {
      throw new Error(`无法读取 Diretta SDK Sync.hpp: ${syncHeaderPath}`, { cause: error });
    }
    if (!syncHeader.includes("setZeroCopy")) {
      throw new Error("Diretta SDK 布局不兼容：Blue 线缺少 setZeroCopy 接口");
    }
    profile = "blue-148-rev1";
    udpHeader = "acqua/UDPV6.hpp";
  } else if (existsSync(path.join(hostDir, "ACQUA", "UDPV6.hpp"))) {
    profile = "legacy-148-rev1";
    udpHeader = "ACQUA/UDPV6.hpp";
  } else {
    throw new Error("Diretta SDK 缺少 Host/acqua/UDPV6.hpp 或 Host/ACQUA/UDPV6.hpp");
  }

  const hash = createHash("sha256");
  for (const relative of [
    "Host/Release.hpp",
    "Host/Find.hpp",
    "Host/Sync.hpp",
    "Host/Connection.hpp",
    `Host/${udpHeader}`,
  ]) {
    hash.update(relative);
    hash.update("\0");
    hash.update(readFileSync(path.join(sdkRoot, relative)));
    hash.update("\0");
  }
  return { release, profile, fingerprint: hash.digest("hex") };
};
