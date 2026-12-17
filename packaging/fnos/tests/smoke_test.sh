#!/bin/bash
# H3 Studio FPK 端到端冒烟测试：模拟飞牛安装目录结构、校验校验和/符号链接/向导回调/认证/全显卡 Vulkan 发现与自动/指定显卡切换。
set -euo pipefail

FPK="${1:-dist/h3-studio_20261210-1_amd64.fpk}"
[ -s "${FPK}" ] || { echo "FPK not found: ${FPK}" >&2; exit 1; }

TMP="$(mktemp -d /tmp/h3-fpk-smoke.XXXXXX)"
cleanup() {
    if [ -n "${SERVER_PID:-}" ] && kill -0 "${SERVER_PID}" 2>/dev/null; then
        kill -TERM "${SERVER_PID}" 2>/dev/null || true
        wait "${SERVER_PID}" 2>/dev/null || true
    fi
    rm -rf "${TMP}"
}
trap cleanup EXIT

echo "==> 1. Unpacking ${FPK}"
mkdir -p "${TMP}/fpk" "${TMP}/target" "${TMP}/var" "${TMP}/share"
tar -xzf "${FPK}" -C "${TMP}/fpk"

echo "==> 2. Checking manifest, checksum, and firewall .sc"
cat "${TMP}/fpk/manifest"
[ -f "${TMP}/fpk/h3-studio.sc" ] || { echo "missing h3-studio.sc" >&2; exit 1; }
expected_md5="$(sed -n 's/^checksum *= *//p' "${TMP}/fpk/manifest")"
actual_md5="$(md5sum "${TMP}/fpk/app.tgz" | awk '{print $1}')"
[ "${expected_md5}" = "${actual_md5}" ] || { echo "checksum mismatch: ${expected_md5} != ${actual_md5}" >&2; exit 1; }
echo "    checksum OK: ${actual_md5}"

tar -xzf "${TMP}/fpk/app.tgz" -C "${TMP}/target"

echo "==> 3. Running install_callback (first install + upgrade replay protection)"
export TRIM_APPDEST="${TMP}/target"
export TRIM_PKGVAR="${TMP}/var"
export TRIM_DATA_SHARE_PATHS="${TMP}/share"
export TRIM_TEMP_LOGFILE="${TMP}/temp.log"

TEST_PORT=47941
wizard_port="${TEST_PORT}" wizard_username="admin" wizard_password="testpass123" \
wizard_source="hf-mirror" wizard_models="own" wizard_https="off" \
    bash "${TMP}/fpk/cmd/install_callback"

# 模拟飞牛更新重放首次向导答案（换不同端口和密码，不应覆盖已有设置）
wizard_port="47999" wizard_username="other" wizard_password="otherpass999" \
wizard_source="huggingface" wizard_models="shared" wizard_https="on" \
    bash "${TMP}/fpk/cmd/install_callback"

grep -q "H3_FPK_PORT=${TEST_PORT}" "${TMP}/var/settings.env" || { echo "install_callback overwrote existing settings!" >&2; exit 1; }
echo "    install_callback & upgrade preservation OK"

echo "==> 4. Starting H3 Studio via launch.sh"
H3_BIND_HOST=127.0.0.1 bash "${TMP}/target/bin/launch.sh" > "${TMP}/launch.log" 2>&1 &
SERVER_PID=$!

for i in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:${TEST_PORT}/api/health" >/dev/null 2>&1; then
        break
    fi
    sleep 0.5
done

echo "==> 5. Testing auth, SPA, Vulkan multi-GPU discovery, and auto/pinned GPU switching"
# 未登录访问受保护接口应返回 401
code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${TEST_PORT}/api/hardware")"
[ "${code}" = "401" ] || { echo "expected 401 before login, got ${code}" >&2; exit 1; }

# 首页 HTML 应正常返回 200
curl -fsS "http://127.0.0.1:${TEST_PORT}/" | grep -q "H3 Studio" || { echo "SPA HTML missing H3 Studio title" >&2; exit 1; }

# 登录获取 Cookie
COOKIE="${TMP}/cookies.txt"
curl -fsS -c "${COOKIE}" -H "Content-Type: application/json" \
    -d '{"username":"admin","password":"testpass123"}' \
    "http://127.0.0.1:${TEST_PORT}/api/auth/login" | grep -q '"ok":true'

# 获取硬件与全显卡列表
HW_JSON="$(curl -fsS -b "${COOKIE}" "http://127.0.0.1:${TEST_PORT}/api/hardware?refresh=1")"
python3 - "${HW_JSON}" <<'PY'
import json, sys
data = json.loads(sys.argv[1])
gpus = data["vulkan"]["gpus"]
print(f"    detected {len(gpus)} Vulkan GPU(s):")
for g in gpus:
    vram = g["vramTotalBytes"] / (1024**3)
    print(f"      - GPU #{g['index']} [{g['vendorLabel']}] {g['name']} ({g['typeLabel']}, VRAM={vram:.1f} GiB, driver={g['driverInfo']})")
print("    initial activeSelection:", data["activeSelection"]["mode"], "->", data["activeSelection"]["reason"])
assert data["activeSelection"]["mode"] == "auto"
PY

# 测试切换为指定显卡再切回自动
CFG_JSON="$(curl -fsS -b "${COOKIE}" "http://127.0.0.1:${TEST_PORT}/api/config")"
python3 - "${HW_JSON}" "${CFG_JSON}" "${TEST_PORT}" "${COOKIE}" <<'PY'
import json, subprocess, sys
hw = json.loads(sys.argv[1])
cfg = json.loads(sys.argv[2])["config"]
port = sys.argv[3]
cookie = sys.argv[4]
gpus = hw["vulkan"]["gpus"]
if len(gpus) >= 1:
    target = gpus[-1]  # 选最后一张卡验证切换生效
    cfg["gpu"] = {
        "mode": "pinned",
        "pinnedIndex": target["index"],
        "pinnedName": target["name"],
        "pinnedUuid": target["deviceUUID"],
    }
    res = json.loads(subprocess.check_output([
        "curl", "-fsS", "-b", cookie, "-X", "PUT",
        "-H", "Content-Type: application/json",
        "-d", json.dumps(cfg),
        f"http://127.0.0.1:{port}/api/config"
    ], text=True))
    assert res["activeSelection"]["mode"] == "pinned", res
    assert res["activeSelection"]["gpuIndex"] == target["index"], res
    print(f"    pinned GPU switch OK -> GPU #{target['index']} {target['name']}")

    cfg["gpu"]["mode"] = "auto"
    res2 = json.loads(subprocess.check_output([
        "curl", "-fsS", "-b", cookie, "-X", "PUT",
        "-H", "Content-Type: application/json",
        "-d", json.dumps(cfg),
        f"http://127.0.0.1:{port}/api/config"
    ], text=True))
    assert res2["activeSelection"]["mode"] == "auto", res2
    print(f"    switched back to auto OK -> {res2['activeSelection']['reason']}")
PY

# 检查模型接口
curl -fsS -b "${COOKIE}" "http://127.0.0.1:${TEST_PORT}/api/models" | grep -q '"bundles"'
echo "    models API OK"

echo "==> 6. Testing fnOS Gateway Unix socket (/app/h3-studio/)"
GW_SOCK="${TMP}/target/gateway.sock"
[ -S "${GW_SOCK}" ] || { echo "missing gateway socket: ${GW_SOCK}" >&2; exit 1; }
# 无飞牛头应拒绝 403
gw_noauth="$(curl -s --unix-socket "${GW_SOCK}" -o /dev/null -w '%{http_code}' "http://localhost/app/h3-studio/")"
[ "${gw_noauth}" = "403" ] || { echo "expected 403 without X-Trim headers, got ${gw_noauth}" >&2; exit 1; }
# 非管理员应拒绝 403（默认 admin）
gw_nonadmin="$(curl -s --unix-socket "${GW_SOCK}" -H "X-Trim-Userid: 1001" -H "X-Trim-Isadmin: false" -o /dev/null -w '%{http_code}' "http://localhost/app/h3-studio/")"
[ "${gw_nonadmin}" = "403" ] || { echo "expected 403 for non-admin, got ${gw_nonadmin}" >&2; exit 1; }
# 裸前缀应 302 补末尾斜杠
gw_redir="$(curl -s --unix-socket "${GW_SOCK}" -H "X-Trim-Userid: 1000" -H "X-Trim-Isadmin: true" -o /dev/null -w '%{http_code}' "http://localhost/app/h3-studio")"
[ "${gw_redir}" = "302" ] || { echo "expected 302 for /app/h3-studio, got ${gw_redir}" >&2; exit 1; }
# 管理员免密直通 SPA 和 API，且资源均为相对路径
curl -fsS --unix-socket "${GW_SOCK}" -H "X-Trim-Userid: 1000" -H "X-Trim-Isadmin: true" "http://localhost/app/h3-studio/" | grep -q './assets/'
curl -fsS --unix-socket "${GW_SOCK}" -H "X-Trim-Userid: 1000" -H "X-Trim-Isadmin: true" "http://localhost/app/h3-studio/api/auth/status" | grep -q '"viaGateway":true'
curl -fsS --unix-socket "${GW_SOCK}" -H "X-Trim-Userid: 1000" -H "X-Trim-Isadmin: true" "http://localhost/app/h3-studio/api/hardware" | grep -q '"vulkanOk":true'
echo "    fnOS Gateway socket + X-Trim auth + /app/h3-studio/ prefix OK"

echo "==> 7. Testing same-port HTTP+HTTPS multiplexing"
kill -TERM "${SERVER_PID}" 2>/dev/null || true
wait "${SERVER_PID}" 2>/dev/null || true
SERVER_PID=""

sed -i 's/^H3_FPK_HTTPS=.*/H3_FPK_HTTPS=on/' "${TMP}/var/settings.env"
H3_BIND_HOST=127.0.0.1 bash "${TMP}/target/bin/launch.sh" > "${TMP}/launch-https.log" 2>&1 &
SERVER_PID=$!
for i in $(seq 1 30); do
    if curl -fsSk "https://127.0.0.1:${TEST_PORT}/api/health" >/dev/null 2>&1; then
        break
    fi
    sleep 0.5
done
curl -fsSk "https://127.0.0.1:${TEST_PORT}/api/health" | grep -q '"ok":true'
curl -fsSk "https://127.0.0.1:${TEST_PORT}/" | grep -q "H3 Studio"
redir_code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${TEST_PORT}/")"
[ "${redir_code}" = "308" ] || { echo "expected 308 HTTP->HTTPS redirect, got ${redir_code}" >&2; exit 1; }
echo "    same-port HTTP(308) + HTTPS(200) OK"

echo "==> ALL SMOKE TESTS PASSED"
