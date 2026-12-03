#!/bin/sh
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
IMAGE_NAME=${ATOM_DEBIAN11_IMAGE:-splayer-atom-debian11-builder}
CONTAINER_NAME=${ATOM_DEBIAN11_CONTAINER:-splayer-atom-debian11-build}
NODE_VOLUME=${ATOM_DEBIAN11_NODE_VOLUME:-splayer-atom-debian11-node-modules}
PNPM_VOLUME=${ATOM_DEBIAN11_PNPM_VOLUME:-splayer-atom-debian11-pnpm-store}
CARGO_REGISTRY_VOLUME=${ATOM_DEBIAN11_CARGO_REGISTRY_VOLUME:-splayer-atom-debian11-cargo-registry}
CARGO_GIT_VOLUME=${ATOM_DEBIAN11_CARGO_GIT_VOLUME:-splayer-atom-debian11-cargo-git}
TARGET_VOLUME=${ATOM_DEBIAN11_TARGET_VOLUME:-splayer-atom-debian11-target}
CARGO_HTTP_TIMEOUT=${CARGO_HTTP_TIMEOUT:-600}
CARGO_HTTP_LOW_SPEED_LIMIT=${CARGO_HTTP_LOW_SPEED_LIMIT:-1}
CARGO_NET_RETRY=${CARGO_NET_RETRY:-10}
DOCKER_BIN=${DOCKER_BIN:-docker}
DOCKER_NETWORK=${ATOM_DEBIAN11_NETWORK:-host}
DIRETTA_MODE=without
DIRETTA_MODE_SET=false
DIRETTA_VARIANT=${DIRETTA_CPU_VARIANT:-}
DIRETTA_VARIANT_SET=false
BUNDLE_RUNTIME=false
ALLOW_UNPUBLISHED=false
FNOS=false
FNOS_REVISION=

for arg in "$@"; do
  case "$arg" in
    --with-diretta)
      if [ "$DIRETTA_MODE_SET" = true ] && [ "$DIRETTA_MODE" != with ]; then
        echo "[Debian11] 不能同时选择包含和不包含 Diretta" >&2
        exit 2
      fi
      DIRETTA_MODE=with
      DIRETTA_MODE_SET=true
      ;;
    --without-diretta)
      if [ "$DIRETTA_MODE_SET" = true ] && [ "$DIRETTA_MODE" != without ]; then
        echo "[Debian11] 不能同时选择包含和不包含 Diretta" >&2
        exit 2
      fi
      DIRETTA_MODE=without
      DIRETTA_MODE_SET=true
      ;;
    --diretta-variant=*)
      DIRETTA_VARIANT=${arg#--diretta-variant=}
      DIRETTA_VARIANT_SET=true
      ;;
    --bundle-runtime)
      BUNDLE_RUNTIME=true
      ;;
    --allow-unpublished)
      ALLOW_UNPUBLISHED=true
      ;;
    --fnos)
      FNOS=true
      ;;
    --fnos-revision=*)
      FNOS_REVISION=${arg#--fnos-revision=}
      case "$FNOS_REVISION" in
        ''|*[!0-9]*) echo "[fnOS] 修订号必须是非负整数" >&2; exit 2 ;;
      esac
      ;;
    --help)
      if [ "$FNOS" = true ]; then
        echo "用法: pnpm package:core:fnos [--without-diretta | --with-diretta --diretta-variant=v2|v3|v4|zen4] [--fnos-revision=N] [--allow-unpublished]"
        echo "需要 fnpack，使用 Debian 11 system-runtime 产物生成 .fpk"
      else
        echo "用法: pnpm package:core:debian11 [--without-diretta | --with-diretta --diretta-variant=v2|v3|v4|zen4] [--bundle-runtime] [--allow-unpublished]"
        echo "默认生成 system-runtime；传 --bundle-runtime 才内置 Node"
      fi
      echo "包含 Diretta 时还需设置 DIRETTA_SDK_ROOT=/path/to/DirettaHostSDK"
      echo "--allow-unpublished 允许用未发布提交生成本地测试包"
      exit 0
      ;;
    *)
      echo "[Debian11] 未知参数: $arg" >&2
      exit 2
      ;;
  esac
done

if [ "$FNOS" = true ]; then
  if [ "$BUNDLE_RUNTIME" = true ]; then
    echo "[fnOS] Node 由应用中心提供，不能使用 --bundle-runtime" >&2
    exit 2
  fi
  if ! command -v fnpack >/dev/null 2>&1; then
    echo "[fnOS] 请将飞牛打包工具 fnpack 加入 PATH" >&2
    exit 1
  fi
elif [ -n "$FNOS_REVISION" ]; then
  echo "[fnOS] --fnos-revision 仅适用于 pnpm package:core:fnos" >&2
  exit 2
fi

if [ "$DIRETTA_MODE" = with ]; then
  case "$DIRETTA_VARIANT" in
    v2|v3|v4|zen4) ;;
    *) echo "[Debian11] 包含 Diretta 时必须指定 --diretta-variant=v2|v3|v4|zen4" >&2; exit 2 ;;
  esac
  if [ -z "${DIRETTA_SDK_ROOT:-}" ] || [ ! -d "$DIRETTA_SDK_ROOT/Host" ] || [ ! -d "$DIRETTA_SDK_ROOT/lib" ]; then
    echo "[Debian11] DIRETTA_SDK_ROOT 必须指向包含 Host/ 和 lib/ 的 SDK 目录" >&2
    exit 2
  fi
  SDK_ROOT=$(CDPATH= cd -- "$DIRETTA_SDK_ROOT" && pwd -P)
elif [ "$DIRETTA_VARIANT_SET" = true ]; then
  echo "[Debian11] --diretta-variant 仅能与 --with-diretta 一起使用" >&2
  exit 2
fi

if "$DOCKER_BIN" info >/dev/null 2>&1; then
  DOCKER_USE_SUDO=false
elif [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 \
  && sudo "$DOCKER_BIN" info >/dev/null 2>&1; then
  DOCKER_USE_SUDO=true
else
  echo "[Debian11] Docker 不可用，请确认 Docker daemon 和当前用户权限" >&2
  exit 1
fi

run_docker() {
  if [ "$DOCKER_USE_SUDO" = true ]; then
    sudo "$DOCKER_BIN" "$@"
  else
    "$DOCKER_BIN" "$@"
  fi
}

echo "[Debian11] 构建镜像: ${IMAGE_NAME}"
run_docker build \
  --network "$DOCKER_NETWORK" \
  --file "$ROOT_DIR/docker/atom-debian11/Dockerfile" \
  --tag "$IMAGE_NAME" \
  "$ROOT_DIR/docker/atom-debian11"

run_docker volume inspect "$NODE_VOLUME" >/dev/null 2>&1 || run_docker volume create "$NODE_VOLUME" >/dev/null
run_docker volume inspect "$PNPM_VOLUME" >/dev/null 2>&1 || run_docker volume create "$PNPM_VOLUME" >/dev/null
run_docker volume inspect "$CARGO_REGISTRY_VOLUME" >/dev/null 2>&1 \
  || run_docker volume create "$CARGO_REGISTRY_VOLUME" >/dev/null
run_docker volume inspect "$CARGO_GIT_VOLUME" >/dev/null 2>&1 \
  || run_docker volume create "$CARGO_GIT_VOLUME" >/dev/null
run_docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true

mkdir -p "$ROOT_DIR/out" "$ROOT_DIR/target" "$ROOT_DIR/node_modules"
export_dir=$(mktemp -d "$ROOT_DIR/out/.debian11-export.XXXXXX")
trap 'rm -rf -- "$export_dir"' EXIT

echo "[Debian11] 在隔离依赖、编译缓存和输出的容器内打包（Diretta: $DIRETTA_MODE）"
set -- --volume "$ROOT_DIR:/src"
if [ -f "$ROOT_DIR/.git" ]; then
  GIT_COMMON_DIR=$(git -C "$ROOT_DIR" rev-parse --path-format=absolute --git-common-dir)
  set -- "$@" --volume "$ROOT_DIR:$ROOT_DIR:ro" --volume "$GIT_COMMON_DIR:$GIT_COMMON_DIR:ro"
fi
if [ "$DIRETTA_MODE" = with ]; then
  set -- "$@" --volume "$SDK_ROOT:/opt/diretta-sdk:ro" \
    --env DIRETTA_SDK_ROOT=/opt/diretta-sdk \
    --env "DIRETTA_CPU_VARIANT=$DIRETTA_VARIANT"
fi
run_docker run --rm \
  --name "$CONTAINER_NAME" \
  --network "$DOCKER_NETWORK" \
  "$@" \
  --volume "$NODE_VOLUME:/src/node_modules" \
  --volume "$TARGET_VOLUME:/src/target" \
  --volume /src/out \
  --volume "$export_dir:/export" \
  --volume "$PNPM_VOLUME:/root/.local/share/pnpm/store" \
  --volume "$CARGO_REGISTRY_VOLUME:/root/.cargo/registry" \
  --volume "$CARGO_GIT_VOLUME:/root/.cargo/git" \
  --env "CARGO_HOME=/root/.cargo" \
  --env "CARGO_HTTP_TIMEOUT=$CARGO_HTTP_TIMEOUT" \
  --env "CARGO_HTTP_LOW_SPEED_LIMIT=$CARGO_HTTP_LOW_SPEED_LIMIT" \
  --env "CARGO_NET_RETRY=$CARGO_NET_RETRY" \
  --env GIT_OPTIONAL_LOCKS=0 \
  --env "ATOM_DEBIAN11_EXPORT_OWNER=$(id -u):$(id -g)" \
  --env "ATOM_DEBIAN11_DIRETTA_MODE=$DIRETTA_MODE" \
  --env "ATOM_DEBIAN11_BUNDLE_RUNTIME=$BUNDLE_RUNTIME" \
  --env "ATOM_DEBIAN11_ALLOW_UNPUBLISHED=$ALLOW_UNPUBLISHED" \
  --volume "$ROOT_DIR/docker/atom-debian11/build.sh:/usr/local/bin/atom-debian11-build.sh:ro" \
  --workdir /src \
  "$IMAGE_NAME" \
  sh /usr/local/bin/atom-debian11-build.sh

set -- "$export_dir"/splayer-atom-core-*.tar.gz
if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
  echo "[Debian11] 容器未导出唯一归档" >&2
  exit 1
fi
archive=${1##*/}
mv "$1" "$ROOT_DIR/out/$archive"
(cd "$ROOT_DIR" && sha256sum "out/$archive")
echo "[Debian11] PASS out/$archive"

if [ "$FNOS" = true ]; then
  bash "$ROOT_DIR/scripts/atom/package-fnos.sh" "$ROOT_DIR/out/$archive" "$FNOS_REVISION"
fi
