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
KEEP="glfw openal opengl stb"
ALL="assimp bgfx egl fmod freetype harfbuzz hwloc jawt jemalloc ktx llvm lmdb lz4 meshoptimizer mimalloc msdfgen nanovg nfd nuklear odbc opencl opengles openxr opus par renderdoc rpmalloc sdl shaderc spng spvc tinyexr tinyfd vulkan xxhash yoga zstd"

FLAGS=()
for b in $ALL; do
  case " $KEEP " in *" $b "*) ;; *) FLAGS+=("-Dbinding.$b=false") ;; esac
done

cd "$ROOT/src/lwjgl3"
ant -emacs "${FLAGS[@]}" compile-templates
ant -emacs "${FLAGS[@]}" compile-native ${ANT_EXTRA:-}

NATIVE_DIR="$ROOT/src/lwjgl3/bin/libs/native/${PLATFORM}/${PLATFORM_ARCH}"
if [ ! -d "$NATIVE_DIR" ]; then
  echo "::error::未生成原生库: $NATIVE_DIR"
  ls -R "$ROOT/src/lwjgl3/bin/libs/native" || true
  exit 1
fi

# 每个模块一个 natives jar，库文件平铺在 jar 根目录（LWJGL 加载器按根目录查找）
for dir in "$NATIVE_DIR"/*/; do
  module="$(basename "$dir")"
  case "$module" in
    lwjgl) lib="lwjgl" ;;
    *) lib="lwjgl-${module}" ;;
  esac
  shopt -s nullglob
  libs=("$dir"*."$EXT")
  [ ${#libs[@]} -gt 0 ] || continue

  out="$ROOT/publish/${lib}/${OUT_ARCH}"
  mkdir -p "$out"
  ( cd "$dir" && jar cfM "$out/${lib}-natives-${OUT_ARCH}.jar" *."$EXT" )
  echo "published ${lib}/${OUT_ARCH} <- ${#libs[@]} file(s)"
done
