#!/bin/bash
# H3 Studio 启动脚本（以应用用户运行，非沙箱，无 Docker）：
# - 全显卡一包通吃：内置 Debian 12 Mesa 25.x（AMD RADV / Intel ANV）+ Khronos Vulkan Loader，
#   并在检测到宿主机 NVIDIA 驱动时自动桥接宿主机 NVIDIA Vulkan 用户态库（不污染 Node 进程）。
# - 用法：
#     launch.sh                 前台运行 H3 Studio Web 服务
#     launch.sh exec CMD [...]  以完全一致的 Vulkan 环境执行命令（供 h3-cli 终端工具使用）

set -eu

APPDEST="${TRIM_APPDEST:?}"
PKGVAR="${TRIM_PKGVAR:?}"
NODE="${APPDEST}/node/bin/node"

# shellcheck source=/dev/null
[ -f "${APPDEST}/bin/version.env" ] && . "${APPDEST}/bin/version.env"
# shellcheck source=/dev/null
[ -f "${PKGVAR}/settings.env" ] && . "${PKGVAR}/settings.env"

PORT="${H3_FPK_PORT:-47841}"

log() { echo "$(date '+%F %T') [launch] $*" >&2; }

# ---- 数据目录与共享文件夹 --------------------------------------------------------
HOME_DIR="${PKGVAR}/home"
DATA_DIR="${PKGVAR}/data"
mkdir -p "${HOME_DIR}" "${DATA_DIR}"

SHARE="${TRIM_DATA_SHARE_PATHS:-}"
SHARE="${SHARE%%:*}"
[ -n "${SHARE}" ] && [ -d "${SHARE}" ] || SHARE="${PKGVAR}/share"
mkdir -p "${SHARE}/models" "${SHARE}/outputs" "${SHARE}/uploads" "${SHARE}/loras" "${SHARE}/tmp-weights"

# ---- 模型目录：本应用共享文件夹或用户授权目录 ----------------------------------------
MODELS_DIR="${SHARE}/models"
if [ "${H3_FPK_MODELS:-own}" = "shared" ]; then
    picked=""
    IFS=':' read -r -a _authorized <<< "${TRIM_DATA_ACCESSIBLE_PATHS:-}"
    for p in "${_authorized[@]}"; do
        p="${p%/}"
        [ -n "${p}" ] || continue
        case "${p}" in
            */H3-Studio|*/h3-studio) cand="${p}" ;;
            */h3) cand="$(dirname "${p}")" ;;
            *) cand="${p}/H3-Studio" ;;
        esac
        mkdir -p "${cand}" 2>/dev/null || true
        if [ -d "${cand}" ] && [ -w "${cand}" ] && [ -x "${cand}" ]; then
            picked="${cand}"
            break
        fi
    done
    if [ -n "${picked}" ]; then
        MODELS_DIR="${picked}"
        log "models: using authorized directory ${MODELS_DIR}"
    else
        log "models: authorized directory requested, none writable; falling back to ${MODELS_DIR}"
    fi
fi

# ---- 全显卡 Vulkan 环境装配（NVIDIA 宿主机桥接 + 内置 AMD RADV / Intel ANV） --------
HOSTLIBS="${PKGVAR}/hostlibs"
VK_RUNTIME_DIR="${PKGVAR}/vulkan"
VK_ICD_DIR="${VK_RUNTIME_DIR}/icd.d"
VK_EMPTY_XDG="${VK_RUNTIME_DIR}/empty-xdg"

rm -rf "${HOSTLIBS}" "${VK_ICD_DIR}"
mkdir -p "${HOSTLIBS}" "${VK_ICD_DIR}" "${VK_EMPTY_XDG}"

# 1. 探测并软链接宿主机 NVIDIA Vulkan 用户态驱动库（如宿主机装有 NVIDIA 驱动）
nv_count=0
for dir in /usr/lib/x86_64-linux-gnu /usr/lib64 /usr/lib /lib/x86_64-linux-gnu /usr/local/nvidia/lib64 /usr/local/nvidia/lib; do
    [ -d "${dir}" ] || continue
    for pat in \
        'libGLX_nvidia.so*' 'libEGL_nvidia.so*' \
        'libnvidia-glcore.so*' 'libnvidia-tls.so*' 'libnvidia-glsi.so*' \
        'libnvidia-rtcore.so*' 'libnvidia-gpucomp.so*' 'libnvidia-allocator.so*' \
        'libnvidia-glvkspirv.so*' 'libnvidia-cbl.so*' \
        'libnvidia-ptxjitcompiler.so*' 'libnvidia-nvvm.so*' \
        'libnvidia-ml.so*' 'libnvidia-cfg.so*' 'libcuda.so.1'; do
        for f in "${dir}"/${pat}; do
            [ -e "${f}" ] || continue
            [ -e "${HOSTLIBS}/$(basename "${f}")" ] && continue
            ln -s "${f}" "${HOSTLIBS}/$(basename "${f}")" && nv_count=$((nv_count + 1))
        done
    done
done

nv_lib=""
if [ -e /dev/nvidiactl ]; then
    if [ -e "${HOSTLIBS}/libGLX_nvidia.so.0" ]; then
        nv_lib="${HOSTLIBS}/libGLX_nvidia.so.0"
    elif [ -e "${HOSTLIBS}/libEGL_nvidia.so.0" ]; then
        nv_lib="${HOSTLIBS}/libEGL_nvidia.so.0"
    fi
fi

if [ -n "${nv_lib}" ]; then
    cat > "${VK_ICD_DIR}/01_nvidia_icd.json" <<EOF
{
  "file_format_version": "1.0.0",
  "ICD": {
    "library_path": "${nv_lib}",
    "api_version": "1.4.303"
  }
}
EOF
    log "NVIDIA Vulkan ICD bridged from host (${nv_count} libs linked -> $(readlink -f "${nv_lib}"))"
else
    log "NVIDIA Vulkan ICD not active (no /dev/nvidiactl or host libGLX_nvidia.so.0)"
fi

# 2. 装配内置的 AMD RADV / Intel ANV / Intel Hasvk ICD
BUNDLED_VK_LIB="${APPDEST}/vulkan/lib"
for tpl in "${APPDEST}/vulkan/icd.d"/*.json; do
    [ -f "${tpl}" ] || continue
    sed "s|@VULKAN_LIB_DIR@|${BUNDLED_VK_LIB}|g" "${tpl}" > "${VK_ICD_DIR}/$(basename "${tpl}")"
done

ICD_FILES=""
for icd in "${VK_ICD_DIR}"/*.json; do
    [ -f "${icd}" ] || continue
    ICD_FILES="${ICD_FILES:+${ICD_FILES}:}${icd}"
done
log "Vulkan ICD chain: ${ICD_FILES}"

# ---- 公共环境变量（注意不把 vulkan/lib 混进 Node 自身 LD_LIBRARY_PATH） -------------
export HOME="${HOME_DIR}"
export TMPDIR="${HOME_DIR}/tmp"
mkdir -p "${TMPDIR}"
export LANG=C.UTF-8
export NODE_ENV=production
export PATH="${APPDEST}/node/bin:${APPDEST}/engine:${APPDEST}/vulkan/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
unset LD_LIBRARY_PATH

export H3_APPDEST="${APPDEST}"
export H3_DATA_DIR="${DATA_DIR}"
export H3_SHARE_DIR="${SHARE}"
export H3_MODELS_DIR="${MODELS_DIR}"
export H3_OUTPUTS_DIR="${SHARE}/outputs"
export H3_UPLOADS_DIR="${SHARE}/uploads"
export H3_LORAS_DIR="${SHARE}/loras"
export H3_WEIGHT_TMPDIR="${SHARE}/tmp-weights"
export H3_BINARY="${APPDEST}/engine/h3-ncnn-vulkan"
export H3_VULKANINFO="${APPDEST}/vulkan/bin/vulkaninfo"
export H3_VULKAN_LIB_DIR="${BUNDLED_VK_LIB}"
export H3_HOSTLIBS_DIR="${HOSTLIBS}"
export H3_VK_DRIVER_FILES="${ICD_FILES}"
export H3_VK_EMPTY_XDG="${VK_EMPTY_XDG}"
export H3_AUTH_FILE="${HOME_DIR}/.auth.json"
export H3_LOG_FILE="${PKGVAR}/h3-studio.log"
export H3_FPK_PORT="${PORT}"
export H3_FPK_HTTPS="${H3_FPK_HTTPS:-off}"
export H3_FPK_MODELS="${H3_FPK_MODELS:-own}"
export H3_FPK_SOURCE="${H3_FPK_SOURCE:-}"
export H3_FPK_HF_ENDPOINT="${H3_FPK_HF_ENDPOINT-https://hf-mirror.com}"
export H3_FPK_GATEWAY_ACCESS="${H3_FPK_GATEWAY_ACCESS:-admin}"
export H3_GATEWAY_SOCKET="${H3_GATEWAY_SOCKET:-${APPDEST}/gateway.sock}"
export H3_GATEWAY_PREFIX="${H3_GATEWAY_PREFIX:-/app/h3-studio}"
export H3_APP_VERSION="${H3_APP_VERSION:-20261210-1}"

# exec 模式：供 h3-cli 在完全一致的 Vulkan 环境中运行 h3-ncnn-vulkan / vulkaninfo
if [ "${1:-}" = "exec" ]; then
    shift
    export LD_LIBRARY_PATH="${HOSTLIBS}:${BUNDLED_VK_LIB}"
    export NCNN_VULKAN_DRIVER="${BUNDLED_VK_LIB}/libvulkan.so.1"
    export VK_DRIVER_FILES="${ICD_FILES}"
    export VK_ICD_FILENAMES="${ICD_FILES}"
    export XDG_DATA_DIRS="${VK_EMPTY_XDG}"
    export XDG_CONFIG_DIRS="${VK_EMPTY_XDG}"
    export VK_LOADER_LAYERS_DISABLE=all
    exec "$@"
fi

# ---- 启动 H3 Studio 服务并带优雅退出与异常自动重启 -----------------------------------
SERVER_PID=""
STOPPING=0

cleanup() {
    STOPPING=1
    if [ -n "${SERVER_PID}" ] && kill -0 "${SERVER_PID}" 2>/dev/null; then
        kill -TERM "${SERVER_PID}" 2>/dev/null || true
        wait "${SERVER_PID}" 2>/dev/null || true
    fi
}
trap cleanup TERM INT EXIT

while [ "${STOPPING}" -eq 0 ]; do
    "${NODE}" "${APPDEST}/webui/server/index.mjs" &
    SERVER_PID=$!
    rc=0
    wait "${SERVER_PID}" || rc=$?
    SERVER_PID=""
    [ "${STOPPING}" -eq 0 ] || break
    log "H3 Studio server exited with code ${rc}; restarting in 3s..."
    sleep 3
done
