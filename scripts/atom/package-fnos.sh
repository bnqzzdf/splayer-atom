#!/bin/bash
set -euo pipefail

archive=$1
revision=${2:-}
case "${archive##*/}" in
  splayer-atom-core-*-system-linux-x64-debian11-*.tar.gz) ;;
  *) echo "[fnOS] 需要 Debian 11 x86-64 system-runtime 产物" >&2; exit 2 ;;
esac

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
work_dir=$(mktemp -d "$(dirname -- "$archive")/.fnos.XXXXXX")
trap 'rm -rf -- "$work_dir"' EXIT
cp -a "$script_dir/fnos" "$work_dir/app-package"
core_dir="$work_dir/app-package/app/core"
mkdir "$core_dir"
tar -xzf "$archive" -C "$core_dir" \
  ./app ./bin ./renderer ./native ./node_modules ./runtime.json ./LICENSE ./docs ./service

version=$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).atomVersion' \
  "$core_dir/runtime.json")
if [ -n "$revision" ]; then
  version=${version%%-*}-$revision
fi
if [[ ! $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9]+)?$ ]]; then
  echo "[fnOS] 无效的应用版本：$version" >&2
  exit 2
fi
sed -i "s/^version[[:space:]]*=.*/version               = $version/" "$work_dir/app-package/manifest"

output=${archive%.tar.gz}-fnos${revision:+-r$revision}.fpk
(cd "$work_dir" && fnpack build --directory app-package)
mv -- "$work_dir/splayer-atom.fpk" "$output"
sha256sum "$output"
echo "[fnOS] PASS $output"
