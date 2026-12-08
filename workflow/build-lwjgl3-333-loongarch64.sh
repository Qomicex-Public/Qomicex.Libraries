#!/usr/bin/env bash
# LWJGL 3.3.3 的 linux-loongarch64 natives（给 MC ≤1.21.x 用）。
# 依赖：gcc-loongarch64-linux-gnu、cmake、patchelf、X11 头文件（outer workflow 安装）。
set -euo pipefail

ROOT="${ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT"

SRC="${LWJGL_SRC:-$ROOT/src/lwjgl3-333}"
export LWJGL_SRC="$SRC"
NATIVES="$SRC/bin/libs/native/linux/loongarch64"
JOBS="$(nproc)"
BASE=https://deb.debian.org/debian

[ -d "$SRC" ] || { echo "::error::没有 3.3.3 源码：$SRC"; exit 1; }
git -c safe.directory='*' -C "$SRC" apply "$ROOT/patches/lwjgl3-333-loongarch64.patch"

mkdir -p "$NATIVES/org/lwjgl" "$NATIVES/org/lwjgl/glfw" "$NATIVES/org/lwjgl/openal" \
         "$NATIVES/org/lwjgl/freetype"

# ---------- 1. libffi 3.4.6（与 3.3.3 vendored 头文件同代）----------
if [ ! -f "$NATIVES/org/lwjgl/libffi.a" ]; then
  curl -sfL -o /tmp/libffi.tgz https://github.com/libffi/libffi/releases/download/v3.4.6/libffi-3.4.6.tar.gz
  rm -rf /tmp/libffi-3.4.6 && tar -xzf /tmp/libffi.tgz -C /tmp
  ( cd /tmp/libffi-3.4.6 \
    && CFLAGS="-O2 -fPIC" ./configure --host=loongarch64-linux-gnu --disable-shared --enable-static >&2 \
    && make -j"$JOBS" >&2 )
  cp "$(find /tmp/libffi-3.4.6 -path '*.libs/libffi.a' | head -1)" "$NATIVES/org/lwjgl/libffi.a"
fi

# ---------- 2. glfw（源码）----------
if [ ! -f "$NATIVES/org/lwjgl/glfw/libglfw.so" ]; then
  [ -d /tmp/glfw-src ] || git clone --depth 1 https://github.com/LWJGL-CI/glfw.git /tmp/glfw-src
  cmake -S /tmp/glfw-src -B /tmp/glfw-build -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=loongarch64 \
    -DCMAKE_C_COMPILER=loongarch64-linux-gnu-gcc \
    -DX11_X11_LIB=/usr/lib/x86_64-linux-gnu/libX11.so \
    -DX11_X11_INCLUDE_PATH=/usr/include -DX11_Xrandr_INCLUDE_PATH=/usr/include \
    -DX11_Xinerama_INCLUDE_PATH=/usr/include -DX11_Xkb_INCLUDE_PATH=/usr/include/X11 \
    -DX11_Xcursor_INCLUDE_PATH=/usr/include -DX11_Xi_INCLUDE_PATH=/usr/include \
    -DX11_Xshape_INCLUDE_PATH=/usr/include \
    -DGLFW_BUILD_EXAMPLES=OFF -DGLFW_BUILD_TESTS=OFF -DGLFW_BUILD_DOCS=OFF \
    -DBUILD_SHARED_LIBS=ON -DGLFW_BUILD_SHARED_LIBRARY=ON \
    -DGLFW_BUILD_WAYLAND=OFF -DGLFW_BUILD_X11=ON >&2
  cmake --build /tmp/glfw-build -j"$JOBS" >&2
  cp -H "$(find /tmp/glfw-build -name 'libglfw.so.*' -type f | head -1)" "$NATIVES/org/lwjgl/glfw/libglfw.so"
fi

# ---------- 3. Debian loong64 包：openal / freetype ----------
fetch_pool() {  # $1=pool 子目录  $2=包名匹配  $3=目标目录
  local deb
  deb=$(curl -sL "$BASE/$1/" | grep -o "$2" | sort -u | sort -V | tail -1 || true)
  [ -n "$deb" ] || { echo "::error::$1 里没匹配到 $2"; exit 1; }
  curl -sfL -o /tmp/x.deb "$BASE/$1/$deb"
  rm -rf /tmp/x && mkdir -p /tmp/x && dpkg -x /tmp/x.deb /tmp/x
  find /tmp/x -name '*.so*' -type f -exec cp -H {} "$3/" \;
  echo "  + $deb"
}
fetch_pool pool/main/o/openal-soft "libopenal1_[^\"]*_loong64\.deb" "$NATIVES/org/lwjgl/openal"
fetch_pool pool/main/f/freetype    "libfreetype6_[^\"]*_loong64\.deb" "$NATIVES/org/lwjgl/freetype"
mkdir -p "$NATIVES/org/lwjgl/jemalloc"
fetch_pool pool/main/j/jemalloc    "libjemalloc2_[^\"]*_loong64\.deb" "$NATIVES/org/lwjgl/jemalloc"

[ -e "$NATIVES/org/lwjgl/openal/libopenal.so" ]     || cp -H "$NATIVES"/org/lwjgl/openal/libopenal.so.*     "$NATIVES/org/lwjgl/openal/libopenal.so"
[ -e "$NATIVES/org/lwjgl/freetype/libfreetype.so" ] || cp -H "$NATIVES"/org/lwjgl/freetype/libfreetype.so.* "$NATIVES/org/lwjgl/freetype/libfreetype.so"
[ -e "$NATIVES/org/lwjgl/jemalloc/libjemalloc.so" ] || cp -H "$NATIVES"/org/lwjgl/jemalloc/libjemalloc.so.* "$NATIVES/org/lwjgl/jemalloc/libjemalloc.so"

# opengl 链接要 -lGL：用桩库（loongarch 上驱动运行时会提供真的 libGL）
mkdir -p glstub
if [ ! -f glstub/libGL.so.1 ]; then
  printf '%s\n' \
    'void *glXGetProcAddress(const unsigned char *n) { (void)n; return 0; }' \
    'void *glXGetProcAddressARB(const unsigned char *n) { (void)n; return 0; }' \
    > glstub/gl.c
  loongarch64-linux-gnu-gcc -shared -fPIC -Wl,-soname,libGL.so.1 -o glstub/libGL.so.1 glstub/gl.c
fi

for f in "$NATIVES"/org/lwjgl/{glfw,openal,freetype}/lib*.so; do
  [ -f "$f" ] && loongarch64-linux-gnu-strip --strip-unneeded "$f" 2>/dev/null || true
done

# ---------- 4. 构建 ----------
LWJGL_BUILD_ARCH=loongarch64 LWJGL_BUILD_OFFLINE=true \
  PLATFORM=linux PLATFORM_ARCH=loongarch64 OUT_ARCH=linux-loongarch64 EXT=so \
  KEEP="${KEEP:-egl glfw vulkan opengl opengles stb freetype jemalloc tinyfd}" \
  SHIP="${SHIP:-lwjgl lwjgl-glfw lwjgl-opengl lwjgl-openal lwjgl-stb lwjgl-freetype lwjgl-jemalloc lwjgl-tinyfd}" \
  ANT_EXTRA="-Dgcc.libpath.opengl=$PWD/glstub" \
  bash "$ROOT/workflow/build-lwjgl3.sh"
