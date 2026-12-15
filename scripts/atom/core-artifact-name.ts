import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseDirettaCpuVariant, type DirettaCpuVariant } from "./diretta-sdk";
import {
  resolveSourceIdentity,
  sourceIdentityFailureMessage,
  type SourceIdentity,
} from "./sourceIdentity";

const root = fileURLToPath(new URL("../..", import.meta.url));
export type CoreRuntimeFlavor = "node" | "bun";

export const isDateVersion = (value: string): boolean =>
  /^\d{4}\.(?:[1-9]|1[0-2])\.(?:[1-9]|[12]\d|3[01])-[1-9]\d*$/.test(value);

export const gitDateVersion = (repoRoot: string, commit: string): string => {
  const git = (...args: string[]): string =>
    execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
  if (git("rev-parse", "--is-shallow-repository") === "true") {
    throw new Error("计算版本号需要完整 Git 历史，请先执行 git fetch --unshallow");
  }
  const timestamps = git("log", "--first-parent", "--format=%ct", commit).split("\n").map(Number);
  const beijingDay = (seconds: number): number => Math.floor((seconds + 8 * 3600) / 86400);
  const day = beijingDay(timestamps[0]!);
  const date = new Date(day * 86400000);
  const revision = timestamps.filter((timestamp) => beijingDay(timestamp) === day).length;
  return `${date.getUTCFullYear()}.${date.getUTCMonth() + 1}.${date.getUTCDate()}-${revision}`;
};

export const readCoreReleaseMetadata = (
  identity: SourceIdentity | null = resolveSourceIdentity(root),
): { productName: string; version: string } => {
  if (!identity) throw new Error(sourceIdentityFailureMessage());
  const { productName } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  if (productName !== "SPlayer Atom") throw new Error("package.json 缺少 SPlayer Atom 产品名称");
  const version =
    identity.origin === "git" ? gitDateVersion(root, identity.commit) : identity.version;
  if (!version || !isDateVersion(version)) {
    const field = identity.origin === "env" ? "ATOM_APP_VERSION" : "SOURCE_COMMIT 的 version";
    throw new Error(`${field} 必须使用 YYYY.M.D-N 格式`);
  }
  return { productName, version };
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
