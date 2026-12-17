#!/usr/bin/env python3
"""从 Debian 12 (bookworm + bookworm-backports) 下载并装配自包含的 Vulkan 运行时。

包含：
- Khronos Vulkan Loader (libvulkan1)
- Mesa 25.x Vulkan ICD：AMD RADV (libvulkan_radeon.so)、Intel ANV (libvulkan_intel.so / libvulkan_intel_hasvk.so)
- vulkaninfo (vulkan-tools)
- 上述库所需的全部非核心传递共享库（排除 glibc 核心库与 ld-linux），并全部规范为相对符号链接，
  且校验所有 ELF 的 GLIBC 符号需求 <= 2.36（完全兼容飞牛 fnOS / Debian 12）。
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import lzma
import os
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

DEBIAN_MIRROR = os.environ.get("DEBIAN_MIRROR", "https://deb.debian.org/debian").rstrip("/")

# 优先从 bookworm-backports 取新版 Mesa（25.0.7），其余基础依赖来自 bookworm / bookworm-updates。
SUITES = [
    ("bookworm-backports", "main"),
    ("bookworm-updates", "main"),
    ("bookworm", "main"),
]

ROOT_PACKAGES = [
    "libvulkan1",
    "mesa-vulkan-drivers",
    "vulkan-tools",
]

# 这些由飞牛宿主机 glibc 直接提供，绝不能打进应用包里。
HOST_CORE_LIBS = {
    "libc.so.6",
    "libm.so.6",
    "libpthread.so.0",
    "libdl.so.2",
    "librt.so.1",
    "libresolv.so.2",
    "libutil.so.1",
    "libanl.so.1",
    "libnss_dns.so.2",
    "libnss_files.so.2",
    "ld-linux-x86-64.so.2",
    "linux-vdso.so.1",
}

# 解析 Debian Depends 时跳过的元包/系统核心包（不展开进应用目录）。
SKIP_PACKAGES = {
    "libc6",
    "libc-bin",
    "base-files",
    "base-passwd",
    "dpkg",
    "debconf",
    "sensible-utils",
    "tzdata",
    "ucf",
    "libglvnd0",
    "mesa-vulkan-drivers-dbgsym",
}

MAX_GLIBC = (2, 36)


def log(msg: str) -> None:
    print(f"[fetch-vulkan] {msg}", flush=True)


def download_file(url: str, dest: Path, expected_sha256: str | None = None) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file():
        if not expected_sha256 or sha256_file(dest) == expected_sha256:
            return dest
        dest.unlink()
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "h3-studio-fpk-builder/1.0"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp, open(tmp, "wb") as out:
                shutil.copyfileobj(resp, out)
            if expected_sha256:
                got = sha256_file(tmp)
                if got != expected_sha256:
                    tmp.unlink(missing_ok=True)
                    raise RuntimeError(f"SHA-256 mismatch for {dest.name}: expected {expected_sha256}, got {got}")
            tmp.replace(dest)
            return dest
        except Exception as exc:
            tmp.unlink(missing_ok=True)
            if attempt == 2:
                raise RuntimeError(f"Failed to download {url}: {exc}") from exc
    return dest


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def parse_packages_index(raw: bytes) -> dict[str, dict[str, str]]:
    text = raw.decode("utf-8", errors="replace")
    pkgs: dict[str, dict[str, str]] = {}
    for stanza in text.strip().split("\n\n"):
        entry: dict[str, str] = {}
        last_key = ""
        for line in stanza.splitlines():
            if not line:
                continue
            if line[0] in (" ", "\t") and last_key:
                entry[last_key] += "\n" + line.strip()
            elif ":" in line:
                k, v = line.split(":", 1)
                last_key = k.strip()
                entry[last_key] = v.strip()
        name = entry.get("Package")
        if name:
            pkgs[name] = entry
    return pkgs


def load_indices(cache_dir: Path) -> dict[str, dict[str, str]]:
    """按优先级合并 Packages 索引：backports > updates > bookworm。"""
    merged: dict[str, dict[str, str]] = {}
    # 反向遍历，让更高优先级的 suite 覆盖低优先级。
    for suite, comp in reversed(SUITES):
        idx_file = cache_dir / f"Packages-{suite}-{comp}.xz"
        url = f"{DEBIAN_MIRROR}/dists/{suite}/{comp}/binary-amd64/Packages.xz"
        if not idx_file.is_file():
            log(f"downloading index {suite}/{comp}")
            download_file(url, idx_file)
        with lzma.open(idx_file, "rb") as f:
            parsed = parse_packages_index(f.read())
        for name, entry in parsed.items():
            entry["_suite"] = suite
            # 仅对 mesa/drm/vulkan/llvm 相关包优先取 backports，避免不必要的跨库拉取
            if suite == "bookworm-backports":
                if name in merged and not (
                    name.startswith(("mesa-", "libdrm", "libvulkan", "vulkan-", "libgl", "libegl", "libgbm", "libllvm"))
                ):
                    continue
            merged[name] = entry
    return merged


def parse_depends(dep_str: str) -> list[str]:
    result: list[str] = []
    if not dep_str:
        return result
    for group in dep_str.split(","):
        # 取第一个备选项
        first = group.split("|")[0].strip()
        if not first:
            continue
        pkg = re.split(r"[\s(:]", first, maxsplit=1)[0].strip()
        if pkg and pkg not in SKIP_PACKAGES:
            result.append(pkg)
    return result


def resolve_packages(indices: dict[str, dict[str, str]], roots: list[str]) -> list[dict[str, str]]:
    visited: set[str] = set()
    order: list[dict[str, str]] = []
    queue = list(roots)
    while queue:
        name = queue.pop(0)
        if name in visited or name in SKIP_PACKAGES:
            continue
        entry = indices.get(name)
        if not entry:
            log(f"note: virtual or unavailable package skipped: {name}")
            continue
        visited.add(name)
        order.append(entry)
        for field in ("Pre-Depends", "Depends"):
            for dep in parse_depends(entry.get(field, "")):
                if dep not in visited:
                    queue.append(dep)
    return order


def is_elf(path: Path) -> bool:
    try:
        with open(path, "rb") as f:
            return f.read(4) == b"\x7fELF"
    except OSError:
        return False


def read_elf_needed_and_glibc(path: Path) -> tuple[list[str], list[tuple[int, int]]]:
    needed: list[str] = []
    glibcs: list[tuple[int, int]] = []
    out = subprocess.check_output(["readelf", "-d", "-V", str(path)], text=True, stderr=subprocess.DEVNULL)
    for m in re.finditer(r"\(NEEDED\)\s+Shared library:\s+\[([^\]]+)\]", out):
        needed.append(m.group(1))
    for m in re.finditer(r"GLIBC_(\d+)\.(\d+)", out):
        glibcs.append((int(m.group(1)), int(m.group(2))))
    return needed, glibcs


def assemble_vulkan_runtime(cache_dir: Path, out_dir: Path) -> None:
    cache_dir.mkdir(parents=True, exist_ok=True)
    debs_dir = cache_dir / "debs"
    debs_dir.mkdir(parents=True, exist_ok=True)

    indices = load_indices(cache_dir)
    resolved = resolve_packages(indices, ROOT_PACKAGES)
    log(f"resolved {len(resolved)} Debian 12 packages")

    extract_root = out_dir.parent / "_vulkan_extract"
    if extract_root.exists():
        shutil.rmtree(extract_root)
    extract_root.mkdir(parents=True)

    manifest_pkgs = []
    for entry in resolved:
        rel_url = entry["Filename"]
        sha = entry.get("SHA256")
        deb_name = Path(rel_url).name
        deb_path = debs_dir / deb_name
        download_file(f"{DEBIAN_MIRROR}/{rel_url}", deb_path, expected_sha256=sha)
        subprocess.run(["dpkg-deb", "-x", str(deb_path), str(extract_root)], check=True)
        manifest_pkgs.append({"package": entry["Package"], "version": entry["Version"], "suite": entry["_suite"]})

    if out_dir.exists():
        shutil.rmtree(out_dir)
    lib_dir = out_dir / "lib"
    bin_dir = out_dir / "bin"
    icd_dir = out_dir / "icd.d"
    lib_dir.mkdir(parents=True)
    bin_dir.mkdir(parents=True)
    icd_dir.mkdir(parents=True)

    # 1. 复制 vulkaninfo
    vkinfo_src = extract_root / "usr/bin/vulkaninfo"
    if not vkinfo_src.is_file():
        raise RuntimeError("vulkaninfo not found in extracted vulkan-tools")
    shutil.copy2(vkinfo_src, bin_dir / "vulkaninfo")
    os.chmod(bin_dir / "vulkaninfo", 0o755)

    # 2. 收集所有解压出来的共享库目录，建立 soname -> 真实文件 映射
    search_dirs = [
        extract_root / "usr/lib/x86_64-linux-gnu",
        extract_root / "lib/x86_64-linux-gnu",
        extract_root / "usr/lib/llvm-15/lib",
    ]
    lib_lookup: dict[str, Path] = {}
    for d in search_dirs:
        if not d.is_dir():
            continue
        for item in d.iterdir():
            if ".so" not in item.name:
                continue
            # 跳过 Lavapipe CPU 软件驱动，避免自动选卡误用 CPU
            if "lvp" in item.name or "virtio" in item.name:
                continue
            # 解析到 extract_root 内的真实目标
            target = item
            seen_links: set[Path] = set()
            while target.is_symlink():
                if target in seen_links:
                    break
                seen_links.add(target)
                raw_link = os.readlink(target)
                if raw_link.startswith("/"):
                    target = extract_root / raw_link.lstrip("/")
                else:
                    target = (target.parent / raw_link).resolve()
            if target.is_file() and is_elf(target):
                lib_lookup.setdefault(item.name, target)

    # 3. 从根 ELF（vulkaninfo、libvulkan.so.1、RADV、ANV、Hasvk）出发做可达闭包裁剪，只打包真正需要的 .so
    seed_libs = [
        "libvulkan.so.1",
        "libvulkan_radeon.so",
        "libvulkan_intel.so",
        "libvulkan_intel_hasvk.so",
    ]
    copied_real: dict[Path, str] = {}
    needed_sonames: set[str] = set(seed_libs)
    queue: list[Path] = [bin_dir / "vulkaninfo"]

    for name in seed_libs:
        if name not in lib_lookup:
            log(f"note: optional ICD not present: {name}")
            continue
        real = lib_lookup[name]
        if real not in copied_real:
            dest = lib_dir / real.name
            shutil.copy2(real, dest)
            copied_real[real] = real.name
            queue.append(dest)
        if name != real.name:
            link_path = lib_dir / name
            if not link_path.exists() and not link_path.is_symlink():
                os.symlink(real.name, link_path)

    missing: set[str] = set()
    max_glibc_seen = (0, 0)

    while queue:
        elf = queue.pop(0)
        needs, glibcs = read_elf_needed_and_glibc(elf)
        for gv in glibcs:
            if gv > max_glibc_seen:
                max_glibc_seen = gv
            if gv > MAX_GLIBC:
                raise RuntimeError(f"ELF {elf.name} requires GLIBC_{gv[0]}.{gv[1]} > {MAX_GLIBC[0]}.{MAX_GLIBC[1]}")
        for soname in needs:
            if soname in HOST_CORE_LIBS:
                continue
            if soname in needed_sonames:
                continue
            needed_sonames.add(soname)
            real = lib_lookup.get(soname)
            if not real:
                missing.add(soname)
                continue
            if real not in copied_real:
                dest = lib_dir / real.name
                shutil.copy2(real, dest)
                copied_real[real] = real.name
                queue.append(dest)
            if soname != real.name:
                link_path = lib_dir / soname
                if not link_path.exists() and not link_path.is_symlink():
                    os.symlink(real.name, link_path)

    # 额外为 libvulkan.so 建立指向 libvulkan.so.1 的相对符号链接
    if (lib_dir / "libvulkan.so.1").exists() and not (lib_dir / "libvulkan.so").exists():
        os.symlink("libvulkan.so.1", lib_dir / "libvulkan.so")

    if missing:
        raise RuntimeError(f"Unresolved shared libraries in Vulkan bundle: {sorted(missing)}")

    # 4. 生成干净的硬件 ICD 模板（占位符 @VULKAN_LIB_DIR@ 由 launch.sh 运行时替换）
    icds = [
        ("02_radeon_icd.json", "libvulkan_radeon.so"),
        ("03_intel_icd.json", "libvulkan_intel.so"),
        ("04_intel_hasvk_icd.json", "libvulkan_intel_hasvk.so"),
    ]
    for filename, libname in icds:
        if not (lib_dir / libname).exists():
            continue
        icd_doc = {
            "file_format_version": "1.0.0",
            "ICD": {
                "api_version": "1.4.305",
                "library_path": f"@VULKAN_LIB_DIR@/{libname}",
            },
        }
        (icd_dir / filename).write_text(json.dumps(icd_doc, indent=2) + "\n", encoding="utf-8")

    # 5. 写入清单
    mesa_ver = next((p["version"] for p in manifest_pkgs if p["package"] == "mesa-vulkan-drivers"), "unknown")
    vk_ver = next((p["version"] for p in manifest_pkgs if p["package"] == "libvulkan1"), "unknown")
    (out_dir / "manifest.json").write_text(
        json.dumps(
            {
                "mesa_vulkan_drivers": mesa_ver,
                "libvulkan1": vk_ver,
                "max_glibc": f"{max_glibc_seen[0]}.{max_glibc_seen[1]}",
                "libraries": sorted(p.name for p in lib_dir.iterdir()),
                "packages": manifest_pkgs,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    shutil.rmtree(extract_root)
    total_bytes = sum(p.stat().st_size for p in out_dir.rglob("*") if p.is_file() and not p.is_symlink())
    log(
        f"assembled Vulkan runtime: Mesa {mesa_ver}, libvulkan1 {vk_ver}, "
        f"{len(copied_real)} real .so files, max GLIBC {max_glibc_seen[0]}.{max_glibc_seen[1]}, "
        f"{total_bytes / (1024 * 1024):.1f} MiB"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch Debian 12 Vulkan runtime for fnOS FPK")
    parser.add_argument("--cache", type=Path, required=True, help="Cache directory for Debian indices and .deb files")
    parser.add_argument("--out", type=Path, required=True, help="Output directory for assembled Vulkan runtime")
    args = parser.parse_args()
    assemble_vulkan_runtime(args.cache, args.out)


if __name__ == "__main__":
    main()
