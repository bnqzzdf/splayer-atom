# Bullseye 安全源已停止提供所需包，使用与主仓库开发头文件版本匹配的镜像。
FROM debian:bullseye-20240926

ARG NODE_VERSION=24.22.2
ARG PNPM_VERSION=11.5.2

ENV DEBIAN_FRONTEND=noninteractive \
    CI=true \
    LIBCLANG_PATH=/usr/lib/llvm-11/lib

RUN sed -i '/bullseye-security/d' /etc/apt/sources.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
      ca-certificates \
      build-essential \
      clang \
      curl \
      git \
      libasound2-dev \
      libclang-dev \
      libssl-dev \
      pkg-config \
      python3 \
      xz-utils \
      binutils \
    && rm -rf /var/lib/apt/lists/*

RUN set -eux; \
    node_archive="node-v${NODE_VERSION}-linux-x64.tar.xz"; \
    curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/${node_archive}"; \
    tar -xJf "${node_archive}" -C /usr/local --strip-components=1; \
    rm -f "${node_archive}"; \
    corepack enable; \
    corepack prepare "pnpm@${PNPM_VERSION}" --activate; \
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
      | sh -s -- -y --profile minimal

ENV PATH=/root/.cargo/bin:$PATH

WORKDIR /src
