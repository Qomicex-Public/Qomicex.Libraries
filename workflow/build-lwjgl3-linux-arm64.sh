#!/usr/bin/env bash
# 在 x86_64 Linux 上交叉编译 linux-arm64（glibc）的 LWJGL 3.4.3 natives。
# 动机：官方 build.lwjgl.org 的 linux/arm64 产物在 Fedora arm64 等系统上起不来，自己编一份。
set -euo pipefail

ROOT="${ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT"

TRIPLET=aarch64-linux-gnu
DEB_ARCH=arm64
OUT_ARCH="${OUT_ARCH:-linux-arm64}"
SRC="${LWJGL_SRC:-$ROOT/src/lwjgl3}"
export LWJGL_SRC="$SRC"
NATIVES="$SRC/bin/libs/native/linux/arm64"
mkdir -p "$NATIVES/org/lwjgl"
JOBS="$(nproc)"

# outer 脚本负责装 gcc-aarch64-linux-gnu / g++-aarch64-linux-gnu / libc6-dev-arm64-cross / cmake /
# dpkg / patchelf / 以及 X11 头文件；这里只做构建。

# ---------- 1. libffi（core 依赖，必须 -fPIC） ----------
if [ ! -f "$NATIVES/org/lwjgl/libffi.a" ]; then
  curl -sfL -o /tmp/libffi.tgz https://github.com/libffi/libffi/releases/download/v3.8.0/libffi-3.8.0.tar.gz
  rm -rf /tmp/libffi-3.8.0 && tar -xzf /tmp/libffi.tgz -C /tmp
  ( cd /tmp/libffi-3.8.0 \
    && CFLAGS="-O2 -fPIC" ./configure --host="$TRIPLET" --disable-shared --enable-static --prefix=/tmp/libffi-out >&2 \
    && make -j"$JOBS" >&2 && make install >&2 )
  cp /tmp/libffi-out/lib/libffi.a "$NATIVES/org/lwjgl/libffi.a"
fi

# ---------- 2. glfw / openal（源码，与 loongarch 相同的做法） ----------
build_cmake() {  # $1=源码目录名  $2=build 目录  $3...=cmake 参数
  local src="$1" build="$2"; shift 2
  cmake -S "$src" -B "$build" -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=aarch64 \
    -DCMAKE_C_COMPILER=aarch64-linux-gnu-gcc -DCMAKE_CXX_COMPILER=aarch64-linux-gnu-g++ \
    "$@" >&2
  cmake --build "$build" -j"$JOBS" >&2
}

if [ ! -f "$NATIVES/org/lwjgl/glfw/libglfw.so" ]; then
  [ -d /tmp/glfw-src ] || git clone --depth 1 https://github.com/LWJGL-CI/glfw.git /tmp/glfw-src
  build_cmake /tmp/glfw-src /tmp/glfw-build \
    -DX11_X11_LIB=/usr/lib/x86_64-linux-gnu/libX11.so \
    -DX11_X11_INCLUDE_PATH=/usr/include -DX11_Xrandr_INCLUDE_PATH=/usr/include \
    -DX11_Xinerama_INCLUDE_PATH=/usr/include -DX11_Xkb_INCLUDE_PATH=/usr/include/X11 \
    -DX11_Xcursor_INCLUDE_PATH=/usr/include -DX11_Xi_INCLUDE_PATH=/usr/include \
    -DX11_Xshape_INCLUDE_PATH=/usr/include \
    -DGLFW_BUILD_EXAMPLES=OFF -DGLFW_BUILD_TESTS=OFF -DGLFW_BUILD_DOCS=OFF \
    -DBUILD_SHARED_LIBS=ON -DGLFW_BUILD_SHARED_LIBRARY=ON \
    -DGLFW_BUILD_WAYLAND=OFF -DGLFW_BUILD_X11=ON
  mkdir -p "$NATIVES/org/lwjgl/glfw"
  cp -H "$(find /tmp/glfw-build -name 'libglfw.so.*' -type f | head -1)" "$NATIVES/org/lwjgl/glfw/libglfw.so"
fi

if [ ! -f "$NATIVES/org/lwjgl/openal/libopenal.so" ]; then
  # 不自己编 OpenAL Soft：Ubuntu 22.04 的 GCC 11 过不了它的 C++23 ranges 代码。
  # 用 Debian arm64 的 libopenal1（与 freebsd-arm64 的做法一致）。
  :
fi

# ---------- 3. Debian arm64 包：sdl / jemalloc / freetype / shaderc / spvc / libGL ----------
BASE=https://deb.debian.org/debian
fetch_pool() {  # $1=pool 子目录  $2=包名匹配  $3=目标目录
  local deb
  deb=$(curl -sL "$BASE/$1/" | grep -o "$2" | sort -u | sort -V | tail -1 || true)
  [ -n "$deb" ] || { echo "::warning::$1 里没匹配到 $2"; return 0; }
  curl -sfL -o /tmp/x.deb "$BASE/$1/$deb"
  rm -rf /tmp/x && mkdir -p /tmp/x && dpkg -x /tmp/x.deb /tmp/x
  find /tmp/x -name '*.so*' -type f -exec cp -H {} "$3/" \;
  echo "  + $deb"
}

mkdir -p "$NATIVES"/{sdl,jemalloc,freetype,shaderc,spvc,openal}
fetch_pool pool/main/j/jemalloc       "libjemalloc2_[^\"]*_${DEB_ARCH}\.deb"          "$NATIVES/jemalloc"
fetch_pool pool/main/libs/libsdl3     "libsdl3-0_[^\"]*_${DEB_ARCH}\.deb"            "$NATIVES/sdl"
fetch_pool pool/main/j/jemalloc       "libjemalloc2_[^\"]*_${DEB_ARCH}\.deb"          "$NATIVES/jemalloc"
fetch_pool pool/main/f/freetype       "libfreetype6_[^\"]*_${DEB_ARCH}\.deb"          "$NATIVES/freetype"
fetch_pool pool/main/s/shaderc        "libshaderc1_[^\"]*_${DEB_ARCH}\.deb"           "$NATIVES/shaderc"
fetch_pool pool/main/s/spirv-cross    "libspirv-cross-c-shared0_[^\"]*_${DEB_ARCH}\.deb" "$NATIVES/spvc"
fetch_pool pool/main/o/openal-soft    "libopenal1_[^\"]*_${DEB_ARCH}\.deb"            "$NATIVES/openal"

[ -e "$NATIVES/openal/libopenal.so" ]     || cp -H "$NATIVES"/openal/libopenal.so.*      "$NATIVES/openal/libopenal.so"

[ -e "$NATIVES/sdl/libSDL3.so" ]          || cp -H "$NATIVES"/sdl/libSDL3.so.0*        "$NATIVES/sdl/libSDL3.so"
[ -e "$NATIVES/jemalloc/libjemalloc.so" ] || cp -H "$NATIVES"/jemalloc/libjemalloc.so.* "$NATIVES/jemalloc/libjemalloc.so"
[ -e "$NATIVES/freetype/libfreetype.so" ] || cp -H "$NATIVES"/freetype/libfreetype.so.* "$NATIVES/freetype/libfreetype.so"
[ -e "$NATIVES/shaderc/libshaderc.so" ]   || cp -H "$NATIVES"/shaderc/libshaderc.so.1*  "$NATIVES/shaderc/libshaderc.so"
[ -e "$NATIVES/spvc/libspirv-cross.so" ]  || cp -H "$NATIVES"/spvc/libspirv-cross-c-shared.so.* "$NATIVES/spvc/libspirv-cross.so"

# opengl 模块链接要 -lGL：用 Debian arm64 的 libglvnd，放到链接器能找到的目录
mkdir -p /tmp/glvnd
fetch_pool pool/main/libg/libglvnd "libglvnd0_[^\"]*_${DEB_ARCH}\.deb" /tmp/glvnd
GL_SO="$(find /tmp/glvnd -name 'libGL.so.1' | head -1)"
mkdir -p /tmp/glstub
[ -n "$GL_SO" ] && cp -H "$GL_SO" /tmp/glstub/libGL.so

# 外部库统一 strip
for f in "$NATIVES"/{sdl,shaderc,openal,glfw,jemalloc,freetype,spvc}/lib*.so; do
  [ -f "$f" ] && aarch64-linux-gnu-strip --strip-unneeded "$f" 2>/dev/null || true
done

# ---------- 4. 构建 ----------
LWJGL_BUILD_ARCH=arm64 LWJGL_BUILD_OFFLINE=true \
  PLATFORM=linux PLATFORM_ARCH=arm64 OUT_ARCH="$OUT_ARCH" EXT=so \
  KEEP="${KEEP:-egl glfw sdl shaderc jemalloc freetype spvc vma opengl stb vulkan tinyfd}" \
  SHIP="${SHIP:-lwjgl lwjgl-glfw lwjgl-sdl lwjgl-shaderc lwjgl-jemalloc lwjgl-freetype lwjgl-spvc lwjgl-vma lwjgl-openal lwjgl-opengl lwjgl-stb lwjgl-tinyfd}" \
  ANT_EXTRA="-Dgcc.libpath.opengl=/tmp/glstub" \
  bash "$ROOT/workflow/build-lwjgl3.sh"
