#!/bin/sh
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
OUT_DIR=${ATOM_ARM64_NATIVE_DIR:-"$ROOT_DIR/out/native/arm64"}
TARGET_DIR=${CARGO_TARGET_DIR:-"$ROOT_DIR/target/arm64-native"}
SDK_ROOT=${DIRETTA_SDK_ROOT:-/root/DirettaHostSDK_148}
PATH="/root/.cargo/bin:$PATH"
export PATH
export CARGO_TARGET_DIR="$TARGET_DIR"
export CARGO_NET_RETRY=${CARGO_NET_RETRY:-10}
export CARGO_HTTP_TIMEOUT=${CARGO_HTTP_TIMEOUT:-600}
export DIRETTA_CPU_VARIANT=arm64

die() { echo "[Arm64Native] $*" >&2; exit 1; }

[ "$(uname -m)" = "aarch64" ] || die "必须在 aarch64 构建机上运行（当前 $(uname -m)）"
command -v cargo >/dev/null 2>&1 || die "找不到 cargo"
[ -f "$SDK_ROOT/Host/Release.hpp" ] || die "DIRETTA_SDK_ROOT 缺少 Host/Release.hpp: $SDK_ROOT"
[ -d "$SDK_ROOT/lib" ] || die "DIRETTA_SDK_ROOT 缺少 lib/: $SDK_ROOT"
SDK_RELEASE=$(sed -n 's/.*ReleaseNo[[:space:]]*=[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$SDK_ROOT/Host/Release.hpp" | head -1)
[ "$SDK_RELEASE" = "148" ] || die "arm64 Core 需要 Diretta SDK 148，当前为 ${SDK_RELEASE:-unknown}"

read_sdk_provenance() {
    python3 - "$SDK_ROOT" <<'PY'
import hashlib
import os
import re
import sys

root = sys.argv[1]
host = os.path.join(root, "Host")
with open(os.path.join(host, "Find.hpp"), encoding="utf-8") as handle:
    find_header = handle.read()
if not re.search(r"\bstd::uint16_t\s+LimitVersion\s*;", find_header):
    sys.exit(
        "Diretta SDK 布局不兼容：Find.hpp 缺少 rev1 LimitVersion 接口"
        "（拒绝 Blue 20261208 等 rev2 精确版本门 SDK）"
    )
if os.path.exists(os.path.join(host, "acqua", "UDPV6.hpp")):
    with open(os.path.join(host, "Sync.hpp"), encoding="utf-8") as handle:
        if "setZeroCopy" not in handle.read():
            sys.exit("Diretta SDK 布局不兼容：Blue 线缺少 setZeroCopy 接口")
    profile = "blue-148-rev1"
    udp = "acqua/UDPV6.hpp"
elif os.path.exists(os.path.join(host, "ACQUA", "UDPV6.hpp")):
    profile = "legacy-148-rev1"
    udp = "ACQUA/UDPV6.hpp"
else:
    sys.exit("Diretta SDK 缺少 Host/acqua/UDPV6.hpp 或 Host/ACQUA/UDPV6.hpp")
digest = hashlib.sha256()
for relative in (
    "Host/Release.hpp",
    "Host/Find.hpp",
    "Host/Sync.hpp",
    "Host/Connection.hpp",
    f"Host/{udp}",
):
    with open(os.path.join(root, relative), "rb") as handle:
        digest.update(relative.encode())
        digest.update(b"\0")
        digest.update(handle.read())
        digest.update(b"\0")
print(profile, digest.hexdigest())
PY
}
SDK_PROVENANCE=$(read_sdk_provenance) || die "Diretta SDK provenance 校验失败"
SDK_PROFILE=${SDK_PROVENANCE%% *}
SDK_FINGERPRINT=${SDK_PROVENANCE##* }

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

echo "[Arm64Native] build audio-engine (ALSA + Diretta arm64)"
cargo build --locked --release -p audio-engine --no-default-features --features core-audio,diretta
echo "[Arm64Native] build streaming-api"
cargo build --locked --release -p streaming-api

cp "$TARGET_DIR/release/libaudio_engine.so" "$OUT_DIR/audio-engine.node"
cp "$TARGET_DIR/release/libstreaming_api.so" "$OUT_DIR/streaming-api.node"
chmod 0644 "$OUT_DIR/audio-engine.node" "$OUT_DIR/streaming-api.node"

python3 - "$OUT_DIR/build.json" "$SDK_RELEASE" "$SDK_PROFILE" "$SDK_FINGERPRINT" <<'PY'
import json
import sys

path, sdk_release, sdk_profile, sdk_fingerprint = (
    sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
)
with open(path, "w", encoding="utf-8") as handle:
    json.dump(
        {
            "profile": "release",
            "flavor": "core-audio",
            "modules": ["audio-engine", "streaming-api"],
            "platform": "linux",
            "arch": "arm64",
            "diretta": True,
            "direttaSdkRelease": sdk_release,
            "direttaSdkProfile": sdk_profile,
            "direttaSdkFingerprint": sdk_fingerprint,
            "direttaCpuVariant": "arm64",
        },
        handle,
        ensure_ascii=False,
        indent=2,
    )
    handle.write("\n")
PY

for addon in "$OUT_DIR/audio-engine.node" "$OUT_DIR/streaming-api.node"; do
    file "$addon" | grep -q "ARM aarch64" || die "不是 aarch64 ELF: $addon"
done
if ldd "$OUT_DIR/audio-engine.node" 2>&1 | grep -Eiq 'lib(pipewire|pulse)'; then
    die "audio-engine 仍携带 PipeWire/PulseAudio 动态依赖"
fi
if ldd "$OUT_DIR/streaming-api.node" 2>&1 | grep -Eiq 'lib(ssl|crypto)\.so'; then
    die "streaming-api 仍携带 OpenSSL 动态依赖"
fi

echo "[Arm64Native] PASS $OUT_DIR"
