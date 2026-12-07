#!/usr/bin/env bash
# 在 loongarch64 环境（真机或 QEMU 容器）里跑，工作目录需为仓库根。
# 依赖: ant gcc g++ make libc6-dev libffi-dev libglfw3-dev libopenal-dev libx11-dev libxt-dev libgtk-3-dev libdbus-1-dev
set -euo pipefail

ROOT="${ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT"

git config --global --add safe.directory "$ROOT"
git -C src/lwjgl3 apply "$ROOT/patches/lwjgl3-loongarch64.patch"

# LWJGL 的 glfw / openal / libffi 是 build.lwjgl.org 上的预编译产物，没有 loongarch64 版本。
# 用发行版现成的顶替，路径与 update-dependency 的 dest 保持一致，配合离线模式跳过下载。
NATIVES="src/lwjgl3/bin/libs/native/linux/loongarch64"
mkdir -p "$NATIVES/org/lwjgl/glfw" "$NATIVES/org/lwjgl/openal"
cp /usr/lib/loongarch64-linux-gnu/libffi.a   "$NATIVES/org/lwjgl/libffi.a"
cp /usr/lib/loongarch64-linux-gnu/libglfw.so "$NATIVES/org/lwjgl/glfw/libglfw.so"
cp /usr/lib/loongarch64-linux-gnu/libopenal.so "$NATIVES/org/lwjgl/openal/libopenal.so"

export LWJGL_BUILD_OFFLINE=true
PLATFORM=linux PLATFORM_ARCH=loongarch64 OUT_ARCH=linux-loongarch64 EXT=so \
  bash "$ROOT/workflow/build-lwjgl3.sh"
