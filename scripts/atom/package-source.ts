import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  readCoreReleaseMetadata,
  resolveCoreBuildDate,
  resolveCoreBuildTime,
  shortCoreCommit,
} from "./core-artifact-name";
import {
  renderSourceCommitFile,
  resolveSourceIdentity,
  SOURCE_COMMIT_FILE,
  unpublishedIdentityMessage,
} from "./sourceIdentity";

const root = fileURLToPath(new URL("../..", import.meta.url));
const args = new Set(process.argv.slice(2));
if (args.size > 0) throw new Error(`[SourcePkg] 未知参数: ${[...args].join(" ")}`);

const run = (
  label: string,
  command: string,
  commandArgs: string[],
  options: { cwd?: string } = {},
): string => {
  const result = spawnSync(command, commandArgs, { encoding: "utf8", ...options });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`[SourcePkg] ${label} 被信号终止: ${result.signal}`);
  if (result.status !== 0) {
    throw new Error(`[SourcePkg] ${label} 失败: ${(result.stderr ?? "").trim()}`);
  }
  return result.stdout ?? "";
};

const identity = resolveSourceIdentity(root);
if (!identity) throw new Error("[SourcePkg] 无法确定源码身份，请在仓库工作树内执行");
if (identity.published !== true) throw new Error(unpublishedIdentityMessage(identity));
if (identity.dirty) {
  throw new Error("[SourcePkg] 工作树有未提交改动；交付包只从干净的提交导出");
}

const { version } = readCoreReleaseMetadata(identity);
const buildDate = resolveCoreBuildDate();
const buildTime = resolveCoreBuildTime();
const shortCommit = shortCoreCommit(identity.commit);
const topDir = `splayer-atom-dev-${version}-${shortCommit}`;
const fileName = `${topDir}-src-${buildDate}-${buildTime}.tar.gz`;
const outDir = path.join(root, "out");
const archiveFile = path.join(outDir, fileName);
mkdirSync(outDir, { recursive: true });

const archiveEpochSeconds = Math.floor(
  new Date(
    Number(buildDate.slice(0, 4)),
    Number(buildDate.slice(4, 6)) - 1,
    Number(buildDate.slice(6, 8)),
  ).getTime() / 1000,
);

const staging = mkdtempSync(path.join(tmpdir(), "atom-src-"));
try {
  const exportedTar = path.join(staging, "src.tar");
  run(
    "导出提交树",
    "git",
    ["archive", "--format=tar", `--prefix=${topDir}/`, "-o", exportedTar, identity.commit],
    { cwd: root },
  );
  run("解包导出树", "tar", ["-xf", exportedTar, "-C", staging]);
  writeFileSync(
    path.join(staging, topDir, SOURCE_COMMIT_FILE),
    renderSourceCommitFile(identity, version),
    "utf8",
  );
  run(
    "生成源码包",
    "tar",
    [
      "--sort=name",
      `--mtime=@${archiveEpochSeconds}`,
      "--owner=0",
      "--group=0",
      "--numeric-owner",
      "-czf",
      archiveFile,
      topDir,
    ],
    { cwd: staging },
  );
} finally {
  rmSync(staging, { recursive: true, force: true });
}

const digest = run("计算 sha256", "sha256sum", [fileName], { cwd: outDir }).split(/\s+/)[0];
writeFileSync(`${archiveFile}.sha256`, `${digest}  ${fileName}\n`, "utf8");

console.log(`[SourcePkg] PASS ${archiveFile}`);
console.log(
  `[SourcePkg] ${SOURCE_COMMIT_FILE}: commit=${shortCommit} ` +
    `date=${identity.date ?? "unknown"} remote=${identity.remote}`,
);
