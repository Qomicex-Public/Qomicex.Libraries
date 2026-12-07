#!/usr/bin/env bash
# 编译 LWJGL3 原生库并发布到 publish/<lib>/<arch>/。
# 用法: PLATFORM=linux PLATFORM_ARCH=x64 OUT_ARCH=linux-x64 bash workflow/build-lwjgl3.sh
set -euo pipefail

PLATFORM="${PLATFORM:-linux}"
PLATFORM_ARCH="${PLATFORM_ARCH:-x64}"
OUT_ARCH="${OUT_ARCH:-${PLATFORM}-${PLATFORM_ARCH}}"
EXT="${EXT:-so}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# Minecraft 需要 core + 这 4 个 binding，其余全部关掉：少下几十个上游库，构建从小时级降到分钟级。
# shortcut: 手写白名单，MC 换 binding 时要同步改。
KEEP="${KEEP:-egl glfw openal opengl stb vulkan}"
ALL="assimp bgfx egl fmod freetype harfbuzz hwloc jawt jemalloc ktx llvm lmdb lz4 meshoptimizer mimalloc msdfgen nanovg nfd nuklear odbc opencl opengles openxr opus par renderdoc rpmalloc sdl shaderc spng spvc tinyexr tinyfd vulkan xxhash yoga zstd"

FLAGS=()
for b in $ALL; do
  case " $KEEP " in *" $b "*) ;; *) FLAGS+=("-Dbinding.$b=false") ;; esac
done

cd "$ROOT/src/lwjgl3"
# 模板编译要下 kotlinc，必须在非离线状态下做；离线只用于跳过 natives 依赖下载。
env -u LWJGL_BUILD_OFFLINE ant -emacs "${FLAGS[@]}" compile-templates
ant -emacs "${FLAGS[@]}" compile-native ${ANT_EXTRA:-}

NATIVE_DIR="$ROOT/src/lwjgl3/bin/libs/native/${PLATFORM}/${PLATFORM_ARCH}"
if [ ! -d "$NATIVE_DIR" ]; then
  echo "::error::未生成原生库: $NATIVE_DIR"
  ls -R "$ROOT/src/lwjgl3/bin/libs/native" || true
  exit 1
fi

# 只发布 Minecraft 用得到的 5 个模块，其余 binding 即使编出来也不打包
SHIP="${SHIP:-lwjgl lwjgl-glfw lwjgl-openal lwjgl-opengl lwjgl-stb}"
shipped() { case " $SHIP " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

# natives 按文件名映射模块：liblwjgl.so -> lwjgl, liblwjgl_stb.so -> lwjgl-stb,
# libglfw.so -> lwjgl-glfw, libopenal.so -> lwjgl-openal（jar 内库文件平铺在根目录）
shopt -s globstar nullglob
found=0
while IFS= read -r so; do
  name="$(basename "$so" ".$EXT")"
  name="${name#lib}"
  case "$name" in
    lwjgl)        lib=lwjgl ;;
    lwjgl_*)      lib="lwjgl-${name#lwjgl_}" ;;
    glfw|openal)  lib="lwjgl-${name}" ;;
    *) continue ;;
  esac
  shipped "$lib" || continue

  out="$ROOT/publish/${lib}/${OUT_ARCH}"
  mkdir -p "$out"
  ( cd "$(dirname "$so")" && jar cfM "$out/${lib}-natives-${OUT_ARCH}.jar" "$(basename "$so")" )
  echo "published ${lib}/${OUT_ARCH} <- $(basename "$so")"
  found=$((found + 1))
done < <(find "$NATIVE_DIR" -name "lib*.$EXT" -type f)

[ "$found" -gt 0 ] || { echo "::error::没找到任何 lib*.$EXT"; exit 1; }

# Java jar 与架构无关，发布到 publish/<lib>/java/。
# Multi-Release 必须写进 manifest，否则 core 的 META-INF/versions/* 不会被 JVM 使用。
printf 'Manifest-Version: 1.0\nMulti-Release: true\n\n' > "$ROOT/jar-manifest.txt"
for dir in "$ROOT"/src/lwjgl3/bin/classes/lwjgl/*/; do
  module="$(basename "$dir")"
  case "$module" in
    core) lib=lwjgl ;;
    *)    lib="lwjgl-${module}" ;;
  esac
  shipped "$lib" || continue
  [ -n "$(find "$dir" -name '*.class' -print -quit)" ] || continue
  out="$ROOT/publish/${lib}/java"
  mkdir -p "$out"
  ( cd "$dir" && jar cfm "$out/${lib}.jar" "$ROOT/jar-manifest.txt" . )
  echo "published ${lib}/java <- $(find "$dir" -name '*.class' | wc -l) classes"
done
rm -f "$ROOT/jar-manifest.txt"
