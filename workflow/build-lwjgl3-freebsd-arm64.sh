#!/usr/bin/env bash
# 在 FreeBSD arm64 机器/VM 里跑，工作目录需为仓库根。
# 依赖: pkg install openjdk8 apache-ant git curl gmake zstd gtk3 dbus cmake libX11 libXrandr libXinerama libXcursor libXi libXext
set -euo pipefail

ROOT="${ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT"

JOBS="$(sysctl -n hw.ncpu)"
NATIVES="src/lwjgl3/bin/libs/native/freebsd/arm64"
mkdir -p "$NATIVES/org/lwjgl" "$NATIVES/org/lwjgl/glfw" "$NATIVES/org/lwjgl/openal"

# LWJGL 的 libffi.a / libglfw.so / libopenal.so 是 build.lwjgl.org 上按平台预编译的，没有 freebsd-arm64。
# libffi 必须是 3.8.0：上游 vendored 的 ffi.h 里有 ffi_call_plan_* 等 3.8 才有的符号。
curl -sL -o /tmp/libffi.tgz https://github.com/libffi/libffi/releases/download/v3.8.0/libffi-3.8.0.tar.gz
tar -xzf /tmp/libffi.tgz -C /tmp
( cd /tmp/libffi-3.8.0 && ./configure --disable-shared --enable-static && make -j"$JOBS" )
cp /tmp/libffi-3.8.0/.libs/libffi.a "$NATIVES/org/lwjgl/libffi.a"

# glfw：X11 在运行时 dlopen，编译期只要头文件
git clone --depth 1 https://github.com/LWJGL-CI/glfw.git /tmp/glfw-src
cmake -S /tmp/glfw-src -B /tmp/glfw-build -DCMAKE_BUILD_TYPE=Release \
  -DGLFW_BUILD_EXAMPLES=OFF -DGLFW_BUILD_TESTS=OFF -DGLFW_BUILD_DOCS=OFF \
  -DBUILD_SHARED_LIBS=ON -DGLFW_BUILD_SHARED_LIBRARY=ON \
  -DGLFW_BUILD_WAYLAND=OFF -DGLFW_BUILD_X11=ON
cmake --build /tmp/glfw-build -j"$JOBS"
cp "$(find /tmp/glfw-build -name 'libglfw.so.*' -type f | head -1)" "$NATIVES/org/lwjgl/glfw/libglfw.so"

# openal：FreeBSD 走 OSS 后端，其余后端关掉
git clone --depth 1 https://github.com/LWJGL-CI/openal-soft.git /tmp/openal-src
cmake -S /tmp/openal-src -B /tmp/openal-build -DCMAKE_BUILD_TYPE=Release \
  -DALSOFT_EXAMPLES=OFF -DALSOFT_TESTS=OFF -DALSOFT_UTILS=OFF \
  -DALSOFT_BACKEND_SDL2=OFF -DALSOFT_BACKEND_SDL3=OFF -DALSOFT_BACKEND_WAVE=OFF \
  -DALSOFT_BACKEND_ALSA=OFF -DALSOFT_BACKEND_PULSEAUDIO=OFF -DALSOFT_BACKEND_PIPEWIRE=OFF
cmake --build /tmp/openal-build -j"$JOBS"
cp "$(find /tmp/openal-build -name 'libopenal.so.*.*' -type f | head -1)" "$NATIVES/org/lwjgl/openal/libopenal.so"

strip -x "$NATIVES/org/lwjgl/glfw/libglfw.so" "$NATIVES/org/lwjgl/openal/libopenal.so" || true

LWJGL_BUILD_OFFLINE=true PLATFORM=freebsd PLATFORM_ARCH=arm64 OUT_ARCH=freebsd-arm64 EXT=so \
  ANT_EXTRA="-Dclang.version.print=true" bash "$ROOT/workflow/build-lwjgl3.sh"
