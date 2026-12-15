import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export type SourceIdentityOrigin = "git" | "env" | "file";

export interface SourceIdentity {
  commit: string;
  dirty: boolean;
  date?: string;
  version?: string;
  origin: SourceIdentityOrigin;
  published: boolean | undefined;
  remote?: string;
}

export const SOURCE_COMMIT_FILE = "SOURCE_COMMIT";

const TRUTHY = new Set(["1", "true", "yes", "on"]);

const isTruthy = (value: string | undefined): boolean =>
  TRUTHY.has((value ?? "").trim().toLowerCase());

const looksLikeCommit = (value: string): boolean => /^[0-9a-f]{7,64}$/i.test(value);

const runGit = (root: string, args: string[]): string | null => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.error || result.signal || result.status !== 0) return null;
  return typeof result.stdout === "string" ? result.stdout.trim() : null;
};

const isNetworkRemoteUrl = (url: string): boolean =>
  /^(?:https?|ssh|git):\/\//i.test(url) || /^[^\s/@]+@[^\s:]+:/i.test(url);

const commitExistsInRepo = (root: string, commit: string): boolean =>
  runGit(root, ["cat-file", "-e", `${commit}^{commit}`]) !== null;

const resolvePublishedRemote = (root: string, commit: string): string | null => {
  const refs = runGit(root, [
    "for-each-ref",
    `--contains=${commit}`,
    "--format=%(refname)",
    "refs/remotes/",
  ]);
  if (!refs) return null;
  for (const line of refs.split("\n")) {
    const ref = line.trim();
    if (!ref.startsWith("refs/remotes/")) continue;
    const remote = ref.slice("refs/remotes/".length).split("/")[0];
    if (!remote) continue;
    const url = runGit(root, ["remote", "get-url", remote]);
    if (url && isNetworkRemoteUrl(url)) return url;
  }
  return null;
};

export const parseSourceCommitFile = (
  text: string,
): {
  commit: string;
  dirty: boolean;
  date?: string;
  version?: string;
  published?: boolean;
} | null => {
  const fields = new Map<string, string>();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    fields.set(line.slice(0, eq).trim().toLowerCase(), line.slice(eq + 1).trim());
  }

  const bare = text.trim();
  const fromField = (fields.get("commit") ?? "").trim();
  const commit = fromField || (looksLikeCommit(bare) ? bare : "");
  if (!commit || !looksLikeCommit(commit)) return null;

  const date = (fields.get("date") ?? "").trim();
  const version = fields.get("version");
  const declaredPublished = fields.get("published");
  const remote = (fields.get("remote") ?? "").trim();
  return {
    commit,
    dirty: isTruthy(fields.get("dirty")),
    ...(date ? { date } : {}),
    ...(version ? { version } : {}),
    ...(declaredPublished === undefined
      ? {}
      : { published: isTruthy(declaredPublished) && isNetworkRemoteUrl(remote) }),
  };
};

export const resolveSourceIdentity = (root: string): SourceIdentity | null => {
  const head = runGit(root, ["rev-parse", "HEAD"]);
  if (head && looksLikeCommit(head) && commitExistsInRepo(root, head)) {
    const status = runGit(root, ["status", "--porcelain", "--untracked-files=normal"]);
    const date = runGit(root, ["log", "-1", "--format=%cI"]);
    const remote = resolvePublishedRemote(root, head);
    return {
      commit: head,
      dirty: status === null ? true : status.length > 0,
      ...(date ? { date } : {}),
      origin: "git",
      published: remote !== null,
      ...(remote ? { remote } : {}),
    };
  }

  const envCommit = (process.env.ATOM_COMMIT ?? "").trim();
  if (envCommit && looksLikeCommit(envCommit)) {
    const envDate = (process.env.ATOM_COMMIT_DATE ?? "").trim();
    return {
      commit: envCommit,
      dirty: isTruthy(process.env.ATOM_COMMIT_DIRTY),
      ...(envDate ? { date: envDate } : {}),
      version: process.env.ATOM_APP_VERSION?.trim(),
      origin: "env",
      published: undefined,
    };
  }

  const file = path.join(root, SOURCE_COMMIT_FILE);
  if (existsSync(file)) {
    const parsed = parseSourceCommitFile(readFileSync(file, "utf8"));
    if (parsed) {
      const { published, ...rest } = parsed;
      return { ...rest, origin: "file", published };
    }
  }

  return null;
};

export const sourceIdentityFailureMessage = (): string =>
  "无法确定 Atom commit：既不在 git 工作树内，也没有 ATOM_COMMIT 环境变量，" +
  `也没有包根目录的 ${SOURCE_COMMIT_FILE} 文件。请在仓库内构建，` +
  `或为源码交付包生成 ${SOURCE_COMMIT_FILE}（打脚本已自动生成）。`;

export const unpublishedIdentityMessage = (identity: SourceIdentity): string => {
  const short = identity.commit.slice(0, 8);
  const head =
    `[CoreStage] Atom commit ${short} 不是已发布的提交（来源=${identity.origin}）。` +
    `产物名与 runtime.json 里的提交必须能在共享仓库里查到，否则拿到包的人无法按提交复现源码。`;
  if (identity.origin === "file") {
    return (
      `${head} 请在 ${SOURCE_COMMIT_FILE} 里写 remote=<网络仓库地址> 与 published=true，` +
      `并确认该提交确实已推到那个远端。`
    );
  }
  if (identity.origin === "env") {
    return `${head} ATOM_COMMIT 无法自证已推送；发布构建请改用带 remote/published 的 ${SOURCE_COMMIT_FILE}。`;
  }
  return `${head} 请先把该提交推到网络远端（本地路径的参考仓库不算），再重新打包。`;
};

export const renderSourceCommitFile = (identity: SourceIdentity, version: string): string => {
  const remote = identity.remote;
  if (!remote || !isNetworkRemoteUrl(remote)) {
    throw new Error(
      `生成 ${SOURCE_COMMIT_FILE} 需要网络远端地址，当前为 ${remote || "空"}；` +
        `本地路径远端无法自证提交已推送。`,
    );
  }
  return [
    "# 源码交付包自带的构建身份。",
    "# 使本包在没有 .git 的环境下也能独立构建：scripts/atom/stage-core-system.ts",
    "# 与 vite.config.ts 会读取本文件（见 scripts/atom/sourceIdentity.ts）。",
    "# 由打包脚本生成，请勿手工修改。",
    `commit=${identity.commit}`,
    `version=${version}`,
    `dirty=${identity.dirty}`,
    ...(identity.date ? [`date=${identity.date}`] : []),
    `remote=${remote}`,
    "published=true",
    "",
  ].join("\n");
};
