import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseDirettaCpuVariant, type DirettaCpuVariant } from "./diretta-sdk";

const root = fileURLToPath(new URL("../..", import.meta.url));
export type CoreRuntimeFlavor = "node" | "bun";

type PackageReleaseMetadata = {
  productName?: string;
  version?: string;
};

export const DATE_VERSION_PATTERN =
  /^\d{4}\.(?:[1-9]|1[0-2])\.(?:[1-9]|[12]\d|3[01])(?:-[1-9]\d*)?$/;

export const isDateVersion = (value: string): boolean => DATE_VERSION_PATTERN.test(value);

export const readCoreReleaseMetadata = (): { productName: string; version: string } => {
  const metadata = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  ) as PackageReleaseMetadata;
  if (metadata.productName !== "SPlayer Atom" || !metadata.version) {
    throw new Error("package.json 缺少 SPlayer Atom 产品名称或版本号");
  }
  if (!isDateVersion(metadata.version)) {
    throw new Error(
      `package.json 版本号必须使用 YYYY.M.D 或 YYYY.M.D-N 日期格式，当前为 ${metadata.version}`,
    );
  }
  return { productName: metadata.productName, version: metadata.version };
};

const pad2 = (value: number): string => String(value).padStart(2, "0");

export const resolveCoreBuildDate = (
  explicit = process.env.ATOM_BUILD_DATE?.trim(),
  now = new Date(),
): string => {
  const value = explicit || `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
  if (!/^\d{8}$/.test(value)) {
    throw new Error(`ATOM_BUILD_DATE 必须使用 YYYYMMDD 格式，当前为 ${value}`);
  }
  return value;
};

export const formatCoreBuildDate = (value: string): string =>
  `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;

export const resolveCoreBuildTime = (
  explicit = process.env.ATOM_BUILD_TIME?.trim(),
  now = new Date(),
): string => {
  const value =
    explicit || `${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  if (!/^\d{6}$/.test(value)) {
    throw new Error(`ATOM_BUILD_TIME 必须使用 HHMMSS 格式，当前为 ${value}`);
  }
  return value;
};

export const coreArtifactSuffix = (
  bundleNode: boolean,
  direttaVariant: DirettaCpuVariant | null = null,
  runtime: CoreRuntimeFlavor = "node",
): string =>
  `${direttaVariant ? `-diretta-${direttaVariant}` : ""}${runtime === "bun" ? "-bun" : ""}-${bundleNode ? "bundled" : "system"}-linux-x64.tar.gz`;

export const readDirettaCpuVariantFromNativeBuild = (
  repoRoot: string,
): DirettaCpuVariant | null => {
  const file = path.join(repoRoot, "out", "native", "build.json");
  if (!existsSync(file)) {
    throw new Error(`[CoreArtifact] 找不到 native build metadata: ${file}`);
  }
  const raw = JSON.parse(readFileSync(file, "utf8")) as { direttaCpuVariant?: unknown };
  const value = raw.direttaCpuVariant;
  if (value == null) return null;
  if (typeof value !== "string") {
    throw new Error(`[CoreArtifact] build.json direttaCpuVariant 非法: ${String(value)}`);
  }
  return parseDirettaCpuVariant(value);
};

export const shortCoreCommit = (commit: string): string => {
  const value = commit.trim().toLowerCase();
  if (!/^[0-9a-f]{8,40}$/.test(value)) {
    throw new Error(`产物名需要合法的 commit，当前为 ${commit}`);
  }
  return value.slice(0, 8);
};

export const coreArtifactFileName = (
  bundleNode: boolean,
  version: string,
  commit: string,
  buildDate: string,
  buildTime: string,
  direttaVariant: DirettaCpuVariant | null = null,
  runtime: CoreRuntimeFlavor = "node",
): string =>
  `splayer-atom-core-${version}-${shortCoreCommit(commit)}-${buildDate}-${buildTime}${coreArtifactSuffix(bundleNode, direttaVariant, runtime)}`;

export const findLatestCoreArtifact = (
  repoRoot: string,
  bundleNode: boolean,
  direttaVariant: DirettaCpuVariant | null = null,
  runtime: CoreRuntimeFlavor = "node",
): string => {
  const outDir = path.join(repoRoot, "out");
  const suffix = coreArtifactSuffix(bundleNode, direttaVariant, runtime);
  if (!existsSync(outDir)) {
    throw new Error(`[CoreArtifact] 产物目录不存在: ${outDir}`);
  }
  const matches = readdirSync(outDir).filter(
    (name) =>
      name.startsWith("splayer-atom-core-") &&
      name.endsWith(suffix) &&
      (runtime === "bun" || !/-bun(?:-[\d.]+)?-(?:bundled|system)-linux-x64\.tar\.gz$/.test(name)),
  );
  if (matches.length === 0) {
    throw new Error(`[CoreArtifact] out/ 下没有匹配的产物: *${suffix}`);
  }
  matches.sort(
    (a, b) => statSync(path.join(outDir, b)).mtimeMs - statSync(path.join(outDir, a)).mtimeMs,
  );
  return path.join(outDir, matches[0]);
};
