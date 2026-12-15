#!/usr/bin/env bash
# LWJGL 3.4.1 的 linux-loongarch64 natives（MC 26.1/26.2 线，GLFW 路线）。
# 上游不支持 loongarch64：打 patches/lwjgl3-341-loongarch64.patch 后在 x86_64 主机上交叉编译。
# 依赖（外层 CI 装）：gcc/g++-loongarch64-linux-gnu、cmake、dpkg、patchelf、X11/ALSA 头文件。
set -euo pipefail

ROOT="${ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT"

SRC="${LWJGL_SRC:-$ROOT/src/lwjgl3-341}"
export LWJGL_SRC="$SRC"
[ -d "$SRC" ] || { echo "::error::没有 3.4.1 源码：$SRC"; exit 1; }

TRIPLET=loongarch64-linux-gnu
BASE=https://deb.debian.org/debian
JOBS="$(nproc)"
N="$SRC/bin/libs/native/linux/loongarch64/org/lwjgl"
mkdir -p "$N"/{glfw,openal,jemalloc,freetype,shaderc,spvc}

git -c safe.directory='*' -C "$SRC" apply "$ROOT/patches/lwjgl3-341-loongarch64.patch"

# ---------- 1. libffi（core 的静态依赖，必须 -fPIC） ----------
# 3.4.1 vendored 的 ffi.h 是 3.5.0，但 ffi_cif 布局与 3.8.0 相同（3.8.0 只加了新 API），
# 与其它平台脚本共用 3.8.0，省得单独维护一份。
if [ ! -f "$N/libffi.a" ]; then
  curl -sfL -o /tmp/libffi.tgz https://github.com/libffi/libffi/releases/download/v3.8.0/libffi-3.8.0.tar.gz
  rm -rf /tmp/libffi-3.8.0 && tar -xzf /tmp/libffi.tgz -C /tmp
  ( cd /tmp/libffi-3.8.0 \
    && CFLAGS="-O2 -fPIC" ./configure --host="$TRIPLET" --disable-shared --enable-static >&2 \
    && make -j"$JOBS" >&2 )
  cp "$(find /tmp/libffi-3.8.0 -path '*.libs/libffi.a' | head -1)" "$N/libffi.a"
fi

# ---------- 2. glfw / openal（源码交叉编：上游预编译产物没有 loong64） ----------
# 两者都在运行时 dlopen 系统库（X11 / ALSA），交叉编译只需要宿主头文件 + 链接期桩库。
build_cmake() {  # $1=源码目录  $2=build 目录  $3...=额外参数
  local src="$1" build="$2"; shift 2
  cmake -S "$src" -B "$build" -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=loongarch64 \
    -DCMAKE_C_COMPILER="${TRIPLET}-gcc" -DCMAKE_CXX_COMPILER="${TRIPLET}-g++" "$@" >&2
  cmake --build "$build" -j"$JOBS" >&2
}

if [ ! -f "$N/glfw/libglfw.so" ]; then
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
  cp -H "$(find /tmp/glfw-build -name 'libglfw.so.*' -type f | head -1)" "$N/glfw/libglfw.so"
fi

if [ ! -f "$N/openal/libopenal.so" ]; then
  printf '%s\n' 'void alsa_stub(void) {}' > /tmp/asound.c
  "${TRIPLET}-gcc" -shared -fPIC -Wl,-soname,libasound.so.2 -o /tmp/libasound.so.2 /tmp/asound.c
  ln -sf libasound.so.2 /tmp/libasound.so
  [ -d /tmp/openal-src ] || git clone --depth 1 https://github.com/LWJGL-CI/openal-soft.git /tmp/openal-src
  build_cmake /tmp/openal-src /tmp/openal-build \
    -DALSA_INCLUDE_DIR=/usr/include -DALSA_LIBRARY=/tmp/libasound.so \
    -DALSOFT_EXAMPLES=OFF -DALSOFT_TESTS=OFF -DALSOFT_UTILS=OFF \
    -DALSOFT_BACKEND_SDL2=OFF -DALSOFT_BACKEND_SDL3=OFF -DALSOFT_BACKEND_WAVE=OFF
  cp -H "$(find /tmp/openal-build -name 'libopenal.so.*.*' -type f | head -1)" "$N/openal/libopenal.so"
fi

# ---------- 3. Debian loong64 包：shaderc / jemalloc / freetype / spvc ----------
fetch_pool() {  # $1=pool 子目录  $2=包名正则  $3=目标目录
  local deb
  deb=$(curl -sL "$BASE/$1/" | grep -o "$2" | sort -u | sort -V | tail -1 || true)
  [ -n "$deb" ] || { echo "::warning::$1 里没匹配到 $2"; return 0; }
  curl -sfL -o /tmp/x.deb "$BASE/$1/$deb"
  rm -rf /tmp/x && mkdir -p /tmp/x && dpkg -x /tmp/x.deb /tmp/x
  find /tmp/x -name '*.so*' -type f -exec cp -H {} "$3/" \;
  echo "  + $deb"
}

fetch_pool pool/main/s/shaderc     'libshaderc1_[^"]*_loong64\.deb'              "$N/shaderc"
fetch_pool pool/main/j/jemalloc    'libjemalloc2_[^"]*_loong64\.deb'             "$N/jemalloc"
fetch_pool pool/main/f/freetype    'libfreetype6_[^"]*_loong64\.deb'             "$N/freetype"
fetch_pool pool/main/s/spirv-cross 'libspirv-cross-c-shared0_[^"]*_loong64\.deb' "$N/spvc"

# LWJGL 按固定文件名 dlopen：libjemalloc.so / libfreetype.so / libshaderc.so / libspirv-cross.so
[ -e "$N/shaderc/libshaderc.so" ]   || cp -H "$N"/shaderc/libshaderc.so.1*            "$N/shaderc/libshaderc.so"
[ -e "$N/jemalloc/libjemalloc.so" ] || cp -H "$N"/jemalloc/libjemalloc.so.*           "$N/jemalloc/libjemalloc.so"
[ -e "$N/freetype/libfreetype.so" ] || cp -H "$N"/freetype/libfreetype.so.*           "$N/freetype/libfreetype.so"
[ -e "$N/spvc/libspirv-cross.so" ]  || cp -H "$N"/spvc/libspirv-cross-c-shared.so.*   "$N/spvc/libspirv-cross.so"
rm -f "$N/shaderc/libshaderc.so.1"   # 只是 libshaderc.so 的副本，留着 jar 里会翻倍

for f in "$N"/{glfw,openal,shaderc,jemalloc,freetype,spvc}/lib*.so; do
  [ -f "$f" ] && "${TRIPLET}-strip" --strip-unneeded "$f" 2>/dev/null || true
done

# ---------- 4. 构建 ----------
# 3.4.1 的 opengl 模块不链接 libGL（运行期 dlopen），所以不像 3.4.3 那样需要 libGL 桩。
LWJGL_BUILD_ARCH=loongarch64 LWJGL_BUILD_OFFLINE=true \
  PLATFORM=linux PLATFORM_ARCH=loongarch64 OUT_ARCH=linux-loongarch64 EXT=so \
  KEEP="${KEEP:-egl glfw shaderc jemalloc freetype spvc vma opengl stb vulkan tinyfd}" \
  SHIP="${SHIP:-lwjgl lwjgl-glfw lwjgl-jemalloc lwjgl-openal lwjgl-opengl lwjgl-stb lwjgl-tinyfd lwjgl-shaderc lwjgl-spvc lwjgl-vma lwjgl-freetype}" \
  bash "$ROOT/workflow/build-lwjgl3.sh"

file "$N"/*/lib*.so || true
