#!/usr/bin/env bash
# Android（NDK）下交叉编 LWJGL 3.4.3 的 natives —— MC 26.3+ 用 SDL/Vulkan 之后的路线。
# 现为 spike：只编 core + stb，验证 3.4.3 的 C 代码能否在 bionic 上过。
set -euo pipefail

ROOT="${ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT"

# Android 专用的构建补丁（bionic 头文件冲突、-Werror 放宽、C++ 静态 libc++）
git -c safe.directory='*' -C src/lwjgl3 apply "$ROOT/patches/lwjgl3-android-3.4.3.patch"
export ANDROID=1

ABI="${ABI:-arm64}"
case "$ABI" in
  arm64) NDK_TARGET=aarch64-linux-android ;;
  arm32) NDK_TARGET=armv7a-linux-androideabi ;;
  x64)   NDK_TARGET=x86_64-linux-android ;;
  x86)   NDK_TARGET=i686-linux-android ;;
  *)     echo "::error::未知 ABI: $ABI"; exit 1 ;;
esac
API=24   # bionic 的 preadv/pwritev 等要 API 24 才可见（MC 现代版本最低也是 Android 7）

NDK="${ANDROID_NDK_HOME:-$(ls -d /usr/local/lib/android/sdk/ndk/* | sort -V | tail -1)}"
[ -d "$NDK" ] || { echo "::error::找不到 NDK"; exit 1; }
BIN="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin"
TOOL="${BIN}/${NDK_TARGET}${API}-"

# LWJGL 的构建脚本按 ${gcc.prefix}gcc / g++ / strip 找工具；NDK 里是 <target><api>-clang。
# 注意不能直接软链 NDK 的 *-clang：那是个脚本，会按自身所在目录去找真 clang。改成自己写包装。
SHIM=/tmp/ndkbin
mkdir -p "$SHIM"
for pair in "gcc:clang" "g++:clang++"; do
  name="${pair%%:*}"; real="${pair##*:}"
  printf '#!/bin/sh\nexec %s/%s --target=%s%s "$@"\n' "$BIN" "$real" "$NDK_TARGET" "$API" > "$SHIM/${NDK_TARGET}${API}-${name}"
  chmod +x "$SHIM/${NDK_TARGET}${API}-${name}"
done
printf '#!/bin/sh\nexec %s/llvm-strip "$@"\n' "$BIN" > "$SHIM/${NDK_TARGET}${API}-strip"
chmod +x "$SHIM/${NDK_TARGET}${API}-strip"
"$SHIM/${NDK_TARGET}${API}-gcc" --version | head -1

NATIVES="src/lwjgl3/bin/libs/native/linux/${ABI}/org/lwjgl"
mkdir -p "$NATIVES"

# libffi：上游按平台预编译，Android 没有——必须自己用 NDK 编
if [ ! -f "$NATIVES/libffi.a" ]; then
  curl -sL -o /tmp/libffi.tgz https://github.com/libffi/libffi/releases/download/v3.8.0/libffi-3.8.0.tar.gz
  tar -xzf /tmp/libffi.tgz -C /tmp
  ( cd /tmp/libffi-3.8.0 \
    && ./configure --host="${NDK_TARGET}" --disable-shared --enable-static CC="${TOOL}clang" \
    && make -j"$(nproc)" )
  # cross 构建会放到 <host>/ 子目录里
  LIBFFI_A="$(find /tmp/libffi-3.8.0 -path '*.libs/libffi.a' | head -1)"
  [ -n "$LIBFFI_A" ] || { echo "::error::没找到 libffi.a"; find /tmp/libffi-3.8.0 -name 'libffi.a' | head; exit 1; }
  cp "$LIBFFI_A" "$NATIVES/libffi.a"
fi

# jemalloc / freetype：上游没有 android 预编译版，用 NDK 编
build_dep() {  # $1=url  $2=解压目录名  $3=configure 额外参数  $4=产出的 .so 匹配
  local url="$1" dir="$2" extra="$3" pattern="$4"
  if [ ! -d "/tmp/$dir" ]; then
    curl -sfL -o "/tmp/$dir.arc" "$url" || { echo "::error::下载失败 $url"; exit 1; }
    case "$url" in
      *.tar.bz2) tar -xjf "/tmp/$dir.arc" -C /tmp ;;
      *)         tar -xzf "/tmp/$dir.arc" -C /tmp ;;
    esac
  fi
  ( cd "/tmp/$dir" \
    && CC="${TOOL}clang" ./configure --host="${NDK_TARGET}" $extra >&2 \
    && make -j"$(nproc)" >&2 )
  local so
  so="$(find "/tmp/$dir" -name "$pattern" -type f | head -1)"
  [ -n "$so" ] || { echo "::error::$dir 没产出 $pattern"; exit 1; }
  echo "$so"
}

JEM_SO="$(build_dep https://github.com/jemalloc/jemalloc/releases/download/5.3.0/jemalloc-5.3.0.tar.bz2 \
  jemalloc-5.3.0 "--disable-cxx" 'libjemalloc.so*')"
mkdir -p "$NATIVES/jemalloc" && cp -H "$JEM_SO" "$NATIVES/jemalloc/libjemalloc.so"

FT_SO="$(build_dep https://downloads.sourceforge.net/project/freetype/freetype2/2.13.2/freetype-2.13.2.tar.gz \
  freetype-2.13.2 "--without-zlib --with-brotli=no --with-bzip2=no --with-png=no --with-harfbuzz=no --enable-static=no --enable-shared=yes" \
  'libfreetype.so*')"
mkdir -p "$NATIVES/freetype" && cp -H "$FT_SO" "$NATIVES/freetype/libfreetype.so"

# SDL3：MC 26.3+ 的窗口/输入全靠它，用 NDK 自带的 cmake toolchain 编
if [ ! -f "$NATIVES/sdl/libSDL3.so" ]; then
  [ -d /tmp/SDL3 ] || {
    curl -sfL -o /tmp/sdl3.tar.gz "https://github.com/libsdl-org/SDL/releases/download/release-3.4.22/SDL3-3.4.22.tar.gz" \
      || { echo "::error::SDL3 下载失败"; exit 1; }
    mkdir -p /tmp/SDL3 && tar -xzf /tmp/sdl3.tar.gz -C /tmp/SDL3 --strip-components 1
  }
  cmake -S /tmp/SDL3 -B /tmp/sdl3-build \
    -DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI="$(case "$ABI" in arm64) echo arm64-v8a ;; arm32) echo armeabi-v7a ;; x64) echo x86_64 ;; x86) echo x86 ;; esac)" \
    -DANDROID_PLATFORM="android-${API}" \
    -DCMAKE_BUILD_TYPE=Release \
    -DSDL_SHARED=ON -DSDL_STATIC=OFF -DSDL_TESTS=OFF -DSDL_EXAMPLES=OFF -DSDL_INSTALL=OFF >&2
  cmake --build /tmp/sdl3-build --target SDL3-shared -j"$(nproc)" >&2
  mkdir -p "$NATIVES/sdl"
  cp -H "$(find /tmp/sdl3-build -name 'libSDL3.so' -type f | head -1)" "$NATIVES/sdl/libSDL3.so"
fi

# openal / shaderc：直接用 Pojav 的 Android 预编译产物
case "$ABI" in arm64) NDK_ABI=arm64-v8a ;; arm32) NDK_ABI=armeabi-v7a ;; x64) NDK_ABI=x86_64 ;; x86) NDK_ABI=x86 ;; esac
mkdir -p "$NATIVES/openal" "$NATIVES/shaderc"
curl -sfL -o "$NATIVES/openal/libopenal.so" \
  "https://github.com/PojavLauncherTeam/PojavLauncher/raw/v3_openjdk/app_pojavlauncher/src/main/jniLibs/${NDK_ABI}/libopenal.so" \
  || { echo "::error::openal 下载失败"; exit 1; }
curl -sfL -o /tmp/shaderc.zip \
  "https://github.com/PojavLauncherTeam/shaderc/releases/download/v2024.2-pojav/libshaderc-${NDK_ABI}.zip" \
  || { echo "::error::shaderc 下载失败"; exit 1; }
unzip -o -j /tmp/shaderc.zip -d "$NATIVES/shaderc" >/dev/null
[ -f "$NATIVES/shaderc/libshaderc.so" ] || mv "$NATIVES/shaderc"/*.so "$NATIVES/shaderc/libshaderc.so" 2>/dev/null || true

# spvc（SPIRV-Cross C API）：MC 26.4 默认 Vulkan，反射/交叉编译要用
if [ ! -f "$NATIVES/spvc/libspirv-cross.so" ]; then
  [ -d /tmp/spvc-src ] || git clone --depth 1 https://github.com/KhronosGroup/SPIRV-Cross.git /tmp/spvc-src
  cmake -S /tmp/spvc-src -B /tmp/spvc-build \
    -DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI="$NDK_ABI" -DANDROID_PLATFORM="android-${API}" \
    -DCMAKE_BUILD_TYPE=Release \
    -DSPIRV_CROSS_ENABLE_TESTS=OFF -DSPIRV_CROSS_ENABLE_GLSL=ON -DSPIRV_CROSS_ENABLE_CPP=ON \
    -DSPIRV_CROSS_ENABLE_C_API=ON -DSPIRV_CROSS_ENABLE_UTIL=ON \
    -DSPIRV_CROSS_SHARED=ON >&2
  cmake --build /tmp/spvc-build --target spirv-cross-c-shared -j"$(nproc)" >&2
  mkdir -p "$NATIVES/spvc"
  cp -H "$(find /tmp/spvc-build -name 'libspirv-cross-c-shared.so*' -type f | head -1)" "$NATIVES/spvc/libspirv-cross.so"
fi

# 外部库都带调试信息，strip 掉再打包（SDL3 10MB、openal 15MB 能降到 1-2MB）
for f in "$NATIVES"/sdl/libSDL3.so "$NATIVES"/openal/libopenal.so \
         "$NATIVES"/shaderc/libshaderc.so "$NATIVES"/jemalloc/libjemalloc.so \
         "$NATIVES"/freetype/libfreetype.so "$NATIVES"/spvc/libspirv-cross.so; do
  [ -f "$f" ] && "${BIN}/llvm-strip" --strip-unneeded "$f" 2>/dev/null || true
done

LWJGL_BUILD_ARCH="$ABI" LWJGL_BUILD_OFFLINE=true \
  PLATFORM=linux PLATFORM_ARCH="$ABI" OUT_ARCH="android-${ABI}" EXT=so \
  KEEP="${KEEP:-sdl stb openal jemalloc freetype vma vulkan shaderc spvc opengl}" \
  SHIP="${SHIP:-lwjgl lwjgl-sdl lwjgl-stb lwjgl-openal lwjgl-jemalloc lwjgl-freetype lwjgl-vma lwjgl-shaderc lwjgl-spvc lwjgl-opengl}" \
  ANT_EXTRA="-Dgcc.prefix=${SHIM}/${NDK_TARGET}${API}-" \
  bash "$ROOT/workflow/build-lwjgl3.sh"
