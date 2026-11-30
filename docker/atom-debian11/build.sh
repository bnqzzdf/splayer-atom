#!/bin/sh
set -eu

MODE=${ATOM_DEBIAN11_DIRETTA_MODE:-without}
VARIANT=${DIRETTA_CPU_VARIANT:-}

git config --global --add safe.directory /src

echo "[Debian11] $(. /etc/os-release; echo "$PRETTY_NAME")  内核glibc=$(ldd --version | head -1 | awk '{print $NF}')  Diretta=$MODE${VARIANT:+ ($VARIANT)}"

if [ "$MODE" = with ]; then
  if [ -z "${DIRETTA_SDK_ROOT:-}" ] || [ ! -d "$DIRETTA_SDK_ROOT/lib" ]; then
    echo "[Debian11] DIRETTA_SDK_ROOT 未指向有效 SDK（缺 lib/）" >&2
    exit 2
  fi
  case "$VARIANT" in
    v2|v3|v4|zen4) ;;
    *) echo "[Debian11] 包含 Diretta 时必须指定 DIRETTA_CPU_VARIANT=v2|v3|v4|zen4" >&2; exit 2 ;;
  esac
  for lib in "libDirettaHost_x64-linux-" "libACQUA_x64-linux-"; do
    if ! ls "$DIRETTA_SDK_ROOT"/lib/${lib}*"$VARIANT"*.a >/dev/null 2>&1; then
      echo "[Debian11] SDK 里找不到 $VARIANT 变体的 ${lib}* 归档" >&2
      ls "$DIRETTA_SDK_ROOT"/lib/ | grep -E "DirettaHost_x64|ACQUA_x64" | head -20 >&2
      exit 2
    fi
  done
fi

echo "[1/4] pnpm install"
pnpm install --frozen-lockfile --store-dir /root/.local/share/pnpm/store

echo "[2/4] 从源码编译 better-sqlite3（需匹配 Debian 11 的 glibc）"
sqlite_dir=$(dirname "$(node -p "require.resolve('better-sqlite3/package.json')")")
npm --prefix "$sqlite_dir" run build-release
cp "$sqlite_dir/build/Release/better_sqlite3.node" "$sqlite_dir/prebuilds/linux-x64.node"

echo "[3/4] 构建 Core 产物"
set --
if [ "$MODE" = with ]; then
  set -- "$@" --require-diretta "--diretta-variant=$VARIANT"
fi
if [ "${ATOM_DEBIAN11_BUNDLE_RUNTIME:-false}" = true ]; then
  set -- "$@" --bundle-runtime
fi
if [ "${ATOM_DEBIAN11_ALLOW_UNPUBLISHED:-false}" = true ]; then
  set -- "$@" --allow-unpublished
fi
build_stamp=$(date +%Y%m%d-%H%M%S)
export ATOM_BUILD_DATE=${ATOM_BUILD_DATE:-${build_stamp%-*}}
export ATOM_BUILD_TIME=${ATOM_BUILD_TIME:-${build_stamp#*-}}
pnpm exec tsx scripts/atom/build-core-system.ts "$@"

echo "[4/4] 校验"

check_glibc() {
  module=$1
  max_glibc=$(readelf --version-info "$module" \
    | grep -oE "GLIBC_[0-9]+(\.[0-9]+)+" \
    | sort -V | tail -1)
  echo "  glibc需求  $(printf '%-52s' "$module") = ${max_glibc:-无}"
  case "$max_glibc" in
    ''|GLIBC_2.[0-2][0-9]|GLIBC_2.3[01]) : ;;
    *) echo "[Debian11] 拒绝超过 glibc 2.31 的模块: $module ($max_glibc)" >&2; exit 1 ;;
  esac
}
check_glibc out/core-system/native/audio-engine.node
check_glibc out/core-system/native/streaming-api.node
check_glibc out/core-system/node_modules/better-sqlite3/prebuilds/linux-x64.node

report_avx() {
  module=$1
  count=$(objdump -d "$module" 2>/dev/null \
    | grep -cE "%ymm|%zmm|vpxor|vfmadd|vmovdqu|vpaddd|vperm|vbroadcast" || true)
  echo "  AVX类指令 $(printf '%-52s' "$module") = $count"
}
report_avx out/core-system/native/audio-engine.node
report_avx out/core-system/native/streaming-api.node

archive=$(./node_modules/.bin/tsx -e '
import { readFileSync } from "node:fs";
import { coreArtifactFileName, resolveCoreBuildDate, resolveCoreBuildTime } from "./scripts/atom/core-artifact-name";
const runtime = JSON.parse(readFileSync("out/core-system/runtime.json", "utf8"));
const withDiretta = process.env.ATOM_DEBIAN11_DIRETTA_MODE === "with";
const bundled = process.env.ATOM_DEBIAN11_BUNDLE_RUNTIME === "true";
if (runtime.nodeBundled !== bundled) {
  throw new Error("Node 产物部署形态与构建参数不一致");
}
if (runtime.capabilities.diretta !== withDiretta || runtime.diretta !== withDiretta) {
  throw new Error("Diretta 产物能力位与构建模式不一致");
}
if (withDiretta && runtime.direttaCpuVariant !== process.env.DIRETTA_CPU_VARIANT) {
  throw new Error("runtime.json 记录的 CPU 变体与本次构建不一致");
}
if (!withDiretta && runtime.direttaCpuVariant != null) {
  throw new Error("不带 Diretta 的产物不应携带 CPU 变体");
}
console.error(`  runtime.json: nodeBundled=${runtime.nodeBundled} diretta=${runtime.diretta} variant=${runtime.direttaCpuVariant ?? "-"} commit=${String(runtime.atomCommit).slice(0, 8)} dirty=${runtime.sourceDirty}`);
console.log(`out/${coreArtifactFileName(bundled, runtime.atomVersion, runtime.atomCommit, resolveCoreBuildDate(), resolveCoreBuildTime(), runtime.direttaCpuVariant)}`);
')

if [ "$MODE" = with ] && \
  readelf --dyn-syms --wide out/core-system/native/audio-engine.node \
  | grep -Eq "UND[[:space:]]+__isoc23_strtol(l)?(@|$)"; then
  echo "[Debian11] Diretta addon 仍引用 Debian 11 缺失的 __isoc23_strtol 符号" >&2
  exit 1
fi

test -f "$archive"
flavor=$MODE-diretta
if [ "$MODE" = with ]; then
  flavor=$flavor-$VARIANT
fi
archive_name=${archive##*/}
debian_archive=/export/${archive_name%.tar.gz}-debian11-$flavor.tar.gz
mv "$archive" "$debian_archive"
chown "$ATOM_DEBIAN11_EXPORT_OWNER" "$debian_archive"
