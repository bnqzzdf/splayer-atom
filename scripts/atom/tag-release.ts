import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readCoreReleaseMetadata } from "./core-artifact-name";
import { resolveSourceIdentity, unpublishedIdentityMessage } from "./sourceIdentity";

const root = fileURLToPath(new URL("../..", import.meta.url));
const args = new Set(process.argv.slice(2));
const push = args.delete("--push");
const dryRun = args.delete("--dry-run");
if (args.size > 0) throw new Error(`[ReleaseTag] 未知参数: ${[...args].join(" ")}`);

const fail: (message: string) => never = (message) => {
  throw new Error(`[ReleaseTag] ${message}`);
};

const git = (gitArgs: string[]): { ok: boolean; out: string } => {
  const result = spawnSync("git", gitArgs, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const out = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  return { ok: !result.error && !result.signal && result.status === 0, out };
};

const identity = resolveSourceIdentity(root);
if (!identity) fail("无法确定源码身份，请在仓库工作树内执行");
if (identity.published !== true) fail(unpublishedIdentityMessage(identity));
if (identity.dirty) {
  const status = git(["status", "--short"]);
  fail(`工作树有未提交改动，发布标签只能指向干净的提交：\n${status.out}`);
}

const { version } = readCoreReleaseMetadata(identity);
const tagName = `v${version}`;
const shortCommit = identity.commit.slice(0, 8);

const existingLocal = git(["rev-parse", "-q", "--verify", `refs/tags/${tagName}`]);
if (existingLocal.ok) {
  fail(
    `标签 ${tagName} 已存在（指向 ${existingLocal.out.slice(0, 8)}）。` +
      `若要重打，先删除：git tag -d ${tagName}`,
  );
}

const existingRemote = git(["ls-remote", "--tags", "origin", `refs/tags/${tagName}`]);
if (existingRemote.ok && existingRemote.out.length > 0) {
  fail(`远端已有标签 ${tagName}：${existingRemote.out.split("\n")[0]}。版本号需要往上走。`);
}

if (dryRun) {
  console.log(`[ReleaseTag] 检查通过（--dry-run，未落标签）`);
  console.log(`[ReleaseTag] 目标: ${tagName} -> ${shortCommit} (${identity.date ?? "未知日期"})`);
} else {
  const created = git(["tag", tagName, identity.commit]);
  if (!created.ok) fail(`创建标签失败: ${created.out}`);
  console.log(
    `[ReleaseTag] 已创建标签 ${tagName} -> ${shortCommit} (${identity.date ?? "未知日期"})`,
  );

  if (push) {
    const pushed = git(["push", "origin", `refs/tags/${tagName}`]);
    if (!pushed.ok) fail(`推送标签失败: ${pushed.out}`);
    console.log(`[ReleaseTag] 已推送 ${tagName} 到 origin`);
  } else {
    console.log(`[ReleaseTag] 推送：git push origin refs/tags/${tagName}`);
  }
}
