import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function createConfigStore() {
  const appDest = process.env.H3_APPDEST || resolve(process.cwd());
  const dataDir = process.env.H3_DATA_DIR || resolve(process.cwd(), '.h3-studio-data');
  const shareDir = process.env.H3_SHARE_DIR || join(dataDir, 'share');
  const modelsRoot = process.env.H3_MODELS_DIR || join(shareDir, 'models');
  const outputsDir = process.env.H3_OUTPUTS_DIR || join(shareDir, 'outputs');
  const uploadsDir = process.env.H3_UPLOADS_DIR || join(shareDir, 'uploads');
  const lorasDir = process.env.H3_LORAS_DIR || join(shareDir, 'loras');
  const defaultWeightTmpDir = process.env.H3_WEIGHT_TMPDIR || join(shareDir, 'tmp-weights');

  for (const dir of [dataDir, shareDir, modelsRoot, outputsDir, uploadsDir, lorasDir, defaultWeightTmpDir]) {
    mkdirSync(dir, { recursive: true });
  }

  const configPath = join(dataDir, 'studio-config.json');

  const envSource = process.env.H3_FPK_SOURCE || '';
  const envEndpoint = process.env.H3_FPK_HF_ENDPOINT ?? 'https://hf-mirror.com';

  const defaults = {
    gpu: {
      mode: 'auto', // 'auto' | 'pinned'
      pinnedIndex: 0,
      pinnedName: '',
      pinnedUuid: '',
    },
    defaults: {
      ramBudgetMiB: 0,
      vramBudgetMiB: 0,
      kvCacheMiB: 6144,
      roughMode: 0,
      outputFormat: 'webm',
      modelSubdir: 'h3',
    },
    storage: {
      weightTmpDir: defaultWeightTmpDir,
    },
    download: {
      source: envSource === 'modelscope' ? 'modelscope' : envEndpoint === 'https://hf-mirror.com' ? 'hf-mirror' : envEndpoint ? 'custom' : 'huggingface',
      hfEndpoint: envEndpoint,
      concurrency: 2,
    },
  };

  function load() {
    if (!existsSync(configPath)) return structuredClone(defaults);
    try {
      const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
      return {
        gpu: { ...defaults.gpu, ...(parsed.gpu || {}) },
        defaults: { ...defaults.defaults, ...(parsed.defaults || {}) },
        storage: { ...defaults.storage, ...(parsed.storage || {}) },
        download: { ...defaults.download, ...(parsed.download || {}) },
      };
    } catch {
      return structuredClone(defaults);
    }
  }

  let current = load();

  function save(next) {
    const merged = {
      gpu: {
        mode: next?.gpu?.mode === 'pinned' ? 'pinned' : 'auto',
        pinnedIndex: Number.isInteger(next?.gpu?.pinnedIndex) && next.gpu.pinnedIndex >= 0 ? next.gpu.pinnedIndex : current.gpu.pinnedIndex,
        pinnedName: typeof next?.gpu?.pinnedName === 'string' ? next.gpu.pinnedName : current.gpu.pinnedName,
        pinnedUuid: typeof next?.gpu?.pinnedUuid === 'string' ? next.gpu.pinnedUuid : current.gpu.pinnedUuid,
      },
      defaults: {
        ramBudgetMiB: clampInt(next?.defaults?.ramBudgetMiB, 0, 1024 * 1024, current.defaults.ramBudgetMiB),
        vramBudgetMiB: clampInt(next?.defaults?.vramBudgetMiB, 0, 1024 * 1024, current.defaults.vramBudgetMiB),
        kvCacheMiB: clampInt(next?.defaults?.kvCacheMiB, 512, 131072, current.defaults.kvCacheMiB),
        roughMode: clampInt(next?.defaults?.roughMode, 0, 3, current.defaults.roughMode),
        outputFormat: next?.defaults?.outputFormat === 'mkv' ? 'mkv' : 'webm',
        modelSubdir: sanitizeSubdir(next?.defaults?.modelSubdir || current.defaults.modelSubdir),
      },
      storage: {
        weightTmpDir:
          typeof next?.storage?.weightTmpDir === 'string' && next.storage.weightTmpDir.trim()
            ? next.storage.weightTmpDir.trim()
            : current.storage.weightTmpDir,
      },
      download: {
        source: ['hf-mirror', 'modelscope', 'huggingface', 'custom'].includes(next?.download?.source)
          ? next.download.source
          : current.download.source,
        hfEndpoint:
          typeof next?.download?.hfEndpoint === 'string'
            ? next.download.hfEndpoint.trim().replace(/\/+$/, '')
            : current.download.hfEndpoint,
        concurrency: clampInt(next?.download?.concurrency, 1, 4, current.download.concurrency),
      },
    };
    mkdirSync(merged.storage.weightTmpDir, { recursive: true });
    current = merged;
    writeFileSync(`${configPath}.tmp`, JSON.stringify(current, null, 2) + '\n', 'utf8');
    renameSync(`${configPath}.tmp`, configPath);
    return current;
  }

  return {
    paths: {
      appDest,
      dataDir,
      shareDir,
      modelsRoot,
      outputsDir,
      uploadsDir,
      lorasDir,
      h3Binary: process.env.H3_BINARY || join(appDest, 'engine', 'h3-ncnn-vulkan'),
      vulkanInfoBinary: process.env.H3_VULKANINFO || join(appDest, 'vulkan', 'bin', 'vulkaninfo'),
      vulkanLibDir: process.env.H3_VULKAN_LIB_DIR || join(appDest, 'vulkan', 'lib'),
      hostLibsDir: process.env.H3_HOSTLIBS_DIR || '',
      vulkanDriverFiles: process.env.H3_VK_DRIVER_FILES || '',
      vulkanEmptyXdg: process.env.H3_VK_EMPTY_XDG || join(dataDir, 'empty-xdg'),
      authFile: process.env.H3_AUTH_FILE || '',
      logFile: process.env.H3_LOG_FILE || '',
      tlsDir: join(shareDir, 'tls'),
      gatewaySocket: process.env.H3_GATEWAY_SOCKET || '',
      gatewayPrefix: (process.env.H3_GATEWAY_PREFIX || '/app/h3-studio').replace(/\/+$/, ''),
    },
    runtimeMeta: {
      port: Number(process.env.H3_FPK_PORT || 47841),
      httpsEnabled: process.env.H3_FPK_HTTPS === 'on',
      gatewayAccess: process.env.H3_FPK_GATEWAY_ACCESS === 'all' ? 'all' : 'admin',
      gatewayEnabled: Boolean(process.env.H3_GATEWAY_SOCKET),
      modelsLocationMode: process.env.H3_FPK_MODELS || 'own',
      authorizedPaths: (process.env.TRIM_DATA_ACCESSIBLE_PATHS || '').split(':').filter(Boolean),
      appVersion: process.env.H3_APP_VERSION || '20261210-1',
    },
    get: () => current,
    save,
    getActiveModelDir: () => join(modelsRoot, current.defaults.modelSubdir || 'h3'),
  };
}

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function sanitizeSubdir(name) {
  const clean = String(name || 'h3').replace(/[^A-Za-z0-9._-]/g, '');
  if (!clean || clean === '.' || clean === '..') return 'h3';
  return clean;
}
