#!/usr/bin/env bash
# 编译 LWJGL3 原生库 + Java 类，按 Minecraft 的 libraries 布局发布。
# 用法: PLATFORM=linux PLATFORM_ARCH=x64 OUT_ARCH=linux-x64 bash workflow/build-lwjgl3.sh
# 产物: publish/<libName>/<artifactId>/<version>/<artifactId>-<version>.jar
set -euo pipefail

LIB_NAME="${LIB_NAME:-lwjgl}"   # publish 下的第一层，用来放不同的库

PLATFORM="${PLATFORM:-linux}"
PLATFORM_ARCH="${PLATFORM_ARCH:-x64}"
OUT_ARCH="${OUT_ARCH:-${PLATFORM}-${PLATFORM_ARCH}}"
EXT="${EXT:-so}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LWJGL_SRC="${LWJGL_SRC:-$ROOT/src/lwjgl3}"   # 可指向别的 checkout（例如 tag 3.3.3）

# Minecraft 需要 core + 这 4 个 binding；egl/vulkan 是 glfw 模板的编译依赖，必须一起开。
# shortcut: 手写白名单，MC 换 binding 时要同步改。
KEEP="${KEEP:-egl glfw openal opengl stb vulkan}"
# 从 build-bindings.xml 动态取全部 binding 名（含 <condition> 派生的 vma/remotery），
# 手写列表漏过 vma 导致编了 C++ 模块。CLI -D 会覆盖文件里的 <condition>，所以能关掉。
# 必须用 -E：FreeBSD 的 BSD sed 不认 BRE 里的 \| 交替，正则匹配不到就等于没关任何 binding。
ALL="$(sed -nE 's/.*(name|property)="binding\.([a-z0-9_]*)".*/\2/p' "$LWJGL_SRC/config/build-bindings.xml" | sort -u | tr '\n' ' ')"

FLAGS=()
for b in $ALL; do
  case " $KEEP " in *" $b "*) ;; *) FLAGS+=("-Dbinding.$b=false") ;; esac
done

cd "$LWJGL_SRC"
# 模板编译要下 kotlinc，必须在非离线状态下做；离线只用于跳过 natives 依赖下载。
# ANT_EXTRA 也要带上：跨平台构建靠 -Dplatform=<os> 指定目标平台的构建脚本。
env -u LWJGL_BUILD_OFFLINE ant -emacs "${FLAGS[@]}" compile-templates ${ANT_EXTRA:-}
ant -emacs "${FLAGS[@]}" compile-native ${ANT_EXTRA:-}

# 只发布 Minecraft 用得到的模块，其余 binding 即使编出来也不打包。
# MC ≤1.21.x 用 glfw；MC 26.3+ 换成 sdl（外加 jemalloc/freetype/shaderc/spvc/vma）。
SHIP="${SHIP:-lwjgl lwjgl-glfw lwjgl-openal lwjgl-opengl lwjgl-stb}"
shipped() { case " $SHIP " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

# 与官方 jar 对齐：每个库旁边放 .sha1（校验）和 .git（产出该二进制的源码 revision）
title_for() {
  case "$1" in
    lwjgl)        echo "Core" ;;
    lwjgl-glfw)   echo "GLFW" ;;
    lwjgl-openal) echo "OpenAL" ;;
    lwjgl-opengl) echo "OpenGL" ;;
    lwjgl-stb)    echo "stb" ;;
    lwjgl-sdl)    echo "SDL" ;;
    lwjgl-jemalloc) echo "jemalloc" ;;
    lwjgl-freetype) echo "FreeType" ;;
    lwjgl-shaderc) echo "Shaderc" ;;
    lwjgl-spvc)   echo "SPIRV-Cross" ;;
    lwjgl-vma)    echo "VMA" ;;
  esac
}
# 模块 -> natives jar 里的库文件名（不含 lib 前缀/扩展名）
native_name_for() {
  case "$1" in
    lwjgl)        echo "lwjgl" ;;
    lwjgl-glfw)   echo "glfw" ;;
    lwjgl-openal) echo "openal" ;;
    lwjgl-opengl) echo "lwjgl_opengl" ;;
    lwjgl-stb)    echo "lwjgl_stb" ;;
    lwjgl-sdl)    echo "SDL3" ;;
    lwjgl-jemalloc) echo "jemalloc" ;;
    lwjgl-freetype) echo "freetype" ;;
    lwjgl-shaderc) echo "shaderc" ;;
    lwjgl-spvc)   echo "spirv-cross" ;;
    lwjgl-vma)    echo "lwjgl_vma" ;;
    lwjgl-tinyfd) echo "lwjgl_tinyfd" ;;
    lwjgl-vulkan) echo "MoltenVK" ;;
  esac
}
gitrev() { git -c safe.directory='*' -C "$1" rev-parse HEAD 2>/dev/null || echo unknown; }
rev_for() {
  case "$1" in
    lwjgl-glfw)   [ -d "$ROOT/glfw-src" ]   && gitrev "$ROOT/glfw-src" && return ;;
    lwjgl-openal) [ -d "$ROOT/openal-src" ] && gitrev "$ROOT/openal-src" && return ;;
  esac
  gitrev "$LWJGL_SRC"
}
# FreeBSD base 没有 sha1sum，只有 sha1
sha1_of() {
  if command -v sha1sum >/dev/null 2>&1; then sha1sum "$1" | cut -d' ' -f1; else sha1 -q "$1"; fi
}

LIB_VERSION="$(sed -n 's/^lwjglVersion=//p' "$LWJGL_SRC/gradle.properties" | head -1)"
LIB_REV="$(gitrev "$LWJGL_SRC" | cut -c1-7)"

manifest_for() {  # $1=lib $2=classifier（空表示 Java jar）
  local lib="$1" classifier="${2:-}"
  {
    echo "Manifest-Version: 1.0"
    echo "Specification-Title: Lightweight Java Game Library - $(title_for "$lib")"
    echo "Specification-Version: $LIB_VERSION"
    echo "Specification-Vendor: lwjgl.org"
    echo "Implementation-Title: $lib"
    echo "Implementation-Version: build $LIB_REV"
    echo "Implementation-Vendor: lwjgl.org"
    echo "Multi-Release: true"
    [ -z "$classifier" ] || echo "LWJGL-Platform: $classifier"
    echo
  } > "$ROOT/jar-manifest.txt"
}

NATIVE_DIR="$LWJGL_SRC/bin/libs/native/${PLATFORM}/${PLATFORM_ARCH}"
if [ ! -d "$NATIVE_DIR" ]; then
  echo "::error::未生成原生库: $NATIVE_DIR"
  ls -R "$LWJGL_SRC/bin/libs/native" || true
  exit 1
fi

# natives：liblwjgl.so -> lwjgl, liblwjgl_stb.so -> lwjgl-stb, libglfw.so -> lwjgl-glfw,
# 库文件平铺在 jar 根目录，旁边是 .sha1 / .git，与官方 natives jar 一致。
# 按目录分组：同一目录下的额外 .so（例如 libshaderc 依赖的 libglslang）一起打进该模块的 jar，
# 配合 patchelf 的 $ORIGIN RPATH，就能在 natives 解压目录里互相找到。
shopt -s globstar nullglob
declare -A DIR_LIB=()
while IFS= read -r so; do
  name="$(basename "$so" ".$EXT")"
  name="${name#lib}"
  case "$name" in
    lwjgl)        lib=lwjgl ;;
    lwjgl_*)      lib="lwjgl-${name#lwjgl_}" ;;
    glfw|openal|jemalloc|freetype|shaderc) lib="lwjgl-${name}" ;;
    SDL3)         lib=lwjgl-sdl ;;
    spirv-cross)  lib=lwjgl-spvc ;;
    *) continue ;;
  esac
  [ -n "${DIR_LIB[$(dirname "$so")]:-}" ] || DIR_LIB[$(dirname "$so")]="$lib"
done < <(find "$NATIVE_DIR" -name "lib*.$EXT" -type f)

found=0
for dir in "${!DIR_LIB[@]}"; do
  lib="${DIR_LIB[$dir]}"
  shipped "$lib" || continue

  libfile="lib$(native_name_for "$lib").$EXT"
  artifact="${lib}-natives-${OUT_ARCH}"
  out="$ROOT/publish/${LIB_NAME}/${artifact}/${LIB_VERSION}"
  mkdir -p "$out"
  manifest_for "$lib" "$OUT_ARCH"
  notices=()
  if [ "$lib" = lwjgl-shaderc ] && [ -d "$dir/META-INF/licenses" ]; then
    notices+=(META-INF/licenses)
  fi
  ( cd "$dir" \
    && sha1_of "$libfile" > "$libfile.sha1" \
    && rev_for "$lib" > "$libfile.git" \
    && jar cfm "$out/${artifact}-${LIB_VERSION}.jar" "$ROOT/jar-manifest.txt" \
         "$libfile" "$libfile.sha1" "$libfile.git" "${notices[@]}" \
         $(ls *."$EXT"* 2>/dev/null | grep -v "^${libfile}\(\.sha1\|\.git\)\?$" || true) )
  echo "published ${artifact}/${LIB_VERSION} <- ${libfile} (+.sha1 +.git, dir=$(basename "$dir"))"
  found=$((found + 1))
done

[ "$found" -gt 0 ] || { echo "::error::没找到任何 lib*.$EXT"; exit 1; }

# Java jar 与架构无关；主 jar 根部也带一份 natives 的 .sha1（官方 jar 就是这个结构）。
# 只有用 JDK 25 构建（JAVA8_HOME 指 JDK 8）时才会带上 META-INF/versions/11 和 /25 的多版本类，
# 所以默认只在 linux-x64 job 里打开 JAVA_JARS，避免多个 job 产出不同内容的同名 jar。
if [ "${JAVA_JARS:-0}" = "1" ]; then
for dir in "$LWJGL_SRC"/bin/classes/lwjgl/*/; do
  module="$(basename "$dir")"
  case "$module" in
    core) lib=lwjgl ;;
    *)    lib="lwjgl-${module}" ;;
  esac
  shipped "$lib" || continue
  [ -n "$(find "$dir" -name '*.class' -print -quit)" ] || continue

  out="$ROOT/publish/${LIB_NAME}/${lib}/${LIB_VERSION}"
  mkdir -p "$out"
  manifest_for "$lib"
  sha="$(find "$NATIVE_DIR" -name "lib$(native_name_for "$lib").$EXT.sha1" | head -1)"
  if [ -n "$sha" ]; then
    cp "$sha" "$dir/"
  fi
  ( cd "$dir" && jar cfm "$out/${lib}-${LIB_VERSION}.jar" "$ROOT/jar-manifest.txt" . )
  jar i "$out/${lib}-${LIB_VERSION}.jar"   # 与官方 jar 一致，带 META-INF/INDEX.LIST
  [ -z "$sha" ] || rm -f "$dir/$(basename "$sha")"
  echo "published ${lib}/${LIB_VERSION} <- $(find "$dir" -name '*.class' | wc -l) classes"
done
fi
rm -f "$ROOT/jar-manifest.txt"
