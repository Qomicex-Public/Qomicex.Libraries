#!/usr/bin/env bash
# 在 x86_64 Linux 上交叉编译 FreeBSD arm64 的 LWJGL natives（不做全系统模拟）。
# 依赖: clang zstd jq curl ant + JDK8，其余见 CI 里的 apt 行。
set -euo pipefail

ROOT="${ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT"

TARGET=aarch64-unknown-freebsd14.4
SITE=https://pkg.freebsd.org/FreeBSD:14:aarch64/latest
SYSROOT="${SYSROOT:-/tmp/fbsd-sysroot}"
JOBS="$(nproc)"

# 1. FreeBSD arm64 sysroot（base.txz 里就是全套系统头文件和库）
if [ ! -d "$SYSROOT/usr/include" ]; then
  curl -sL -o /tmp/base.txz https://download.freebsd.org/ftp/releases/arm64/14.4-RELEASE/base.txz
  mkdir -p "$SYSROOT"
  tar -xJf /tmp/base.txz -C "$SYSROOT"
fi

# 2. arm64 预编译库：LWJGL 的 libffi/glfw/openal 是 build.lwjgl.org 按平台发的，没有 freebsd-arm64
mkdir -p /tmp/pkgs
cd /tmp/pkgs
[ -f packagesite.yaml ] || { curl -sL -o site.pkg "$SITE/packagesite.pkg"; zstd -dc site.pkg | tar -xf -; }
fetch_pkg() {
  local ver
  ver=$(jq -r --arg n "$1" 'select(.name==$n) | .version' packagesite.yaml | head -1)
  [ -n "$ver" ] && [ "$ver" != null ] || { echo "::warning::pkg 仓库里没有 $1"; return 1; }
  [ -d "$1" ] && return 0
  curl -sL -o "$1.pkg" "$SITE/All/$1-$ver.pkg"
  mkdir -p "$1" && zstd -dc "$1.pkg" | tar -xf - -C "$1"
  echo "fetched $1-$ver"
}
fetch_pkg glfw
fetch_pkg openal-soft
fetch_pkg libglvnd
fetch_pkg sdl3
fetch_pkg shaderc
fetch_pkg freetype2
fetch_pkg spirv-cross
# FreeBSD 没有 jemalloc 包（14 起从 base 移除），下面用源码交叉编

cd "$ROOT"
export LWJGL_SRC="${LWJGL_SRC:-$ROOT/src/lwjgl3}"
NATIVES="$LWJGL_SRC/bin/libs/native/freebsd/arm64"
mkdir -p "$NATIVES/org/lwjgl" "$NATIVES/org/lwjgl/glfw" "$NATIVES/org/lwjgl/sdl"
mkdir -p "$NATIVES/org/lwjgl/openal" "$NATIVES/org/lwjgl/shaderc"
mkdir -p "$NATIVES/org/lwjgl/jemalloc" "$NATIVES/org/lwjgl/freetype" "$NATIVES/org/lwjgl/spvc"
cp -H /tmp/pkgs/glfw/usr/local/lib/libglfw.so.3 "$NATIVES/org/lwjgl/glfw/libglfw.so"
cp -H /tmp/pkgs/openal-soft/usr/local/lib/libopenal.so.1 "$NATIVES/org/lwjgl/openal/libopenal.so"
cp -H /tmp/pkgs/sdl3/usr/local/lib/libSDL3.so.0 "$NATIVES/org/lwjgl/sdl/libSDL3.so"

stage_so() {  # $1=包名  $2=目标路径  $3=匹配
  local hit
  hit="$(find "/tmp/pkgs/$1" -name "$3" | head -1)"
  [ -n "$hit" ] || { echo "::error::$1 包里没匹配到 $3"; find "/tmp/pkgs/$1" -name '*.so*' | head; exit 1; }
  cp -H "$hit" "$2"
}
stage_so shaderc   "$NATIVES/org/lwjgl/shaderc/libshaderc.so"   'libshaderc_shared.so*'
stage_so freetype2 "$NATIVES/org/lwjgl/freetype/libfreetype.so" 'libfreetype.so*'
stage_so spirv-cross "$NATIVES/org/lwjgl/spvc/libspirv-cross.so" 'libspirv-cross-c-shared.so*'
# opengl 模块链接时写死 -L/usr/local/lib -lGL，给链接器放一份 arm64 的 libGL
GL_SO="$(find /tmp/pkgs -name 'libGL.so' | head -1)"   # libglvnd 里是符号链接，别加 -type f
[ -n "$GL_SO" ] || { echo "::error::预编译包里没有 libGL.so.1"; find /tmp/pkgs -name 'libGL*' | head; exit 1; }
sudo mkdir -p /usr/local/lib
sudo cp -H "$GL_SO" /usr/local/lib/libGL.so

# 3. clang 包装：让 LWJGL 的 build.xml（直接调 clang/clang++）走上 arm64 目标
mkdir -p crossbin
for cc in clang clang++; do
  # -Wno-unused-command-line-argument：编译阶段用不到 -fuse-ld，配合构建脚本的 -Werror 会变成致命错误
  # libc++ 头在 sysroot 里（usr/include/c++/v1），clang 不会自动找，显式 -isystem；vma 是 C++ 模块
  printf '#!/bin/sh\nexec /usr/bin/%s --target=%s --sysroot=%s -fuse-ld=lld -Wno-unused-command-line-argument -stdlib=libc++ -isystem %s/usr/include/c++/v1 -isystem %s/usr/include "$@"\n' \
    "$cc" "$TARGET" "$SYSROOT" "$SYSROOT" "$SYSROOT" > "crossbin/$cc"
  chmod +x "crossbin/$cc"
done
# 宿主 GNU strip 不认 aarch64 FreeBSD ELF，换 llvm-strip
LLVM_STRIP="$(ls /usr/bin/llvm-strip* 2>/dev/null | head -1)"
[ -n "$LLVM_STRIP" ] || { echo "::error::没有 llvm-strip"; exit 1; }
printf '#!/bin/sh\nexec %s "$@"\n' "$LLVM_STRIP" > crossbin/strip
chmod +x crossbin/strip
export PATH="$ROOT/crossbin:$PATH"

# Linux JDK 只有 include/linux/jni_md.h，FreeBSD 构建脚本找的是 include/freebsd；
# 两边都是 LP64 unix 的 jni_md.h，直接指过去。
[ -e "$JAVA_HOME/include/freebsd" ] || sudo ln -s linux "$JAVA_HOME/include/freebsd"

# 5. libffi 3.8.0 自己交叉编：ports 里的 libffi.a 没带 -fPIC，塞不进 .so
if [ ! -f /tmp/libffi-out/lib/libffi.a ]; then
  curl -sL -o /tmp/libffi.tgz https://github.com/libffi/libffi/releases/download/v3.8.0/libffi-3.8.0.tar.gz
  tar -xzf /tmp/libffi.tgz -C /tmp
  ( cd /tmp/libffi-3.8.0 \
    && CC="$ROOT/crossbin/clang" CFLAGS="-O2 -fPIC" \
       ./configure --host=aarch64-unknown-freebsd14.4 --disable-shared --enable-static \
                   --prefix=/tmp/libffi-out \
    && make -j"$JOBS" && make install )
fi
cp /tmp/libffi-out/lib/libffi.a "$NATIVES/org/lwjgl/libffi.a"

# 6. jemalloc：FreeBSD 14 起 base 不再带，ports 里也没有独立包，用源码交叉编
if [ ! -f "$NATIVES/org/lwjgl/jemalloc/libjemalloc.so" ]; then
  JEMALLOC_VERSION=5.3.0
  curl -sL -o /tmp/jemalloc.tar.bz2 \
    "https://github.com/jemalloc/jemalloc/releases/download/$JEMALLOC_VERSION/jemalloc-$JEMALLOC_VERSION.tar.bz2"
  tar -xjf /tmp/jemalloc.tar.bz2 -C /tmp
  ( cd "/tmp/jemalloc-$JEMALLOC_VERSION" \
    && CC="$ROOT/crossbin/clang" ./configure --host=aarch64-unknown-freebsd14.4 --disable-cxx \
         --prefix="/tmp/jemalloc-$JEMALLOC_VERSION/out" \
    && make -j"$JOBS" )
  cp -H "/tmp/jemalloc-$JEMALLOC_VERSION/lib/libjemalloc.so.2" "$NATIVES/org/lwjgl/jemalloc/libjemalloc.so"
fi

file /tmp/pkgs/glfw/usr/local/lib/libglfw.so.3 /tmp/pkgs/openal-soft/usr/local/lib/libopenal.so.1

# 预编译的 GLFW/OpenAL 不包含 LWJGL 的 JNI 入口，绑定集合须与 x64 保持一致。
# 在 Linux 主机上 ant 会检测成 platform=linux，必须显式 -Dplatform=freebsd 才走 FreeBSD 的构建脚本。
LWJGL_BUILD_ARCH=arm64 LWJGL_BUILD_OFFLINE=true \
  PLATFORM=freebsd PLATFORM_ARCH=arm64 OUT_ARCH=freebsd-arm64 EXT=so \
  KEEP="${KEEP:-egl glfw openal sdl shaderc jemalloc freetype spvc vma opengl stb vulkan tinyfd}" \
  SHIP="${SHIP:-lwjgl lwjgl-glfw lwjgl-sdl lwjgl-shaderc lwjgl-jemalloc lwjgl-freetype lwjgl-spvc lwjgl-vma lwjgl-openal lwjgl-opengl lwjgl-stb lwjgl-tinyfd}" \
  ANT_EXTRA="-Dplatform=freebsd" \
  bash "$ROOT/workflow/build-lwjgl3.sh"
