# H3 Studio for fnOS（MiniMax-H3 Vulkan 原生 fpk，无需 Docker）

在飞牛 fnOS 上原生运行的 [h3-ncnn-vulkan](https://github.com/nihui/h3-ncnn-vulkan)（MiniMax-H3 本地视频与立体声音频生成引擎）+ 高质量定制网页创作台 **H3 Studio**。作者：Cob。

## 核心特性

- **全显卡一包通吃**：
  - 内置 Debian 12 `bookworm-backports` 的 **Mesa 25.0.7 Vulkan 驱动（AMD RADV / Intel ANV）**、Khronos `libvulkan.so.1` 与 `vulkaninfo`，无需在飞牛宿主机额外 `apt install`；
  - 自动探测并桥接飞牛应用中心安装的 **NVIDIA 驱动**（`libGLX_nvidia.so.0` / `libEGL_nvidia.so.0`），不会把宿主机驱动库写死进包里；
  - 同一机器插有多张不同厂商显卡（如 NVIDIA RTX + AMD MI50/RDNA + Intel 核显）时全部可识别。
- **灵活的显卡调度**：
  - 支持在网页「显卡与设置」里一键切换 **自动选择** 或 **指定机器上的某款显卡**（按设备 UUID + 型号持久匹配，防止重启后顺序变化选错卡）；
  - 创作台支持单次任务临时覆写显卡，并可在生成前调用 `--estimate-memory` 预估该显卡的显存、内存与磁盘分页需求。
- **完整 H3 创作工作流**：
  - 文生音视频（`T2VA`）、首尾帧及多段关键帧拼接（`FL2VA`）、多模态参考（`Ref2VA`，最多 9 图 / 3 视频 / 3 音频）；
  - LoRA 适配器管理与权重组合（`pi-H3`、`Pika Flex Turbo`、`360 Orbit` 等）；
  - 内置断点续传模型下载器（支持 `hf-mirror.com`、ModelScope 魔搭、Hugging Face 官方站与自定义镜像）；
  - 串行任务队列、实时 DiT 步数/耗时/ETA 进度条与流式日志、在线视频画廊与同款参数一键复现；
  - 本地 `scrypt` 密码登录认证 + 可选同端口 HTTPS（自动生成 ECDSA P-256 证书，亦支持自定义证书）。

## 包里有什么、没有什么

| 组件 | 是否在包内 | 说明 |
|---|---|---|
| `h3-ncnn-vulkan` 引擎（含静态链接的 ncnn、glslang、libvpx、opus、libwebm、图像编解码器） | 在 | 上游 `manylinux_2_28` 构建（glibc ≥ 2.28），纯单二进制，无 Python/CUDA/ROCm/FFmpeg 依赖 |
| Khronos Vulkan Loader (`libvulkan1`) + Mesa 25.x (`RADV` / `ANV`) + `vulkaninfo` | 在 | 来自官方 Debian 12（bookworm + backports），已校验所有 ELF 符号需求 `GLIBC <= 2.36` |
| Node 24.12.0 + H3 Studio Web UI（React + Vite 静态资源 + 零依赖 Node 服务端） | 在 | 仅运行于隔离目录，不污染宿主机 |
| NVIDIA 驱动内核模块与用户态 Vulkan 库 | **不在** | 须与宿主机内核模块同版本，请在飞牛应用中心安装官方 NVIDIA 驱动，应用启动时自动软链接 |
| MiniMax-H3 模型权重（128 GB–206 GB） | **不在** | 存放在共享文件夹 `H3-Studio/models` 或飞牛授权目录，卸载不会删除 |

## 构建方法

```bash
chmod +x packaging/fnos/build.sh
packaging/fnos/build.sh
```

产物输出在 `dist/h3-studio_<版本>_amd64.fpk`。

## 终端调试命令（SSH 登录飞牛后）

```bash
sudo /var/apps/h3-studio/target/bin/h3-cli vulkaninfo --summary
sudo /var/apps/h3-studio/target/bin/h3-cli h3-ncnn-vulkan -h
```
