import { readFileSync } from "node:fs";
import path from "node:path";

export const DIRETTA_SDK_RELEASE = 148;
export const DIRETTA_CPU_VARIANTS = ["v2", "v3", "v4", "zen4"] as const;
export type DirettaX86CpuVariant = (typeof DIRETTA_CPU_VARIANTS)[number];
export type DirettaCpuVariant = DirettaX86CpuVariant | "arm64";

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
