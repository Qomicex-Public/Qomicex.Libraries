#!/usr/bin/env bash
# LWJGL 3.3.3 的 FreeBSD natives（x64 / arm64），在 x86 Linux 上交叉编译。
# 补丁：patches/lwjgl3-333-freebsd.patch（把 3.4.3 的 FreeBSD 支持移植回 3.3.3）
set -euo pipefail

ROOT="${ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT"

ARCH="${ARCH:-x64}"
case "$ARCH" in
  x64)   TARGET=x86_64-unknown-freebsd14.4; REL=amd64; PKG_ABI=amd64; OUT=freebsd-x64 ;;
  arm64) TARGET=aarch64-unknown-freebsd14.4; REL=arm64; PKG_ABI=aarch64; OUT=freebsd-arm64 ;;
  *) echo "::error::未知 ARCH: $ARCH"; exit 1 ;;
esac
SYSROOT="${SYSROOT:-/tmp/fbsd-sysroot-$ARCH}"
SITE="https://pkg.freebsd.org/FreeBSD:14:${PKG_ABI}/latest"
JOBS="$(nproc)"

export LWJGL_SRC="${LWJGL_SRC:-$ROOT/src/lwjgl3-333}"
[ -d "$LWJGL_SRC" ] || { echo "::error::没有 3.3.3 源码"; exit 1; }
git -c safe.directory='*' -C "$LWJGL_SRC" apply --ignore-whitespace "$ROOT/patches/lwjgl3-333-freebsd.patch"

core=modules/lwjgl/core/src/main/java/org/lwjgl
cp "$ROOT/src/lwjgl3-android/$core"/{LWJGLException,BufferUtils}.java "$LWJGL_SRC/$core/"

NATIVES="$LWJGL_SRC/bin/libs/native/freebsd/$ARCH"
mkdir -p "$NATIVES/org/lwjgl"/{glfw,openal,freetype,jemalloc}

# ---------- 1. FreeBSD sysroot ----------
if [ ! -d "$SYSROOT/usr/include" ]; then
  curl -sfL -o /tmp/base-$ARCH.txz "https://download.freebsd.org/ftp/releases/$REL/14.4-RELEASE/base.txz"
  mkdir -p "$SYSROOT" && tar -xJf /tmp/base-$ARCH.txz -C "$SYSROOT"
fi

# ---------- 2. clang 包装（target + sysroot + libc++） ----------
mkdir -p crossbin-$ARCH
for cc in clang clang++; do
  printf '#!/bin/sh\nexec /usr/bin/%s --target=%s --sysroot=%s -fuse-ld=lld -Wno-unused-command-line-argument -stdlib=libc++ -isystem %s/usr/include/c++/v1 -isystem %s/usr/include "$@"\n' \
    "$cc" "$TARGET" "$SYSROOT" "$SYSROOT" "$SYSROOT" > "crossbin-$ARCH/$cc"
  chmod +x "crossbin-$ARCH/$cc"
done
LLVM_STRIP="$(ls /usr/bin/llvm-strip* 2>/dev/null | head -1)"
printf '#!/bin/sh\nexec %s "$@"\n' "$LLVM_STRIP" > crossbin-$ARCH/strip
chmod +x crossbin-$ARCH/strip
export PATH="$ROOT/crossbin-$ARCH:$PATH"

# Linux JDK 没有 include/freebsd/jni_md.h（FreeBSD 构建脚本会找它）
[ -e "$JAVA_HOME/include/freebsd" ] || sudo ln -s linux "$JAVA_HOME/include/freebsd"

# ---------- 3. libffi / jemalloc 源码编（FreeBSD 无 jemalloc 包） ----------
if [ ! -f "$NATIVES/org/lwjgl/libffi.a" ]; then
  curl -sfL -o /tmp/libffi.tgz https://github.com/libffi/libffi/releases/download/v3.4.6/libffi-3.4.6.tar.gz
  rm -rf /tmp/libffi-3.4.6 && tar -xzf /tmp/libffi.tgz -C /tmp
  ( cd /tmp/libffi-3.4.6 \
    && CFLAGS="-O2 -fPIC" CC="$ROOT/crossbin-$ARCH/clang" ./configure --host="$TARGET" --disable-shared --enable-static >&2 \
    && make -j"$JOBS" >&2 )
  cp "$(find /tmp/libffi-3.4.6 -path '*.libs/libffi.a' | head -1)" "$NATIVES/org/lwjgl/libffi.a"
fi
if [ ! -f "$NATIVES/org/lwjgl/jemalloc/libjemalloc.so" ]; then
  curl -sfL -o /tmp/jemalloc.tar.bz2 https://github.com/jemalloc/jemalloc/releases/download/5.3.0/jemalloc-5.3.0.tar.bz2
  rm -rf /tmp/jemalloc-5.3.0 && tar -xjf /tmp/jemalloc.tar.bz2 -C /tmp
  ( cd /tmp/jemalloc-5.3.0 && ./configure --host="$TARGET" --disable-cxx CC="$ROOT/crossbin-$ARCH/clang" >&2 && make -j"$JOBS" >&2 )
  cp -H /tmp/jemalloc-5.3.0/lib/libjemalloc.so.2 "$NATIVES/org/lwjgl/jemalloc/libjemalloc.so"
fi

# ---------- 4. FreeBSD 预编译包：glfw / openal / freetype / libglvnd ----------
mkdir -p /tmp/pkgs-$ARCH && cd /tmp/pkgs-$ARCH
[ -f packagesite.yaml ] || { curl -sfL -o site.pkg "$SITE/packagesite.pkg" && zstd -dc site.pkg | tar -xf -; }
fetch_pkg() {
  local ver
  ver=$(jq -r --arg n "$1" 'select(.name==$n) | .version' packagesite.yaml | head -1)
  [ -n "$ver" ] && [ "$ver" != null ] || { echo "::warning::pkg 仓库没有 $1"; return 1; }
  [ -d "$1" ] && return 0
  curl -sfL -o "$1.pkg" "$SITE/All/$1-$ver.pkg"
  mkdir -p "$1" && zstd -dc "$1.pkg" | tar -xf - -C "$1"
  echo "  + $1-$ver"
}
fetch_pkg glfw
fetch_pkg openal-soft
fetch_pkg freetype2
fetch_pkg libglvnd

cd "$ROOT"
stage() { local hit; hit="$(find "/tmp/pkgs-$ARCH/$1" -name "$2" | head -1)"; [ -n "$hit" ] || { echo "::error::$1 里没有 $2"; exit 1; }; cp -H "$hit" "$3"; }
stage glfw       'libglfw.so.3'     "$NATIVES/org/lwjgl/glfw/libglfw.so"
stage openal-soft 'libopenal.so.1'  "$NATIVES/org/lwjgl/openal/libopenal.so"
stage freetype2  'libfreetype.so.6' "$NATIVES/org/lwjgl/freetype/libfreetype.so"

# opengl 链接要 -lGL
GL_SO="$(find /tmp/pkgs-$ARCH/libglvnd -name 'libGL.so' | head -1)"
[ -n "$GL_SO" ] && { sudo mkdir -p /usr/local/lib; sudo cp -H "$GL_SO" /usr/local/lib/libGL.so; }

# ---------- 5. 构建 ----------
JAVA_JARS=1 LWJGL_BUILD_ARCH="$ARCH" LWJGL_BUILD_OFFLINE=true \
  PLATFORM=freebsd PLATFORM_ARCH="$ARCH" OUT_ARCH="$OUT" EXT=so \
  KEEP="${KEEP:-egl glfw openal vulkan opengl opengles stb freetype jemalloc tinyfd}" \
  SHIP="${SHIP:-lwjgl lwjgl-glfw lwjgl-opengl lwjgl-openal lwjgl-stb lwjgl-freetype lwjgl-jemalloc lwjgl-tinyfd}" \
  ANT_EXTRA="-Dplatform=freebsd" \
  bash "$ROOT/workflow/build-lwjgl3.sh"
if [ "$ARCH" = x64 ]; then
  bash "$ROOT/workflow/build-lwjglx-333.sh" "$ROOT/publish/${LIB_NAME:-lwjgl}"
fi
