import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  formatDateVersion,
  parseBumpDateInput,
  resolveNextDateVersion,
} from "../../scripts/atom/bump-version";
import { isDateVersion } from "../../scripts/atom/core-artifact-name";

const read = (relative: string): string =>
  readFileSync(new URL(`../../${relative}`, import.meta.url), "utf8");

const packageJson = JSON.parse(read("package.json")) as {
  name?: string;
  productName?: string;
  version?: string;
  description?: string;
  repository?: { url?: string };
  bugs?: { url?: string };
};
const direttaSdkSource = read("scripts/atom/diretta-sdk.ts");
const artifactNameSource = read("scripts/atom/core-artifact-name.ts");
const stageSource = read("scripts/atom/stage-core-system.ts");
const artifactSource = read("scripts/atom/check-core-artifact.ts");
const sourceIdentitySource = read("scripts/atom/sourceIdentity.ts");
const tagReleaseSource = read("scripts/atom/tag-release.ts");
const packageSourceSource = read("scripts/atom/package-source.ts");
const coreInfoSource = read("core/atom/runtime/coreInfo.ts");
const musicBrainzSource = read("core/apis/musicbrainz.ts");
const jellyfinSource = read("core/services/streaming/adapters/jellyfin.ts");
const subsonicSource = read("core/services/streaming/adapters/subsonic.ts");
const githubApiSource = read("src/apis/github.ts");
const webEntrySource = read("index.html");
const webBootstrapSource = read("src/main.ts");
const productBrandSource = read("src/components/brand/ProductBrand.vue");
const aboutSettingsSource = read("src/components/settings/custom/AboutSettings.vue");
const serverSource = read("core/server/index.ts");

test("SPlayer Atom owns a Node Core and Web Control product identity", () => {
  assert.equal(packageJson.name, "splayer-atom");
  assert.equal(packageJson.productName, "SPlayer Atom");
  assert.ok(isDateVersion(packageJson.version ?? ""), `非法日期版本: ${packageJson.version}`);
  assert.match(packageJson.description ?? "", /Web \+ Core music player adapted from SPlayer-Next/);
  assert.equal(packageJson.repository?.url, "https://github.com/bnqzzdf/splayer-atom");
  assert.equal(packageJson.bugs?.url, "https://github.com/bnqzzdf/splayer-atom/issues");
});

test("Core artifact carries Atom version commit and dirty state", () => {
  assert.match(stageSource, /productName: packageMetadata\.productName/);
  assert.match(stageSource, /atomVersion: packageMetadata\.version/);
  assert.match(stageSource, /buildDate: formatCoreBuildDate\(buildDate\)/);
  assert.match(stageSource, /atomCommit/);
  assert.match(stageSource, /sourceDirty/);
  assert.match(artifactSource, /runtime\.productName !== "SPlayer Atom"/);
  assert.match(artifactSource, /info\.version !== runtime\.atomVersion/);
  assert.match(artifactSource, /info\.commit !== runtime\.atomCommit/);
  assert.match(artifactSource, /info\.sourceDirty !== runtime\.sourceDirty/);
  assert.match(coreInfoSource, /release\.atomVersion/);
  assert.match(coreInfoSource, /release\.atomCommit/);
  assert.doesNotMatch(stageSource, /splayerBaseline|acceptedBaseline|upstreamMetadata/);
  assert.doesNotMatch(artifactSource, /splayerBaseline/);
  assert.doesNotMatch(coreInfoSource, /splayerBaseline|ATOM_SPLAYER_BASELINE/);
});

test("Core package filenames contain product version, build date and build time", () => {
  assert.match(artifactNameSource, /ATOM_BUILD_DATE/);
  assert.match(artifactNameSource, /\^\\d\{8\}\$/);
  assert.match(artifactNameSource, /ATOM_BUILD_TIME/);
  assert.match(artifactNameSource, /\^\\d\{6\}\$/);
  assert.match(
    artifactNameSource,
    /splayer-atom-core-\$\{version\}-\$\{shortCoreCommit\(commit\)\}-\$\{buildDate\}-\$\{buildTime\}\$\{coreArtifactSuffix\(bundleNode, direttaVariant, runtime\)\}/,
  );
  assert.match(artifactNameSource, /-diretta-\$\{direttaVariant\}/);
  assert.match(artifactNameSource, /coreArtifactSuffix\(bundleNode, direttaVariant, runtime\)/);
  assert.match(artifactNameSource, /export const readDirettaCpuVariantFromNativeBuild = /);
  assert.match(direttaSdkSource, /DIRETTA_CPU_VARIANTS = \["v2", "v3", "v4", "zen4"\] as const/);
  assert.match(artifactNameSource, /export const shortCoreCommit = \(commit: string\): string =>/);
  assert.match(artifactNameSource, /\^\[0-9a-f\]\{8,40\}\$/);
  assert.match(artifactNameSource, /value\.slice\(0, 8\)/);
  assert.match(artifactNameSource, /产物名需要合法的 commit/);
});

test("发布身份只用真实且已发布的提交，标签名不携带构建身份", () => {
  assert.match(sourceIdentitySource, /commitExistsInRepo/);
  assert.match(sourceIdentitySource, /cat-file/);
  assert.match(sourceIdentitySource, /isNetworkRemoteUrl/);
  assert.match(sourceIdentitySource, /refs\/remotes\//);
  assert.match(sourceIdentitySource, /published: undefined/);

  assert.match(stageSource, /sourceIdentity\.published !== true && !allowUnpublished/);
  assert.match(stageSource, /unpublishedIdentityMessage/);

  assert.match(tagReleaseSource, /const tagName = `v\$\{version\}`/);
  assert.doesNotMatch(tagReleaseSource, /shortCoreCommit|artifactFileName/);
  assert.match(tagReleaseSource, /identity\.published !== true/);
  assert.doesNotMatch(tagReleaseSource, /allow-unpublished/);
});

test("源码交付包从已发布提交导出，并复用同一份 SOURCE_COMMIT 格式", () => {
  assert.match(packageSourceSource, /identity\.published !== true/);
  assert.match(packageSourceSource, /identity\.dirty/);
  assert.match(packageSourceSource, /"archive"/);
  assert.match(packageSourceSource, /identity\.commit/);
  assert.match(packageSourceSource, /renderSourceCommitFile/);
  assert.match(sourceIdentitySource, /export const renderSourceCommitFile/);
  assert.match(sourceIdentitySource, /需要网络远端地址/);
});

test("runtime integrations identify the current product as SPlayer Atom", () => {
  assert.match(musicBrainzSource, /SPlayer-Atom\/\$\{runtimeEnvironment\.appVersion\}/);
  assert.match(musicBrainzSource, /github\.com\/bnqzzdf\/splayer-atom/);
  assert.match(jellyfinSource, /const CLIENT_NAME = "SPlayer Atom"/);
  assert.match(jellyfinSource, /const CLIENT_VERSION = runtimeEnvironment\.appVersion/);
  assert.match(jellyfinSource, /`splayer-atom-\$\{config\.id\}`/);
  assert.match(subsonicSource, /const CLIENT_NAME = "SPlayer Atom"/);
  assert.match(githubApiSource, /const repoSlug = "bnqzzdf\/splayer-atom"/);
  assert.match(serverSource, /SPlayer Atom Core API; Web Control is served by Vite/);
});

test("Web branding exposes Atom and contains no Electron bootstrap", () => {
  assert.match(webEntrySource, /<title>SPlayer Atom<\/title>/);
  assert.doesNotMatch(webEntrySource, /SPlayer Next/);
  assert.doesNotMatch(webBootstrapSource, /electron|ipcRenderer|preload/);
  assert.match(aboutSettingsSource, /<ProductBrand size="about" \/>/);
  assert.match(productBrandSource, />SPlayer<\/span>/);
  assert.match(productBrandSource, /ATOM/);
});

test("日期版本格式校验与同日递增脚本遵循 YYYY.M.D / YYYY.M.D-N 契约", () => {
  assert.equal(isDateVersion("2026.11.14"), true);
  assert.equal(isDateVersion("2026.11.14-1"), true);
  assert.equal(isDateVersion("2026.11.14-12"), true);
  assert.equal(isDateVersion("2026.5.9"), true);
  assert.equal(isDateVersion("1.3.2"), false);
  assert.equal(isDateVersion("2026.05.09"), false);
  assert.equal(isDateVersion("2026.11.14-0"), false);
  assert.equal(isDateVersion("2026.13.1"), false);
  assert.equal(isDateVersion("2026.11.32"), false);

  assert.equal(formatDateVersion(new Date(2026, 4, 9)), "2026.5.9");
  assert.equal(parseBumpDateInput("2026-11-14"), "2026.11.14");
  assert.equal(parseBumpDateInput("20260509"), "2026.5.9");
  assert.throws(() => parseBumpDateInput("2026-02-30"));

  assert.equal(resolveNextDateVersion("2026.11.14", ["1.3.2"]), "2026.11.14");
  assert.equal(resolveNextDateVersion("2026.11.14", ["2026.11.14"]), "2026.11.14-1");
  assert.equal(
    resolveNextDateVersion("2026.11.14", ["v2026.11.14", "v2026.11.14-1"]),
    "2026.11.14-2",
  );
  assert.equal(resolveNextDateVersion("2026.11.15", ["2026.11.14-2"]), "2026.11.15");

  const pkg = JSON.parse(read("package.json")) as { scripts?: Record<string, string> };
  assert.equal(pkg.scripts?.["release:bump"], "tsx scripts/atom/bump-version.ts");
});
