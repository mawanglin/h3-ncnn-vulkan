# H3 Studio（h3-ncnn-vulkan · fnOS 原生 fpk 分支）

本仓库是 [nihui/h3-ncnn-vulkan](https://github.com/nihui/h3-ncnn-vulkan)（MiniMax-H3 本地视频与立体声音频生成引擎）的 fork，由 **Cob** 维护飞牛 fnOS 原生 `.fpk` 打包工程与 **H3 Studio** 网页创作台。

## 分支与发版规矩

- **`master` 保持纯净**：只用于同步上游 `upstream/master`，不在 `master` 上提交任何自定义改动。
- **自定义开发与发版分支**：`feat/fnos-fpk`。
- **绝不向上游（`upstream`）推送、开 PR 或提 issue**；推送远端只推自有远端（`github_2008`、`gitea_local`、`gitea_bird`、`gitea_jdxb`、`vscode_2008`）。
- **作者署名**：一律写 `Cob`（manifest `maintainer` / `distributor`、文档、git 提交作者均如此，提交信息不加 `Co-Authored-By`）。
- **飞牛版本号格式**：`<上游日期版本>-<小版本>`（如 `20261210-2`），纯数字分段，确保飞牛应用中心正确识别升级。
- **绝不写入 NAS 登录密码**：仓库内任何文件、文档、脚本、提交中严禁出现 NAS 密码。

## 目录结构（fnOS 打包工程）

```text
packaging/fnos/
├── build.sh                     # 一键构建 -> dist/h3-studio_<版本>_amd64.fpk
├── README.md                    # 面向用户与构建者的完整说明
├── tools/
│   ├── fetch-debian-vulkan.py   # 拉取 Debian 12 (bookworm + backports) Mesa 25.x + libvulkan1 + vulkaninfo，裁剪 .so 并校验 GLIBC <= 2.36
│   └── make_icon.py             # 纯 Python 生成 256/64 高清矢量抗锯齿图标
├── tests/
│   └── smoke_test.sh            # 端到端冒烟测试（解包校验、向导重放保护、认证、多显卡切换、同端口 HTTP+HTTPS）
├── fnos/                        # 飞牛 FPK 骨架（manifest、config/privilege、config/resource、wizard/*、cmd/*、app/bin/*）
└── webui/                       # H3 Studio 前端（React 19 + TypeScript + Tailwind v4）+ 零第三方依赖 Node ESM 后端
    ├── server/                  # index.mjs / auth.mjs / tls-cert.mjs / config.mjs / vulkan.mjs / jobs.mjs / models.mjs / multipart.mjs
    └── src/                     # StudioView / QueueView / GalleryView / ModelsView / SettingsView / LoginScreen
```

## 全显卡一包通吃架构（NVIDIA + AMD + Intel）

- **推理引擎**：`h3-ncnn-vulkan`（上游 `manylinux_2_28` 单二进制，glibc ≥ 2.28，已静态链接 `ncnn`、`glslang`、全部音视频/图像编解码库、`libstdc++`、`libgomp`，不依赖 Python / CUDA / ROCm / FFmpeg）。
- **内置 AMD / Intel Vulkan 运行时**：`tools/fetch-debian-vulkan.py` 从官方 Debian 12 `bookworm` + `bookworm-backports` 拉取 **Mesa 25.0.7**（`libvulkan_radeon.so`、`libvulkan_intel.so`、`libvulkan_intel_hasvk.so`）、Khronos `libvulkan1` 与 `vulkaninfo` 及其全部非核心传递库（排除 `libc.so.6` 等宿主核心库和 `lvp` 软件渲染），强制所有符号需求 `GLIBC <= 2.36`。
- **宿主机 NVIDIA 驱动桥接**：`fnos/app/bin/launch.sh` 启动时探测 `/dev/nvidiactl` 与宿主机 `libGLX_nvidia.so*` / `libEGL_nvidia.so*` / `libnvidia-*.so*`，软链接进 `${PKGVAR}/hostlibs` 并生成 `01_nvidia_icd.json`（NVIDIA 用户态库必须与宿主机内核模块同版本，不能打进包里）。
- **避免 `simplevk` 截断多 ICD**：`ncnn` 内置的 `simplevk.cpp` 在 `VK_DRIVER_FILES` 为单文件时会直接打开单个 ICD、跳过 `libvulkan.so.1`。通过始终生成冒号分隔的多 ICD 列表（至少含 RADV + ANV，有 NVIDIA 时自动追加）并设置 `NCNN_VULKAN_DRIVER=<app>/vulkan/lib/libvulkan.so.1`，确保 `h3-ncnn-vulkan` 与 `vulkaninfo` 加载同一个 Khronos Vulkan Loader，同时暴露所有厂商显卡且设备索引 `0, 1, 2...` 完全一致。
- **隔离 Node 环境**：不把 `vulkan/lib` 加入 Node 自身 `LD_LIBRARY_PATH`，只在派生 `h3-ncnn-vulkan` / `vulkaninfo` 子进程时注入。
- **显卡调度**：支持全局「自动选择（优先独显）」或「指定某款显卡」（按设备 UUID + 型号 + 索引匹配，防止重启后顺序变化选错卡），创作台也支持单次任务临时切卡及 `--estimate-memory` 显存预估。

## 飞牛 fnOS 打包与运行注意事项（已踩坑与实测）

1. **飞牛网关 + FN Connect 原生支持**：`fnos/app/ui/config` 配置 `gatewayPrefix: "/app/h3-studio"`、`gatewaySocket: "gateway.sock"`、`url: "/app/h3-studio/"`；Node 服务同时监听 `${TRIM_APPDEST}/gateway.sock`（`0666`）与直连端口，网关入口校验 `X-Trim-Isadmin` / `X-Trim-Userid` 免二次登录；前端采用 `base: './'` + `apiUrl()` 相对路径解析，一套静态资源同时兼容直连 `/` 与网关 `/app/h3-studio/`。
2. **移动端适配**：`< lg` 自动切换为固定底部 5-Tab 导航栏（适配 `safe-area-inset-bottom`）、顶部常显显卡胶囊与退出按钮、关键帧删除按钮触屏常显、窄屏单列排布、`< 640px` 表单 16px 字号防 iOS Safari 自动放大。
3. **创作台默认值与加速 LoRA 内置下载**（`20261210-4` 起）：默认时长 `124 帧`（5.17 s），滑块上限放开至单段最大 `345 帧`（14.38 s）并配 `2.3s / 5.2s / 8.0s / 10.1s / 14.4s` 一键预设；调度点数 `-l` 默认留空（自动），挂加速 LoRA 时自动套用 2/4/6/8 步预设；模型中心内置 Larry H3 Turbo / Pika Flex Turbo / pi-H3 / 360 Orbit 一键镜像下载（保留官方文件名/目录结构，且上传 LoRA 亦保留原文件名）。
3. **同端口 HTTP + HTTPS 复用**：在 Node 24 下必须用 `net.createServer({ pauseOnConnect: true })` 配合 `socket.once('readable', () => socket.read(1))` 窥探首字节（`0x16` 为 TLS ClientHello）。若省略 `pauseOnConnect` 或使用 `socket.once('data')`，流进入 flowing 模式会导致 `TLSSocket` 丢掉 ClientHello 而握手超时（已在 `20261210-2` 修复并写入 `smoke_test.sh`）。
4. **大文件上传超时**：HTTP/HTTPS Server 必须设置 `requestTimeout = 0`、`timeout = 0`，避免上传大体积 LoRA/视频素材或长 SSE 连接被默认超时断开。
5. **自签名证书 SAN**：生成 ECDSA P-256 自签名证书时过滤掉 `fe80::` IPv6 链路本地地址，只保留有效局域网/回环 IP 与主机名。
6. **授权目录与 Trim-ACL**：
   - 模型目录设为“授权目录”时，在飞牛「应用设置 → 授权目录」授权 `H3-Studio` 的上一级目录（例如 `/vol1/1000/Model`）或 `H3-Studio` 本身均可，应用自动落盘到 `<授权目录>/H3-Studio/h3`。
   - 若通过 SSH 以 `root` 手动拷贝模型进授权目录，不会继承 Trim-ACL，需要补权限：`uid=$(id -u h3-studio); find /vol1/1000/Model/H3-Studio -mindepth 1 -exec /usr/trim/bin/trimacl -m "a:u:${uid}:rwxpdDaAeEc:sfd" {} \;`。
7. **更新安装向导重放保护**：`cmd/common` 的 `apply_install_settings` 在 `settings.env` 与 `.auth.json` 已存在时不覆盖现有配置与密码；`wizard/config` 所有选项默认“保持不变”。
8. **无非法符号链接**：飞牛安装器会遍历目录读 ACL，悬空、绝对路径或越界符号链接会触发错误码 `10234`；`build.sh` 打包前会自动拦截。
9. **本地构建产物保留**：`dist/` 目录默认只保留最新 2 个版本的 `.fpk`。

## 常用构建与验证命令

```bash
# 构建飞牛原生 FPK（输出到 dist/h3-studio_<版本>_amd64.fpk）
BUILD_NUMBER=2 packaging/fnos/build.sh

# 端到端冒烟测试（校验和、install_callback 重放保护、登录认证、多显卡切换、同端口 HTTP+HTTPS）
bash packaging/fnos/tests/smoke_test.sh dist/h3-studio_20261210-2_amd64.fpk

# 前端类型检查与单独构建
cd packaging/fnos/webui && npx tsc --noEmit && npm run build
```

## 实机验证记录（2026-12-17，飞牛 fnOS Debian 12）

- 机器同时装有 NVIDIA RTX 3060（驱动 `580.142`）、AMD MI50（Vega20 32 GiB）、Intel UHD 770。
- `h3-studio` 启动后一次性完整识别全部 3 张显卡：`#0 NVIDIA GeForce RTX 3060`、`#1 AMD Radeon Graphics (RADV VEGA20)`、`#2 Intel(R) UHD Graphics 770 (ADL-S GT1)`。
- 授权 `/vol1/1000/Model` 自动生效为 `/vol1/1000/Model/H3-Studio/h3`。
- 开启 HTTPS 后同端口 `http://` 308 跳转与 `https://` 页面/API 均正常。
