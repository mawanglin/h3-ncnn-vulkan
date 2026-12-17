#!/bin/bash
# 构建 H3 Studio（MiniMax-H3 ncnn Vulkan）的飞牛 fnOS 原生 fpk（x86_64，全显卡一包通吃）。
#
# 用法：
#   packaging/fnos/build.sh
#
# 输出：
#   dist/h3-studio_<上游版本>-<小版本>_amd64.fpk
#
# 环境变量（均可选）：
#   H3_UPSTREAM_TAG   上游 release 标签（默认 20261210）
#   H3_BIN            指定本地编译好的 h3-ncnn-vulkan 二进制路径（默认下载上游 manylinux release 并校验 SHA-256）
#   NODE_VERSION      内置 Node 版本（默认 24.12.0）
#   BUILD_NUMBER      本地小版本号（默认 1）
#   DEBIAN_MIRROR     Debian 镜像源（默认 https://deb.debian.org/debian）
#   FNPACK            fnpack 路径（默认在 PATH 或 ~/.local/bin/fnpack 查找）
#   CACHE_DIR         下载缓存目录（默认 packaging/fnos/build/cache）

set -euo pipefail

APPNAME="h3-studio"
DISPLAY_NAME="H3 Studio"
SHARE="H3-Studio"
DEFAULT_PORT="47841"

H3_UPSTREAM_TAG="${H3_UPSTREAM_TAG:-20261210}"
H3_ASSET="h3-ncnn-vulkan-${H3_UPSTREAM_TAG}-linux.zip"
H3_URL="${H3_URL:-https://github.com/nihui/h3-ncnn-vulkan/releases/download/${H3_UPSTREAM_TAG}/${H3_ASSET}}"
H3_SHA256="${H3_SHA256:-0d2da39cc8a236bc9fa3e11daabcbf75b4e1b4c78b9e68226ab0b3aaeaba36c3}"

NODE_VERSION="${NODE_VERSION:-24.12.0}"
NODE_SHA256="${NODE_SHA256:-6159227e0af7d7c3c6bb2fa900452b04a6cb8841a702a79acc613209d70b04d0}"

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "${HERE}/../.." && pwd)"
WORK_DIR="${WORK_DIR:-${HERE}/build/pkg-work}"
CACHE="${CACHE_DIR:-${HERE}/build/cache}"
DIST_DIR="${DIST_DIR:-${REPO}/dist}"
PKG="${WORK_DIR}/pkg"
FNPACK="${FNPACK:-$(command -v fnpack || echo "${HOME}/.local/bin/fnpack")}"

log() { echo "==> $*"; }
die() { echo "ERROR: $*" >&2; exit 1; }

[ -x "${FNPACK}" ] || die "fnpack not found (put it in PATH or set FNPACK=)"
command -v node >/dev/null || die "node is required"
command -v npm >/dev/null || die "npm is required"
command -v python3 >/dev/null || die "python3 is required"
command -v dpkg-deb >/dev/null || die "dpkg-deb is required"
command -v readelf >/dev/null || die "readelf (binutils) is required"

mkdir -p "${CACHE}" "${DIST_DIR}"
rm -rf "${PKG}" "${WORK_DIR}/stage"
mkdir -p "${PKG}" "${WORK_DIR}/stage"

fetch() { # fetch URL DEST SHA256
    local url="$1" dest="$2" sha="$3" staged
    if [ -f "${dest}" ] && { [ -z "${sha}" ] || echo "${sha}  ${dest}" | sha256sum -c --status; }; then
        return 0
    fi
    log "downloading $(basename "${dest}")"
    staged="$(mktemp "${dest}.part.XXXXXX")"
    if ! curl -fL --retry 3 --connect-timeout 20 -o "${staged}" "${url}"; then
        rm -f "${staged}"
        die "download failed: $(basename "${dest}")"
    fi
    if [ -n "${sha}" ]; then
        echo "${sha}  ${staged}" | sha256sum -c --status || { rm -f "${staged}"; die "SHA-256 mismatch: $(basename "${dest}")"; }
    fi
    mv "${staged}" "${dest}"
}

APP="${PKG}/app"
mkdir -p "${APP}"

# ---- 1. Node 运行时 ---------------------------------------------------------------
NODE_TGZ="node-v${NODE_VERSION}-linux-x64.tar.gz"
# 若同工作区 fnos.fpk.strata 已缓存同版本且校验通过的 Node 包，直接复用避免重复下载
STRATA_NODE_CACHE="/workspace/Personal/fnos.fpk.strata/packaging/fnos/build/cache/${NODE_TGZ}"
if [ ! -f "${CACHE}/${NODE_TGZ}" ] && [ -f "${STRATA_NODE_CACHE}" ] && echo "${NODE_SHA256}  ${STRATA_NODE_CACHE}" | sha256sum -c --status; then
    cp -f "${STRATA_NODE_CACHE}" "${CACHE}/${NODE_TGZ}"
fi
fetch "https://nodejs.org/dist/v${NODE_VERSION}/${NODE_TGZ}" "${CACHE}/${NODE_TGZ}" "${NODE_SHA256}"

log "Node ${NODE_VERSION}"
mkdir -p "${APP}/node"
tar -xzf "${CACHE}/${NODE_TGZ}" -C "${APP}/node" --strip-components=1 \
    --exclude='*/include' --exclude='*/share' --exclude='*/lib/node_modules' \
    --exclude='*/CHANGELOG.md' --exclude='*/README.md'
rm -f "${APP}/node/bin/npm" "${APP}/node/bin/npx" "${APP}/node/bin/corepack"

# ---- 2. h3-ncnn-vulkan 引擎二进制 ------------------------------------------------
mkdir -p "${APP}/engine"
if [ -n "${H3_BIN:-}" ]; then
    log "h3-ncnn-vulkan (custom binary: ${H3_BIN})"
    [ -x "${H3_BIN}" ] || die "H3_BIN is not executable: ${H3_BIN}"
    cp -f "${H3_BIN}" "${APP}/engine/h3-ncnn-vulkan"
else
    fetch "${H3_URL}" "${CACHE}/${H3_ASSET}" "${H3_SHA256}"
    log "h3-ncnn-vulkan ${H3_UPSTREAM_TAG} (upstream manylinux_2_28)"
    python3 - "${CACHE}/${H3_ASSET}" "${WORK_DIR}/stage/h3" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as zf:
    zf.extractall(sys.argv[2])
PY
    bin_found="$(find "${WORK_DIR}/stage/h3" -maxdepth 3 -type f -name 'h3-ncnn-vulkan' | head -n 1)"
    [ -n "${bin_found}" ] || die "h3-ncnn-vulkan binary not found inside ${H3_ASSET}"
    cp -f "${bin_found}" "${APP}/engine/h3-ncnn-vulkan"
    chmod 0755 "${APP}/engine/h3-ncnn-vulkan"
    lic_dir="$(find "${WORK_DIR}/stage/h3" -maxdepth 3 -type d -name 'licenses' | head -n 1 || true)"
    [ -n "${lic_dir}" ] && cp -a "${lic_dir}" "${APP}/engine/licenses"
fi
chmod 0755 "${APP}/engine/h3-ncnn-vulkan"

# ---- 3. 全显卡 Vulkan 运行时（Debian 12 bookworm + backports Mesa 25.x） ------------
log "Debian 12 self-contained Vulkan runtime (Khronos Loader + Mesa RADV/ANV + vulkaninfo)"
python3 "${HERE}/tools/fetch-debian-vulkan.py" \
    --cache "${CACHE}/debian" \
    --out "${APP}/vulkan"

MESA_VER="$(python3 -c "import json; print(json.load(open('${APP}/vulkan/manifest.json'))['mesa_vulkan_drivers'])")"

# ---- 4. H3 Studio Web UI（React + Vite 前端 + 零依赖 Node 后端） -------------------
log "Building H3 Studio Web UI"
(
    cd "${HERE}/webui"
    if [ ! -d node_modules ]; then
        npm install --no-audit --no-fund --loglevel=error
    fi
    npm run build --silent
)
mkdir -p "${APP}/webui"
cp -a "${HERE}/webui/server" "${HERE}/webui/dist" "${HERE}/webui/package.json" "${APP}/webui/"
find "${APP}/webui/dist" -name '*.map' -delete

# ---- 5. fnOS 骨架与图标 -----------------------------------------------------------
log "assembling fnOS package skeleton"
cp -a "${HERE}/fnos/." "${PKG}/"
mkdir -p "${PKG}/app/ui/images"
python3 "${HERE}/tools/make_icon.py" \
    "256:${PKG}/ICON.PNG" \
    "256:${PKG}/ICON_256.PNG" \
    "64:${PKG}/app/ui/images/icon_64.png" \
    "256:${PKG}/app/ui/images/icon_256.png" \
    "256:${APP}/webui/dist/icon.png"

chmod +x "${PKG}"/cmd/* "${PKG}/app/bin/launch.sh" "${PKG}/app/bin/h3-cli"

NODE_FULL="$("${APP}/node/bin/node" --version)"
VERSION="${H3_UPSTREAM_TAG}-${BUILD_NUMBER:-1}"
cat > "${PKG}/app/bin/version.env" <<VENV
H3_APP_VERSION=${VERSION}
H3_UPSTREAM_TAG=${H3_UPSTREAM_TAG}
H3_MESA_VERSION=${MESA_VER}
VENV

DESC="原生运行的 MiniMax-H3（h3-ncnn-vulkan）本地音视频创作台（不依赖 Docker）：支持文生音视频（T2VA）、首尾/多关键帧（FL2VA）、多模态参考（Ref2VA）与 LoRA。全显卡一包通吃（内置 Mesa ${MESA_VER} RADV/ANV 与 Khronos Vulkan Loader，自动桥接宿主机 NVIDIA 驱动），支持自动选卡或指定本机显卡。引擎 ${H3_UPSTREAM_TAG}，Node ${NODE_FULL}。"

sed_escape() { printf '%s' "$1" | sed -e 's/[&|\\]/\\&/g'; }
for f in manifest app/ui/config config/privilege config/resource wizard/install wizard/config wizard/uninstall; do
    sed -i \
        -e "s|@APPNAME@|$(sed_escape "${APPNAME}")|g" \
        -e "s|@DISPLAY_NAME@|$(sed_escape "${DISPLAY_NAME}")|g" \
        -e "s|@SHARE@|$(sed_escape "${SHARE}")|g" \
        -e "s|@PORT@|$(sed_escape "${DEFAULT_PORT}")|g" \
        -e "s|@BASE_VERSION@|$(sed_escape "${VERSION}")|g" \
        -e "s|@DESC@|$(sed_escape "${DESC}")|g" \
        "${PKG}/${f}"
done

if grep -rqI "@[A-Z_]\+@" "${PKG}/manifest" "${PKG}/app/ui/config" "${PKG}/config" "${PKG}/wizard"; then
    die "unreplaced placeholder left in package metadata"
fi

# ---- 6. 飞牛安装前置检查：严禁悬空、绝对路径或越界符号链接（避免错误码 10234） --------
bad="$(find "${APP}" -xtype l; find "${APP}" -type l -lname '/*'; \
    find "${APP}" -type l | while read -r l; do case "$(readlink -m "$l")" in "${APP}"/*) ;; *) echo "$l";; esac; done)"
[ -z "${bad}" ] || die "symlinks fnOS cannot install (dangling, absolute or outside app):
${bad}"

# ---- 7. fnpack 打包 + .sc 防火墙规则 + md5sum 校验 ---------------------------------
log "packaging with fnpack"
FNPACK_STAGE="${WORK_DIR}/stage/fnpack"
mkdir -p "${FNPACK_STAGE}/app"
cp -a "${PKG}"/{cmd,config,wizard,manifest,ICON.PNG,ICON_256.PNG} "${FNPACK_STAGE}/"
cp -a "${APP}/ui" "${FNPACK_STAGE}/app/"
(cd "${FNPACK_STAGE}" && "${FNPACK}" build)

FPK="${FNPACK_STAGE}/${APPNAME}.fpk"
[ -s "${FPK}" ] || die "fnpack did not create ${APPNAME}.fpk"
OUT="${DIST_DIR}/${APPNAME}_${VERSION}_amd64.fpk"

FPK_ROOT="${WORK_DIR}/stage/fpk-root"
mkdir -p "${FPK_ROOT}"
tar -xzf "${FPK}" -C "${FPK_ROOT}"

log "packing app.tgz"
entries=("${APP}"/*)
tar -czf "${FPK_ROOT}/app.tgz" -C "${APP}" "${entries[@]##*/}" -C "${PKG}" config
checksum="$(md5sum "${FPK_ROOT}/app.tgz")"
sed -i "s/^checksum *=.*/checksum              = ${checksum%% *}/" "${FPK_ROOT}/manifest"
grep -q "^checksum *= *${checksum%% *}$" "${FPK_ROOT}/manifest" || die "fnpack manifest missing checksum"

cat > "${FPK_ROOT}/${APPNAME}.sc" <<SC
[${APPNAME}]
title="${DISPLAY_NAME}"
desc="${DISPLAY_NAME} web port"
port_forward="no"
dst.ports="${DEFAULT_PORT}/tcp"
SC

(cd "${FPK_ROOT}" && tar -czf "${OUT}" $(ls -A))
rm -rf "${FPK_ROOT}" "${FNPACK_STAGE}" "${WORK_DIR}/stage"
log "done: ${OUT} ($(stat -c %s "${OUT}" | numfmt --to=iec))"
