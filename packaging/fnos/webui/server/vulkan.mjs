import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statfsSync } from 'node:fs';
import { cpus, freemem, hostname, totalmem } from 'node:os';
import { join } from 'node:path';

const VENDOR_MAP = {
  '0x10de': { id: 'nvidia', label: 'NVIDIA' },
  '0x1002': { id: 'amd', label: 'AMD' },
  '0x8086': { id: 'intel', label: 'Intel' },
  '0x13b5': { id: 'arm', label: 'ARM' },
  '0x5143': { id: 'qualcomm', label: 'Qualcomm' },
  '0x10005': { id: 'cpu', label: 'Software' },
};

const TYPE_MAP = {
  PHYSICAL_DEVICE_TYPE_DISCRETE_GPU: { id: 'discrete', label: '独立显卡' },
  PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU: { id: 'integrated', label: '集成显卡' },
  PHYSICAL_DEVICE_TYPE_VIRTUAL_GPU: { id: 'virtual', label: '虚拟显卡' },
  PHYSICAL_DEVICE_TYPE_CPU: { id: 'cpu', label: '软件渲染' },
  PHYSICAL_DEVICE_TYPE_OTHER: { id: 'other', label: '其他设备' },
};

export function buildVulkanEnv(configStore) {
  const { vulkanLibDir, hostLibsDir, vulkanDriverFiles, vulkanEmptyXdg } = configStore.paths;
  mkdirSync(vulkanEmptyXdg, { recursive: true });

  const env = { ...process.env };
  const ldParts = [];
  if (hostLibsDir && existsSync(hostLibsDir)) ldParts.push(hostLibsDir);
  if (vulkanLibDir && existsSync(vulkanLibDir)) ldParts.push(vulkanLibDir);
  if (ldParts.length) {
    env.LD_LIBRARY_PATH = ldParts.join(':');
  }

  const libVulkan = join(vulkanLibDir, 'libvulkan.so.1');
  if (existsSync(libVulkan)) {
    env.NCNN_VULKAN_DRIVER = libVulkan;
  }

  // VK_DRIVER_FILES 含冒号（多个 ICD）时，ncnn simplevk 会跳过单文件读取，
  // 改走 NCNN_VULKAN_DRIVER 加载我们内置的 Khronos libvulkan.so.1，再由它同时加载全部硬件 ICD。
  if (vulkanDriverFiles) {
    env.VK_DRIVER_FILES = vulkanDriverFiles;
    env.VK_ICD_FILENAMES = vulkanDriverFiles;
  }
  env.XDG_DATA_DIRS = vulkanEmptyXdg;
  env.XDG_CONFIG_DIRS = vulkanEmptyXdg;
  env.VK_LOADER_LAYERS_DISABLE = 'all';

  const cfg = configStore.get();
  if (cfg.storage?.weightTmpDir) {
    mkdirSync(cfg.storage.weightTmpDir, { recursive: true });
    env.H3_WEIGHT_TMPDIR = cfg.storage.weightTmpDir;
  }
  return env;
}

function execAsync(bin, args, { env, timeout = 15000 } = {}) {
  return new Promise((resolve) => {
    execFile(bin, args, { env, timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err?.code ?? 0,
        stdout: stdout || '',
        stderr: stderr || '',
        error: err ? err.message : null,
      });
    });
  });
}

function parseVulkanInfo(text) {
  const gpus = [];
  const gpuBlocks = text.split(/\n(?=GPU\d+:\n)/);

  for (const block of gpuBlocks) {
    const headerMatch = block.match(/^GPU(\d+):/);
    if (!headerMatch) continue;
    const index = Number(headerMatch[1]);

    const getField = (name) => {
      const m = block.match(new RegExp(`^\\s*${name}\\s*=\\s*(.+)$`, 'm'));
      return m ? m[1].trim() : '';
    };

    const vendorHex = getField('vendorID').split(/\s+/)[0].toLowerCase();
    const vendor = VENDOR_MAP[vendorHex] || { id: 'other', label: vendorHex || 'Unknown' };
    const rawType = getField('deviceType').split(/\s+/)[0];
    const type = TYPE_MAP[rawType] || { id: 'other', label: rawType || '未知' };
    const name = getField('deviceName') || `Vulkan GPU #${index}`;
    const apiVersion = getField('apiVersion').split(/\s+/)[0];
    const driverName = getField('driverName');
    const driverInfo = getField('driverInfo');
    const driverVersion = getField('driverVersion').split(/\s+/)[0];
    const deviceUUID = getField('deviceUUID');
    const deviceID = getField('deviceID').split(/\s+/)[0];

    // 解析 memoryHeaps，统计所有 DEVICE_LOCAL 堆（正确处理 AMD MI50 等分堆显存，如 16+16=32 GiB）
    let vramTotalBytes = 0;
    let vramBudgetBytes = 0;
    let vramUsageBytes = 0;
    let sharedTotalBytes = 0;

    const heapRegex =
      /memoryHeaps\[(\d+)\]:([\s\S]*?)(?=\n\tmemoryHeaps\[|\n\tmemoryTypes\[|\n\tVkPhysicalDevice|\nGPU\d+:|$)/g;
    let hm;
    while ((hm = heapRegex.exec(block)) !== null) {
      const body = hm[2];
      const sizeMatch = body.match(/size\s*=\s*(\d+)/);
      const budgetMatch = body.match(/budget\s*=\s*(\d+)/);
      const usageMatch = body.match(/usage\s*=\s*(\d+)/);
      const isDeviceLocal = body.includes('MEMORY_HEAP_DEVICE_LOCAL_BIT');
      const sz = sizeMatch ? Number(sizeMatch[1]) : 0;
      const bd = budgetMatch ? Number(budgetMatch[1]) : sz;
      const us = usageMatch ? Number(usageMatch[1]) : 0;
      if (isDeviceLocal) {
        vramTotalBytes += sz;
        vramBudgetBytes += bd;
        vramUsageBytes += us;
      } else {
        sharedTotalBytes += sz;
      }
    }

    const features = {
      cooperativeMatrix:
        block.includes('VK_KHR_cooperative_matrix') || block.includes('VK_NV_cooperative_matrix'),
      cooperativeMatrix2: block.includes('VK_NV_cooperative_matrix2'),
      bfloat16: block.includes('VK_KHR_shader_bfloat16'),
      fp16Storage: block.includes('VK_KHR_16bit_storage'),
      fp16Arithmetic: block.includes('VK_KHR_shader_float16_int8'),
    };

    gpus.push({
      index,
      name,
      vendorId: vendor.id,
      vendorLabel: vendor.label,
      vendorHex,
      deviceID,
      deviceUUID,
      type: type.id,
      typeLabel: type.label,
      apiVersion,
      driverName,
      driverInfo,
      driverVersion,
      vramTotalBytes,
      vramBudgetBytes,
      vramUsageBytes,
      sharedTotalBytes,
      features,
      ncnn: null,
    });
  }

  return gpus;
}

function parseNcnnProbe(stderrText) {
  const byIndex = new Map();
  for (const line of stderrText.split(/\r?\n/)) {
    const m = line.match(/^\[(\d+)\s+([^\]]+)\]\s+(.+)$/);
    if (!m) continue;
    const idx = Number(m[1]);
    const rest = m[3];
    const info = byIndex.get(idx) || { index: idx, name: m[2].trim() };
    const rScore = rest.match(/r-score=(\d+)/);
    if (rScore) info.rScore = Number(rScore[1]);
    const rebar = rest.match(/rebar=(\d+)/);
    if (rebar) info.rebar = rebar[1] === '1';
    const bf16 = rest.match(/bf16-p\/s=(\d+)\/(\d+)/);
    if (bf16) {
      info.bf16Packed = bf16[1] === '1';
      info.bf16Storage = bf16[2] === '1';
    }
    const fp16cm = rest.match(/fp16-cm=([^\s]+)/);
    if (fp16cm) info.fp16CoopMat = fp16cm[1];
    const bf16cm = rest.match(/bf16-cm=([^\s]+)/);
    if (bf16cm) info.bf16CoopMat = bf16cm[1];
    const subgroup = rest.match(/subgroup=(\d+)/);
    if (subgroup) info.subgroupSize = Number(subgroup[1]);
    byIndex.set(idx, info);
  }
  return byIndex;
}

export function createVulkanManager(configStore) {
  let cachedState = null;
  let lastProbeAt = 0;
  let probeInFlight = null;

  async function probe(force = false) {
    const now = Date.now();
    if (!force && cachedState && now - lastProbeAt < 5000) {
      return cachedState;
    }
    if (probeInFlight) return probeInFlight;

    probeInFlight = (async () => {
      const env = buildVulkanEnv(configStore);
      const vkBin = existsSync(configStore.paths.vulkanInfoBinary)
        ? configStore.paths.vulkanInfoBinary
        : 'vulkaninfo';

      const [vkRes, h3ProbeRes] = await Promise.all([
        execAsync(vkBin, [], { env, timeout: 15000 }),
        existsSync(configStore.paths.h3Binary)
          ? execAsync(
              configStore.paths.h3Binary,
              ['-m', '/nonexistent-probe', '-p', 'probe', '--estimate-memory'],
              { env, timeout: 10000 },
            )
          : Promise.resolve({ ok: false, stdout: '', stderr: '' }),
      ]);

      const gpus = parseVulkanInfo(vkRes.stdout);
      const ncnnMap = parseNcnnProbe(h3ProbeRes.stderr);

      for (const gpu of gpus) {
        const ncnn = ncnnMap.get(gpu.index);
        if (ncnn) {
          gpu.ncnn = ncnn;
          if (ncnn.bf16Packed || ncnn.bf16Storage) gpu.features.bfloat16 = true;
          if ((ncnn.fp16CoopMat && ncnn.fp16CoopMat !== '0') || (ncnn.bf16CoopMat && ncnn.bf16CoopMat !== '0')) {
            gpu.features.cooperativeMatrix = true;
          }
        }
      }

      // 如果 vulkaninfo 没产出但 ncnn 探测到了设备，兜底从 ncnn 构建列表
      if (gpus.length === 0 && ncnnMap.size > 0) {
        for (const [index, info] of ncnnMap.entries()) {
          const lower = info.name.toLowerCase();
          const vendor = lower.includes('nvidia')
            ? { id: 'nvidia', label: 'NVIDIA' }
            : lower.includes('amd') || lower.includes('radeon') || lower.includes('vega')
              ? { id: 'amd', label: 'AMD' }
              : lower.includes('intel')
                ? { id: 'intel', label: 'Intel' }
                : { id: 'other', label: 'Vulkan' };
          gpus.push({
            index,
            name: info.name,
            vendorId: vendor.id,
            vendorLabel: vendor.label,
            vendorHex: '',
            deviceID: '',
            deviceUUID: '',
            type: 'discrete',
            typeLabel: 'Vulkan GPU',
            apiVersion: '',
            driverName: '',
            driverInfo: '',
            driverVersion: '',
            vramTotalBytes: 0,
            vramBudgetBytes: 0,
            vramUsageBytes: 0,
            sharedTotalBytes: 0,
            features: {
              cooperativeMatrix:
                (info.fp16CoopMat && info.fp16CoopMat !== '0') || (info.bf16CoopMat && info.bf16CoopMat !== '0'),
              cooperativeMatrix2: false,
              bfloat16: Boolean(info.bf16Packed || info.bf16Storage),
              fp16Storage: true,
              fp16Arithmetic: true,
            },
            ncnn: info,
          });
        }
      }

      // 计算 ncnn 默认自动选中的显卡（与 src/ncnn/src/gpu.cpp find_default_vulkan_device_index 完全一致）
      const autoIndex = pickAutoGpuIndex(gpus);

      cachedState = {
        probedAt: new Date().toISOString(),
        gpus,
        autoIndex,
        vulkanOk: gpus.length > 0,
        diagnostics: {
          vulkanInfoOk: vkRes.ok,
          vulkanInfoStderr: vkRes.stderr.slice(0, 2000),
          ncnnProbeLines: h3ProbeRes.stderr
            .split(/\r?\n/)
            .filter((l) => l.startsWith('['))
            .slice(0, 40),
          driverFiles: env.VK_DRIVER_FILES || '',
          hostLibsPresent: Boolean(configStore.paths.hostLibsDir && existsSync(configStore.paths.hostLibsDir)),
        },
      };
      lastProbeAt = Date.now();
      return cachedState;
    })();

    try {
      return await probeInFlight;
    } finally {
      probeInFlight = null;
    }
  }

  function pickAutoGpuIndex(gpus) {
    const discrete = gpus.find((g) => g.type === 'discrete');
    if (discrete) return discrete.index;
    const integrated = gpus.find((g) => g.type === 'integrated');
    if (integrated) return integrated.index;
    return gpus.length > 0 ? gpus[0].index : -1;
  }

  /**
   * 根据全局配置（auto / pinned）或单次任务覆写，解析最终传给 h3-ncnn-vulkan 的 -g 索引。
   */
  async function resolveGpuSelection(overrideGpu = null) {
    const state = await probe(false);
    const cfg = configStore.get();
    const gpus = state.gpus;

    if (overrideGpu !== null && overrideGpu !== undefined && overrideGpu !== 'auto' && overrideGpu !== '') {
      const idx = Number(overrideGpu);
      const found = gpus.find((g) => g.index === idx);
      return {
        mode: 'override',
        gpuIndex: Number.isInteger(idx) && idx >= 0 ? idx : state.autoIndex,
        gpu: found || null,
        reason: found ? `单次任务指定：GPU #${found.index} ${found.name}` : `单次任务指定索引 #${idx}`,
      };
    }

    if (cfg.gpu.mode === 'pinned' && gpus.length > 0) {
      // 优先按 UUID 匹配（非全零），再按名称匹配，最后按索引匹配，防止重启后顺序变动选错卡
      let matched = null;
      if (cfg.gpu.pinnedUuid && !/^0+-0+-0+-0+-0+$/.test(cfg.gpu.pinnedUuid)) {
        matched = gpus.find((g) => g.deviceUUID === cfg.gpu.pinnedUuid);
      }
      if (!matched && cfg.gpu.pinnedName) {
        matched = gpus.find((g) => g.name === cfg.gpu.pinnedName);
      }
      if (!matched) {
        matched = gpus.find((g) => g.index === cfg.gpu.pinnedIndex);
      }
      if (matched) {
        return {
          mode: 'pinned',
          gpuIndex: matched.index,
          gpu: matched,
          reason: `已固定显卡：GPU #${matched.index} ${matched.name}`,
        };
      }
      const fallback = gpus.find((g) => g.index === state.autoIndex) || gpus[0];
      return {
        mode: 'auto-fallback',
        gpuIndex: fallback ? fallback.index : -1,
        gpu: fallback || null,
        reason: `指定的显卡「${cfg.gpu.pinnedName || `#${cfg.gpu.pinnedIndex}`}」当前未检测到，已回退自动选择`,
      };
    }

    const autoGpu = gpus.find((g) => g.index === state.autoIndex) || null;
    return {
      mode: 'auto',
      gpuIndex: state.autoIndex,
      gpu: autoGpu,
      reason: autoGpu ? `自动选择：GPU #${autoGpu.index} ${autoGpu.name}` : '自动选择（未检测到可用 Vulkan 显卡）',
    };
  }

  function getSystemTelemetry() {
    let memTotal = totalmem();
    let memAvailable = freemem();
    try {
      const meminfo = readFileSync('/proc/meminfo', 'utf8');
      const totalM = meminfo.match(/^MemTotal:\s+(\d+)\s+kB/m);
      const availM = meminfo.match(/^MemAvailable:\s+(\d+)\s+kB/m);
      if (totalM) memTotal = Number(totalM[1]) * 1024;
      if (availM) memAvailable = Number(availM[1]) * 1024;
    } catch {}

    const diskStat = (dir) => {
      try {
        mkdirSync(dir, { recursive: true });
        const st = statfsSync(dir);
        const total = Number(st.blocks) * Number(st.bsize);
        const free = Number(st.bavail) * Number(st.bsize);
        return { path: dir, totalBytes: total, freeBytes: free, usedBytes: Math.max(0, total - free) };
      } catch {
        return { path: dir, totalBytes: 0, freeBytes: 0, usedBytes: 0 };
      }
    };

    const cfg = configStore.get();
    return {
      hostname: hostname(),
      cpuModel: cpus()[0]?.model || 'x86_64',
      cpuCores: cpus().length,
      ramTotalBytes: memTotal,
      ramAvailableBytes: memAvailable,
      ramUsedBytes: Math.max(0, memTotal - memAvailable),
      disks: {
        models: diskStat(configStore.paths.modelsRoot),
        outputs: diskStat(configStore.paths.outputsDir),
        weightTmp: diskStat(cfg.storage.weightTmpDir),
      },
    };
  }

  return {
    probe,
    resolveGpuSelection,
    getSystemTelemetry,
    buildVulkanEnv: () => buildVulkanEnv(configStore),
  };
}
