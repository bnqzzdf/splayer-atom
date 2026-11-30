import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const SYNC_SCRIPT = "scripts/atom/sync-doc-timestamps.ts";
const STAMP = /^> (?:最后更新：|Last updated: )(\d{4}-\d{2}-\d{2})$/;

const trackedDocs = (): string[] =>
  execFileSync("git", ["ls-files", "docs/*.md", "docs/**/*.md", "README.md", "README.en.md"], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

test("每份文档都有且只有一个格式正确、位置正确的最后更新时间戳", () => {
  const docs = trackedDocs();
  for (const entry of ["README.md", "docs/index.md", "docs/en/index.md"]) {
    assert.ok(docs.includes(entry), entry);
  }
  const problems: string[] = [];
  for (const file of docs) {
    const lines = readFileSync(path.join(repoRoot, file), "utf8").split("\n");
    const hits = lines
      .map((line, index) => ({ line: line.trim(), index }))
      .filter((item) => STAMP.test(item.line));
    if (hits.length !== 1) {
      problems.push(`${file}: 时间戳行数 ${hits.length}`);
      continue;
    }
    const at = hits[0]!.index;
    const date = STAMP.exec(hits[0]!.line)![1]!;
    if (Number.isNaN(Date.parse(date))) problems.push(`${file}: 日期无法解析 ${date}`);
    const fmEnd = lines[0]?.trim() === "---" ? lines.indexOf("---", 1) + 1 : 0;
    const before = lines.slice(fmEnd, at).filter((line) => line.trim() !== "");
    if (before.length > 1 || (before.length === 1 && !before[0]!.startsWith("# "))) {
      problems.push(`${file}: 时间戳位置可疑（之前有正文：${JSON.stringify(before.slice(0, 2))}）`);
    }
  }
  assert.deepEqual(problems, [], `时间戳问题：\n${problems.join("\n")}`);
});

test("时间戳由 git 历史推导，脚本与 npm 脚本齐备", () => {
  const script = readFileSync(path.join(repoRoot, SYNC_SCRIPT), "utf8");
  assert.match(script, /const entries = git\(\["log",/);
  assert.match(script, /--max-count=\$\{MAX_COMMITS\}/);
  assert.match(script, /const withoutStamp/);
  const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  assert.equal(pkg.scripts["docs:stamp"], `tsx ${SYNC_SCRIPT}`);
  assert.equal(pkg.scripts["docs:stamp:check"], `tsx ${SYNC_SCRIPT} --check`);
});
