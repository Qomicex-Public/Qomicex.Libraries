#!/usr/bin/env bash
# Shaderc 2026.1 (Apache-2.0). Revisions follow the upstream DEPS file.
set -euo pipefail
ndk="${ANDROID_NDK_HOME:?}"
abi="${1:?Android ABI required}"
output="${2:?output path required}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

fetch() {
  local url="$1" sha="$2" dest="$3"
  curl --retry 3 -fsSL "https://codeload.github.com/$url" -o "$work/source.tgz"
  echo "$sha  $work/source.tgz" | sha256sum -c -
  mkdir -p "$dest"
  tar xzf "$work/source.tgz" --strip-components=1 -C "$dest"
}
src="$work/shaderc"
fetch google/shaderc/tar.gz/refs/tags/v2026.1 \
  245002feccbe7f8361b223545a5654cea69780745886872d7efff50a38d96c66 "$src"
fetch KhronosGroup/glslang/tar.gz/f0bd0257c308b9a26562c1a30c4748a0219cc951 \
  bd58dca4dac67dcf7640292d7d63e0416274d40ee2200f7301878cec11ac6647 "$src/third_party/glslang"
fetch KhronosGroup/SPIRV-Headers/tar.gz/04f10f650d514df88b76d25e83db360142c7b174 \
  1b220e3eec1714f0451b0e3652979bd280edf10893f617837b88e6359a804ded "$src/third_party/spirv-headers"
fetch KhronosGroup/SPIRV-Tools/tar.gz/fbe4f3ad913c44fe8700545f8ffe35d1382b7093 \
  cabb35f4eef0da3ef72ad9edd596af4191d7507a8f35c05df526d2d5ff889f59 "$src/third_party/spirv-tools"

# LWJGL also resolves SPIRV-Tools and glslang C symbols from the Shaderc handle.
binding="$(dirname "$0")/../src/lwjgl3/modules/lwjgl/shaderc/src/generated/java/org/lwjgl/util/shaderc"
sed -nE 's/.*apiGetFunctionAddress\(SHADERC, "([[:alnum:]_]+)"\).*/\1/p' "$binding"/*.java | sort -u > "$work/required"
for symbol in shaderc_compile_options_set_max_id_bound spvSoftwareVersionString glslang_initialize_process; do
  grep -Fxq "$symbol" "$work/required"
done
sed 's/^/--undefined=/' "$work/required" > "$src/libshaderc/lwjgl.rsp"
cat >> "$src/libshaderc/CMakeLists.txt" <<'EOF'

target_link_libraries(shaderc_shared PRIVATE glslang-default-resource-limits)
target_link_options(shaderc_shared PRIVATE "-Wl,@${CMAKE_CURRENT_SOURCE_DIR}/lwjgl.rsp")
EOF

cmake -S "$src" -B "$work/build" -G Ninja \
  -DCMAKE_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI="$abi" -DANDROID_PLATFORM=android-24 -DANDROID_STL=c++_static \
  -DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON -DCMAKE_BUILD_TYPE=Release \
  -DSHADERC_SKIP_TESTS=ON -DSHADERC_SKIP_EXAMPLES=ON -DSHADERC_SKIP_COPYRIGHT_CHECK=ON \
  -DSHADERC_ENABLE_WERROR_COMPILE=OFF -DSPIRV_WERROR=OFF -DCMAKE_SKIP_INSTALL_RULES=ON \
  -DGLSLANG_ENABLE_INSTALL=OFF -DSKIP_GLSLANG_INSTALL=ON '-DCMAKE_CXX_FLAGS_RELEASE=-O2 -DNDEBUG'
cmake --build "$work/build" --target shaderc_shared -j"$(nproc)"
so="$work/build/libshaderc/libshaderc_shared.so"
"$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-nm" -D --defined-only -j "$so" > "$work/exports"
if grep -Fxv -f "$work/exports" "$work/required"; then
  echo "::error::Missing Shaderc exports for $abi" >&2
  exit 1
fi
install -Dm755 "$so" "$output"

licenses="$(dirname "$output")/META-INF/licenses"
install -Dm644 "$src/LICENSE" "$licenses/shaderc.txt"
install -Dm644 "$src/third_party/glslang/LICENSE.txt" "$licenses/glslang.txt"
install -Dm644 "$src/third_party/spirv-tools/LICENSE" "$licenses/SPIRV-Tools.txt"
install -Dm644 "$src/third_party/spirv-headers/LICENSE" "$licenses/SPIRV-Headers.txt"
