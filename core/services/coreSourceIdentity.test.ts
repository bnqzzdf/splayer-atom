import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gitDateVersion, readCoreReleaseMetadata } from "../../scripts/atom/core-artifact-name";
import {
  parseSourceCommitFile,
  renderSourceCommitFile,
  resolveSourceIdentity,
  SOURCE_COMMIT_FILE,
} from "../../scripts/atom/sourceIdentity";

const SHA = "ce1f8bcba9ed115a8212c40b9ae7f3e596bfa989";
const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

const makePackageDir = (sourceCommit?: string): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "atom-pkg-"));
  if (sourceCommit !== undefined) {
    writeFileSync(path.join(dir, SOURCE_COMMIT_FILE), sourceCommit);
  }
  return dir;
};

const ENV_KEYS = [
  "ATOM_COMMIT",
  "ATOM_COMMIT_DIRTY",
  "ATOM_COMMIT_DATE",
  "ATOM_APP_VERSION",
] as const;

const withEnv = (
  values: Partial<Record<(typeof ENV_KEYS)[number], string>>,
  run: () => void,
): void => {
  const previous = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  try {
    for (const key of ENV_KEYS) {
      const value = values[key];
      if (value === undefined) Reflect.deleteProperty(process.env, key);
      else process.env[key] = value;
    }
    run();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) Reflect.deleteProperty(process.env, key);
      else process.env[key] = value;
    }
  }
};

const withPackageDir = (sourceCommit: string | undefined, run: (dir: string) => void): void => {
  const dir = makePackageDir(sourceCommit);
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const makeGitRepo = (remoteUrl: string | null): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "atom-git-"));
  const git = (...gitArgs: string[]): string => {
    const result = spawnSync("git", gitArgs, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, `git ${gitArgs.join(" ")} 失败: ${result.stderr}`);
    return (result.stdout ?? "").trim();
  };
  git("init", "-q");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "atom-test");
  writeFileSync(path.join(dir, "a.txt"), "a\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  if (remoteUrl !== null) {
    git("remote", "add", "origin", remoteUrl);
    git("update-ref", "refs/remotes/origin/main", git("rev-parse", "HEAD"));
  }
  return dir;
};

const withGitRepo = (remoteUrl: string | null, run: (dir: string) => void): void => {
  const dir = makeGitRepo(remoteUrl);
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("SOURCE_COMMIT 文件支持 key=value 与裸 SHA 两种写法", () => {
  const full = parseSourceCommitFile(
    `# 交付包自带的构建身份\ncommit=${SHA}\ndirty=false\ndate=2026-09-22T10:00:00+08:00\n`,
  );
  assert.deepEqual(full, { commit: SHA, dirty: false, date: "2026-09-22T10:00:00+08:00" });

  assert.deepEqual(parseSourceCommitFile(`${SHA}\n`), { commit: SHA, dirty: false });
  assert.equal(parseSourceCommitFile(`commit=${SHA}\ndirty=true\n`)?.dirty, true);

  assert.equal(parseSourceCommitFile("not-a-sha\n"), null);
  assert.equal(parseSourceCommitFile(""), null);
  assert.equal(parseSourceCommitFile("# 只有注释\n"), null);
});

test("有 git 工作树时以 git 为准（开发构建路径不变）", () => {
  const identity = resolveSourceIdentity(REPO_ROOT);
  assert.ok(identity, "仓库内应当能解析出构建身份");
  assert.equal(identity.origin, "git");
  assert.match(identity.commit, /^[0-9a-f]{40}$/);
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(head.status, 0);
  assert.equal(identity.commit, head.stdout.trim());
});

test("无 .git 时优先采用 ATOM_COMMIT 环境变量", () => {
  withPackageDir(`commit=${"a".repeat(40)}\n`, (dir) => {
    withEnv(
      {
        ATOM_COMMIT: SHA,
        ATOM_APP_VERSION: "2026.9.22-2",
        ATOM_COMMIT_DIRTY: "true",
        ATOM_COMMIT_DATE: "2026-09-22T10:00:00+08:00",
      },
      () => {
        const identity = resolveSourceIdentity(dir);
        assert.equal(identity?.origin, "env");
        assert.equal(readCoreReleaseMetadata(identity).version, "2026.9.22-2");
        assert.equal(identity?.commit, SHA);
        assert.equal(identity?.dirty, true);
        assert.equal(identity?.date, "2026-09-22T10:00:00+08:00");
      },
    );
  });
});

test("无 .git 且无环境变量时回落到包内 SOURCE_COMMIT（交付包可独立编译的关键）", () => {
  withPackageDir(
    `# 由打包脚本生成\ncommit=${SHA}\ndirty=false\ndate=2026-09-22T10:00:00+08:00\n`,
    (dir) => {
      withEnv({}, () => {
        const identity = resolveSourceIdentity(dir);
        assert.equal(identity?.origin, "file");
        assert.equal(identity?.commit, SHA);
        assert.equal(identity?.dirty, false);
        assert.equal(identity?.date, "2026-09-22T10:00:00+08:00");
      });
    },
  );
});

test("三条来源都不可用时返回 null，由调用方报错而不是编造 commit", () => {
  withPackageDir(undefined, (dir) => {
    withEnv({}, () => {
      assert.equal(resolveSourceIdentity(dir), null);
    });
    withEnv({ ATOM_COMMIT: "  not-a-sha  " }, () => {
      assert.equal(resolveSourceIdentity(dir), null);
    });
  });
});

test("已发布判定：只有网络远端上的提交才算已发布", () => {
  withGitRepo("https://github.com/bnqzzdf/splayer-atom.git", (dir) => {
    const identity = resolveSourceIdentity(dir);
    assert.equal(identity?.origin, "git");
    assert.equal(identity?.published, true);
    assert.equal(identity?.remote, "https://github.com/bnqzzdf/splayer-atom.git");
  });
  withGitRepo("git@github.com:bnqzzdf/splayer-atom.git", (dir) => {
    assert.equal(resolveSourceIdentity(dir)?.remote, "git@github.com:bnqzzdf/splayer-atom.git");
  });
});

test("已发布判定：网络远端不包含本地新提交时判为未发布", () => {
  withGitRepo("https://github.com/bnqzzdf/splayer-atom.git", (dir) => {
    writeFileSync(path.join(dir, "a.txt"), "本地新提交\n");
    for (const args of [
      ["add", "a.txt"],
      ["commit", "-qm", "local change"],
    ]) {
      const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
    }
    const identity = resolveSourceIdentity(dir);
    assert.equal(identity?.origin, "git");
    assert.equal(identity?.published, false);
    assert.equal(identity?.remote, undefined);
  });
});

test("已发布判定：本地路径的参考仓库不算已发布（历史事故的形态）", () => {
  withGitRepo("/root/splayer-atom-dev/splayer-atom-dev", (dir) => {
    const identity = resolveSourceIdentity(dir);
    assert.equal(identity?.origin, "git");
    assert.equal(identity?.published, false);
  });
  withGitRepo("file:///srv/git/splayer-atom.git", (dir) => {
    assert.equal(resolveSourceIdentity(dir)?.published, false);
  });
});

test("已发布判定：没有远端跟踪分支的仓库不算已发布", () => {
  withGitRepo(null, (dir) => {
    assert.equal(resolveSourceIdentity(dir)?.published, false);
  });
});

test("SOURCE_COMMIT 的 remote/published 决定已发布状态", () => {
  const declared = (remote: string): string => `commit=${SHA}\npublished=true\nremote=${remote}\n`;

  withPackageDir(declared("https://github.com/bnqzzdf/splayer-atom.git"), (dir) => {
    withEnv({}, () => assert.equal(resolveSourceIdentity(dir)?.published, true));
  });
  withPackageDir(declared("git@github.com:bnqzzdf/splayer-atom.git"), (dir) => {
    withEnv({}, () => assert.equal(resolveSourceIdentity(dir)?.published, true));
  });

  withPackageDir(declared("/root/splayer-atom-dev/splayer-atom-dev"), (dir) => {
    withEnv({}, () => assert.equal(resolveSourceIdentity(dir)?.published, false));
  });

  withPackageDir(`commit=${SHA}\ndirty=false\n`, (dir) => {
    withEnv({}, () => assert.equal(resolveSourceIdentity(dir)?.published, undefined));
  });
});

test("SOURCE_COMMIT 解析：未声明 published 时该字段留空", () => {
  assert.equal(
    parseSourceCommitFile(`commit=${SHA}\npublished=true\nremote=git@github.com:x/y.git\n`)
      ?.published,
    true,
  );
  assert.equal(parseSourceCommitFile(`commit=${SHA}\npublished=false\n`)?.published, false);
  assert.equal(parseSourceCommitFile(`commit=${SHA}\n`)?.published, undefined);
  assert.deepEqual(parseSourceCommitFile(`${SHA}\n`), { commit: SHA, dirty: false });
});

test("SOURCE_COMMIT 渲染与解析往返一致，且渲染结果自证为已发布", () => {
  const identity = {
    commit: SHA,
    dirty: false,
    date: "2026-09-24T10:25:05+08:00",
    origin: "git" as const,
    published: true,
    remote: "https://github.com/bnqzzdf/splayer-atom.git",
  };
  const text = renderSourceCommitFile(identity, "2026.9.24-3");

  assert.deepEqual(parseSourceCommitFile(text), {
    version: "2026.9.24-3",
    commit: SHA,
    dirty: false,
    date: "2026-09-24T10:25:05+08:00",
    published: true,
  });
  withPackageDir(text, (dir) => {
    withEnv({}, () => {
      const resolved = resolveSourceIdentity(dir);
      assert.equal(resolved?.origin, "file");
      assert.equal(resolved?.published, true);
      assert.equal(resolved?.commit, SHA);
      assert.equal(readCoreReleaseMetadata(resolved).version, "2026.9.24-3");
    });
  });

  const { remote: _remote, ...withoutRemote } = identity;
  assert.throws(() => renderSourceCommitFile(withoutRemote, "2026.9.24-3"), /需要网络远端地址/);
  assert.throws(
    () =>
      renderSourceCommitFile({ ...identity, remote: "/root/splayer-atom-dev/x" }, "2026.9.24-3"),
    /需要网络远端地址/,
  );
});

test("按北京时间统计第一父链提交，跨日重置，合并只计一次，重建旧提交保持版本", () => {
  withGitRepo(null, (dir) => {
    const git = (date: string, ...args: string[]) =>
      execFileSync("git", args, {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, TZ: "America/New_York", GIT_COMMITTER_DATE: date },
      }).trim();
    const before = "2024-12-31T15:59:59Z";
    const after = "2024-12-31T16:00:00Z";
    git(before, "checkout", "-qB", "dev");
    git(before, "commit", "--allow-empty", "-qm", "before");
    assert.equal(gitDateVersion(dir, "HEAD"), "2024.12.31-1");
    git(after, "commit", "--allow-empty", "-qm", "after");
    const first = git(after, "rev-parse", "HEAD");
    assert.equal(gitDateVersion(dir, first), "2025.1.1-1");
    git(after, "checkout", "-qb", "feature");
    git(after, "commit", "--allow-empty", "-qm", "feature");
    git(after, "checkout", "-q", "dev");
    git(after, "merge", "--no-ff", "-qm", "merge", "feature");
    assert.equal(gitDateVersion(dir, "HEAD"), "2025.1.1-2");
    assert.equal(gitDateVersion(dir, first), "2025.1.1-1");
    writeFileSync(path.join(dir, ".git/shallow"), first + "\n");
    assert.throws(() => gitDateVersion(dir, "HEAD"), /unshallow/);
  });
});
