
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const checkOnly = process.argv.includes("--check");

const STAMP_LINE = /^> (?:最后更新：|Last updated: )\d{4}-\d{2}-\d{2}$/;
const MAX_COMMITS = 12;

const fail: (message: string) => never = (message) => {
  console.error(`[DocStamp] ${message}`);
  process.exit(1);
};

const git = (args: string[]): string => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) return "";
  return result.stdout ?? "";
};

const collectDocs = (): string[] => {
  const listed = git(["ls-files", "docs/*.md", "docs/**/*.md", "README.md", "README.en.md"]);
  return listed
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .sort();
};

const withoutStamp = (text: string): string =>
  text
    .split("\n")
    .filter((line) => !STAMP_LINE.test(line.trim()))
    .join("\n");

const isEnglish = (file: string): boolean =>
  file.startsWith("docs/en/") || file.endsWith("README.en.md");

const stampLineFor = (file: string, date: string): string =>
  isEnglish(file) ? `> Last updated: ${date}` : `> 最后更新：${date}`;

const contentRevisionDate = (file: string): string => {
  const today = new Date().toISOString().slice(0, 10);
  const head = git(["show", `HEAD:${file}`]);
  const working = readFileSync(path.join(root, file), "utf8");
  if (head && withoutStamp(head) !== withoutStamp(working)) return today;
  const entries = git(["log", `--max-count=${MAX_COMMITS}`, "--format=%H %cs", "--", file])
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    return new Date().toISOString().slice(0, 10);
  }
  const bodies = entries.map((entry) => {
    const sha = entry.split(" ")[0]!;
    return withoutStamp(git(["show", `${sha}:${file}`]));
  });
  for (let i = 0; i < entries.length - 1; i += 1) {
    if (bodies[i] !== bodies[i + 1]) return entries[i]!.split(" ")[1]!;
  }
  return entries[0]!.split(" ")[1]!;
};

const applyStamp = (text: string, file: string, date: string): string => {
  const lines = text.split("\n");
  const stamp = stampLineFor(file, date);
  const existing = lines.findIndex((line) => STAMP_LINE.test(line.trim()));
  if (existing >= 0) {
    lines[existing] = stamp;
    return lines.join("\n");
  }

  let cursor = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.indexOf("---", 1);
    cursor = end > 0 ? end + 1 : 0;
  }
  let h1 = -1;
  for (let i = cursor; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (trimmed === "") continue;
    if (trimmed.startsWith("# ")) h1 = i;
    break;
  }
  const at = h1 >= 0 ? h1 + 1 : cursor;
  const rest = lines.slice(at);
  while (rest.length > 0 && rest[0]!.trim() === "") rest.shift();
  lines.splice(at, lines.length - at, "", stamp, "", ...rest);
  return lines.join("\n");
};

const docs = collectDocs();
if (docs.length === 0) fail("没有找到任何文档");

const stale: string[] = [];
const created: string[] = [];
for (const file of docs) {
  const absolute = path.join(root, file);
  const original = readFileSync(absolute, "utf8");
  const date = contentRevisionDate(file);
  const updated = applyStamp(original, file, date);
  if (updated === original) continue;
  const hadStamp = original.split("\n").some((line) => STAMP_LINE.test(line.trim()));
  (hadStamp ? stale : created).push(`${file} -> ${date}`);
  if (!checkOnly) writeFileSync(absolute, updated);
}

const total = stale.length + created.length;
if (checkOnly) {
  if (total === 0) {
    console.log(`[DocStamp] PASS ${docs.length} 份文档的时间戳都是最新的`);
  } else {
    console.error(`[DocStamp] ${total} 份文档的时间戳需要刷新：`);
    for (const line of [...created, ...stale]) console.error(`  ${line}`);
    console.error("[DocStamp] 运行 `pnpm docs:stamp` 刷新后重新提交");
    process.exit(1);
  }
} else {
  console.log(
    `[DocStamp] ${docs.length} 份文档：新增时间戳 ${created.length} 份，刷新 ${stale.length} 份`,
  );
  for (const line of [...created, ...stale]) console.log(`  ${line}`);
}
