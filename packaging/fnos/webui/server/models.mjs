import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { randomUUID } from 'node:crypto';

const HF_REPO = 'nihui-szyl/h3-ncnn';
const MS_REPO = 'nihuisyzl/h3-ncnn';

// 精选社区加速与风格 LoRA（保留原始文件名/目录名，确保 h3-ncnn-vulkan 自动识别步数与采样器预设）
export const RECOMMENDED_LORAS = [
  {
    id: 'larry-turbo-v4',
    name: 'Larry H3 Turbo V4（6 步推荐）',
    tag: '6 步加速 · 画质稳',
    recommended: true,
    workflows: ['T2VA', 'FL2VA'],
    approxSize: '744 MiB',
    description: '将 49 步压缩到 6 步（提速约 8 倍），T2VA / FL2VA 通用，单文件免额外依赖，日常出片最均衡。',
    repo: 'larryvrh/MiniMax-H3-Turbo-Lora',
    files: [
      {
        remotePath: 'minimax_h3_turbo_v4_step600_ema.safetensors',
        destKind: 'lora',
        destRel: 'minimax_h3_turbo_v4_step600_ema.safetensors',
      },
    ],
  },
  {
    id: 'larry-turbo-4step',
    name: 'Larry H3 Turbo（4 步快速）',
    tag: '4 步加速 · 约 12x',
    recommended: false,
    workflows: ['T2VA', 'FL2VA'],
    approxSize: '744 MiB',
    description: '4 步高速版本，适合快速验证提示词构图与声音效果。',
    repo: 'larryvrh/MiniMax-H3-Turbo-Lora',
    files: [
      {
        remotePath: 'minimax_h3_turbo_4step_ema.safetensors',
        destKind: 'lora',
        destRel: 'minimax_h3_turbo_4step_ema.safetensors',
      },
    ],
  },
  {
    id: 'pika-4step-fl2va-lite',
    name: 'Pika H3 Flex Turbo 4 步轻量版',
    tag: '4 步加速 · 296 MiB',
    recommended: true,
    workflows: ['T2VA', 'FL2VA'],
    approxSize: '296 MiB',
    description: '超轻量 r32 加速适配器（仅 296 MiB），自动启用 Simple Euler 4 步预设，速度与体积表现极佳。',
    repo: 'Pika-Labs/Pika-H3-Flex-Turbo-LoRA',
    files: [
      {
        remotePath: 'pika_h3_flex_turbo_4step_fl2va_lite_r32.safetensors',
        destKind: 'lora',
        destRel: 'pika_h3_flex_turbo_4step_fl2va_lite_r32.safetensors',
      },
    ],
  },
  {
    id: 'pika-4step-ref2va-lite',
    name: 'Pika H3 Flex Turbo 4 步（Ref2VA）',
    tag: '4 步 Ref2VA',
    recommended: false,
    workflows: ['Ref2VA'],
    approxSize: '296 MiB',
    description: '专为多模态参考工作流（Ref2VA）优化的 4 步轻量加速适配器。',
    repo: 'Pika-Labs/Pika-H3-Flex-Turbo-LoRA',
    files: [
      {
        remotePath: 'pika_h3_flex_turbo_4step_ref2va_lite_r32.safetensors',
        destKind: 'lora',
        destRel: 'pika_h3_flex_turbo_4step_ref2va_lite_r32.safetensors',
      },
    ],
  },
  {
    id: 'pika-8step-hd-fl2va',
    name: 'Pika H3 Flex Turbo 8 步高清版',
    tag: '8 步高清',
    recommended: false,
    workflows: ['T2VA', 'FL2VA'],
    approxSize: '3.7 GiB',
    description: '8 步高清完整秩权重，在显著提速的同时保留更高画质与动作细节。',
    repo: 'Pika-Labs/Pika-H3-Flex-Turbo-LoRA',
    files: [
      {
        remotePath: 'pika_h3_flex_turbo_8step_hd_fl2va.safetensors',
        destKind: 'lora',
        destRel: 'pika_h3_flex_turbo_8step_hd_fl2va.safetensors',
      },
    ],
  },
  {
    id: 'pi-h3-4step',
    name: 'pi-H3 4 步加速适配器',
    tag: '4 步 · 自动补底模',
    recommended: false,
    workflows: ['T2VA', 'FL2VA'],
    approxSize: '约 500 MiB',
    description: '下载 4 步 pi-H3 适配器并自动补齐模型目录所需的 transformer/pi-h3.safetensors，可与 360 Orbit 叠加。',
    repo: 'Lakonik/pi-H3',
    files: [
      {
        remotePath: 'pi_h3_4step_adapter/diffusion_pytorch_model.safetensors',
        destKind: 'lora',
        destRel: 'pi_h3_4step_adapter/diffusion_pytorch_model.safetensors',
      },
      {
        repo: HF_REPO,
        remotePath: 'h3/transformer/pi-h3.safetensors',
        destKind: 'model',
        destRel: 'transformer/pi-h3.safetensors',
      },
    ],
  },
  {
    id: 'pi-h3-2step',
    name: 'pi-H3 2 步极速适配器',
    tag: '2 步极速 · 约 24x',
    recommended: false,
    workflows: ['T2VA', 'FL2VA'],
    approxSize: '约 500 MiB',
    description: '仅需 2 次 DiT 前向推理，极速草图预览（自动补齐 pi-h3.safetensors）。',
    repo: 'Lakonik/pi-H3',
    files: [
      {
        remotePath: 'pi_h3_2step_adapter/diffusion_pytorch_model.safetensors',
        destKind: 'lora',
        destRel: 'pi_h3_2step_adapter/diffusion_pytorch_model.safetensors',
      },
      {
        repo: HF_REPO,
        remotePath: 'h3/transformer/pi-h3.safetensors',
        destKind: 'model',
        destRel: 'transformer/pi-h3.safetensors',
      },
    ],
  },
  {
    id: 'orbit-360',
    name: '360° 环绕运镜 LoRA',
    tag: '运镜风格 · FL2VA',
    recommended: false,
    workflows: ['FL2VA'],
    approxSize: '148 MiB',
    description: '首尾帧使用同一张主体图即可生成平滑 360° 环绕镜头（推荐 -l 29 或叠加 pi-H3 加速）。',
    repo: 'pablodawson/MiniMax-H3-360-Orbit-LoRA',
    files: [
      {
        remotePath: 'minimax_h3_flf2v_lora_v1.safetensors',
        destKind: 'lora',
        destRel: 'minimax_h3_flf2v_lora_v1.safetensors',
      },
    ],
  },
];

// 按照 README.md 定义的 MiniMax-H3 模块化模型包
export const MODEL_BUNDLES = [
  {
    id: 't2va',
    name: '核心基础包 · T2VA（文生音视频）',
    subtitle: '运行 MiniMax-H3 必需：文本编码器、视频/音频 VAE 解码器、FL2VA DiT 主干与 50 步调制库',
    approxSize: '约 128 GB',
    requiredFor: ['t2va', 'fl2va'],
    includes: [
      'h3/LICENSE',
      'h3/NOTICE',
      'h3/processor/',
      'h3/text_encoder/',
      'h3/vae/decoder.ncnn.',
      'h3/audio_vae/decoder.ncnn.',
      'h3/transformer/fl2va/transformer-core.ncnn.',
      'h3/transformer/fl2va/fixed-build/modulations.ncnn.',
      'h3/transformer/fl2va/fixed-modulations-bf16-steps50-none.bin',
    ],
    checkFiles: [
      'processor/vocab.txt',
      'text_encoder',
      'vae/decoder.ncnn.param',
      'audio_vae/decoder.ncnn.param',
      'transformer/fl2va/transformer-core.ncnn.param',
      'transformer/fl2va/fixed-modulations-bf16-steps50-none.bin',
    ],
  },
  {
    id: 'fl2va',
    name: '首尾帧 / 关键帧扩展 · FL2VA',
    subtitle: '在核心包基础上增加视觉编码器、空间 VAE 编码器与视频调制库，支持首尾帧及多关键帧长视频',
    approxSize: '约 +2.9 GB',
    requiredFor: ['fl2va'],
    includes: [
      'h3/vision/',
      'h3/vae/encoder_spatial.ncnn.',
      'h3/transformer/fl2va/fixed-modulations-bf16-steps50-video.bin',
    ],
    checkFiles: [
      'vision',
      'vae/encoder_spatial.ncnn.param',
      'transformer/fl2va/fixed-modulations-bf16-steps50-video.bin',
    ],
  },
  {
    id: 'ref2va',
    name: '多模态参考扩展 · Ref2VA',
    subtitle: '支持图片 + 视频 + 音频参考生成（最多 9 图 3 视频 3 音频），包含 Ref2VA DiT 主干与音频/时序编码器',
    approxSize: '约 +70 GB',
    requiredFor: ['ref2va'],
    includes: [
      'h3/vision/',
      'h3/vae/encoder_spatial.ncnn.',
      'h3/vae/encoder_temporal.ncnn.',
      'h3/audio_vae/encoder.ncnn.',
      'h3/transformer/ref2va/transformer-core.ncnn.',
      'h3/transformer/ref2va/fixed-build/modulations.ncnn.',
      'h3/transformer/ref2va/fixed-modulations-bf16-steps50-both.bin',
      'h3/transformer/ref2va/fixed-modulations-bf16-steps50-video.bin',
      'h3/transformer/ref2va/fixed-modulations-bf16-steps50-audio.bin',
    ],
    checkFiles: [
      'vision',
      'vae/encoder_spatial.ncnn.param',
      'audio_vae/encoder.ncnn.param',
      'transformer/ref2va/transformer-core.ncnn.param',
      'transformer/ref2va/fixed-modulations-bf16-steps50-both.bin',
    ],
  },
  {
    id: 'full',
    name: '完整全量模型包（含 pi-H3 加速权重）',
    subtitle: '下载仓库下 h3/ 全部文件，涵盖 T2VA / FL2VA / Ref2VA / pi-H3 全部工作流与调制库',
    approxSize: '约 206 GB',
    requiredFor: ['t2va', 'fl2va', 'ref2va'],
    includes: ['h3/'],
    checkFiles: [
      'processor/vocab.txt',
      'vae/decoder.ncnn.param',
      'vae/encoder_temporal.ncnn.param',
      'transformer/fl2va/transformer-core.ncnn.param',
      'transformer/ref2va/transformer-core.ncnn.param',
    ],
  },
];

function matchInclude(relPath, patterns) {
  return patterns.some((pat) => {
    if (pat.endsWith('/')) return relPath.startsWith(pat);
    if (pat.endsWith('.')) return relPath.startsWith(pat);
    return relPath === pat;
  });
}

function getDirSize(dirPath) {
  if (!existsSync(dirPath)) return 0;
  let total = 0;
  const stack = [dirPath];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = join(cur, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else if (ent.isFile()) {
        try {
          total += statSync(full).size;
        } catch {}
      }
    }
  }
  return total;
}

function checkComponentPresent(modelDir, checkPath) {
  const full = join(modelDir, checkPath);
  if (!existsSync(full)) return false;
  try {
    const st = statSync(full);
    if (st.isDirectory()) {
      return readdirSync(full).some((n) => !n.endsWith('.part'));
    }
    return st.size > 0;
  } catch {
    return false;
  }
}

function requestJson(url, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https:') ? https : http;
    const req = mod.get(
      url,
      { headers: { 'User-Agent': 'H3-Studio/1.0', Accept: 'application/json' }, timeout: 30000 },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && maxRedirects > 0) {
          res.resume();
          const next = new URL(res.headers.location, url).toString();
          resolve(requestJson(next, maxRedirects - 1));
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode} 请求失败：${url}`));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(new Error(`JSON 解析失败：${e.message}`));
          }
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error(`请求超时：${url}`));
    });
  });
}

async function listHfFiles(baseUrl) {
  // 递归遍历 HuggingFace / hf-mirror 目录树 API
  const files = [];
  const queue = ['h3'];
  while (queue.length) {
    const dir = queue.shift();
    const apiUrl = `${baseUrl}/api/models/${HF_REPO}/tree/main/${dir}`;
    const items = await requestJson(apiUrl);
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (item.type === 'directory') {
        queue.push(item.path);
      } else if (item.type === 'file') {
        files.push({
          path: item.path,
          size: Number(item.size || item.lfs?.size || 0),
          url: `${baseUrl}/${HF_REPO}/resolve/main/${encodeURI(item.path)}`,
        });
      }
    }
  }
  return files;
}

async function listModelScopeFiles() {
  const files = [];
  const queue = ['h3'];
  while (queue.length) {
    const dir = queue.shift();
    const apiUrl = `https://www.modelscope.cn/api/v1/models/${MS_REPO}/repo/files?Revision=master&Root=${encodeURIComponent(dir)}&Recursive=false`;
    const res = await requestJson(apiUrl);
    const items = res?.Data?.Files || [];
    for (const item of items) {
      if (item.Type === 'tree') {
        queue.push(item.Path);
      } else if (item.Type === 'blob') {
        files.push({
          path: item.Path,
          size: Number(item.Size || 0),
          url: `https://www.modelscope.cn/models/${MS_REPO}/resolve/master/${encodeURI(item.Path)}`,
        });
      }
    }
  }
  return files;
}

export function createModelManager(configStore, emitEvent) {
  let activeDownload = null; // { id, bundleId, status, totalBytes, downloadedBytes, speedBps, currentFile, completedFiles, totalFiles, error, abortController }

  function listModelDirs() {
    const root = configStore.paths.modelsRoot;
    mkdirSync(root, { recursive: true });
    const entries = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.'));
    const dirs = entries.map((e) => {
      const full = join(root, e.name);
      const t2vaReady = MODEL_BUNDLES[0].checkFiles.every((c) => checkComponentPresent(full, c));
      const fl2vaReady = t2vaReady && MODEL_BUNDLES[1].checkFiles.every((c) => checkComponentPresent(full, c));
      const ref2vaReady = t2vaReady && MODEL_BUNDLES[2].checkFiles.every((c) => checkComponentPresent(full, c));
      return {
        name: e.name,
        path: full,
        t2vaReady,
        fl2vaReady,
        ref2vaReady,
      };
    });
    if (!dirs.some((d) => d.name === 'h3')) {
      dirs.unshift({
        name: 'h3',
        path: join(root, 'h3'),
        t2vaReady: false,
        fl2vaReady: false,
        ref2vaReady: false,
      });
    }
    return dirs;
  }

  function getStatus() {
    const modelDir = configStore.getActiveModelDir();
    const bundles = MODEL_BUNDLES.map((b) => {
      const presentCount = b.checkFiles.filter((c) => checkComponentPresent(modelDir, c)).length;
      const ready = presentCount === b.checkFiles.length;
      return {
        ...b,
        ready,
        presentCount,
        totalCheckCount: b.checkFiles.length,
      };
    });

    const t2vaReady = bundles.find((b) => b.id === 't2va')?.ready || false;
    const fl2vaReady = t2vaReady && (bundles.find((b) => b.id === 'fl2va')?.ready || false);
    const ref2vaReady = t2vaReady && (bundles.find((b) => b.id === 'ref2va')?.ready || false);

    return {
      modelsRoot: configStore.paths.modelsRoot,
      activeModelDir: modelDir,
      activeModelSubdir: configStore.get().defaults.modelSubdir || 'h3',
      availableModelDirs: listModelDirs(),
      workflows: {
        t2va: t2vaReady,
        fl2va: fl2vaReady,
        ref2va: ref2vaReady,
      },
      bundles,
      loras: listLoras(),
      recommendedLoras: getRecommendedLoras(),
      download: serializeDownload(),
      weightTmpDir: configStore.get().storage.weightTmpDir,
      weightTmpBytes: getDirSize(configStore.get().storage.weightTmpDir),
    };
  }

  function listLoras() {
    const dir = configStore.paths.lorasDir;
    mkdirSync(dir, { recursive: true });
    const results = [];
    const walk = (cur, prefix = '') => {
      let entries;
      try {
        entries = readdirSync(cur, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        const full = join(cur, ent.name);
        const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
        if (ent.isDirectory()) {
          walk(full, rel);
        } else if (ent.isFile() && extname(ent.name).toLowerCase() === '.safetensors') {
          let size = 0;
          try {
            size = statSync(full).size;
          } catch {}
          results.push({
            id: rel,
            name: rel,
            path: full,
            sizeBytes: size,
            presetHint: detectLoraPresetHint(rel),
          });
        }
      }
    };
    walk(dir);
    return results.sort((a, b) => a.name.localeCompare(b.name));
  }

  function detectLoraPresetHint(name) {
    const lower = name.toLowerCase();
    if (lower.includes('pi_h3_2step') || lower.includes('pi-h3-2step')) return 'pi-H3 2 步加速（步数留空自动 2 步）';
    if (lower.includes('pi_h3_4step') || lower.includes('pi-h3-4step')) return 'pi-H3 4 步加速（步数留空自动 4 步）';
    if (lower.includes('pika_h3_flex_turbo_')) {
      const stepHint = lower.includes('_2step_') ? '2 步' : lower.includes('_8step_') ? '8 步' : '4 步';
      return `Pika Flex Turbo ${stepHint}加速（步数留空自动预设）`;
    }
    if (lower.includes('turbo') && lower.includes('v4')) return 'Larry H3 Turbo V4（步数留空自动 6 步）';
    if (lower.includes('turbo')) return 'Turbo 加速适配器（步数留空自动 4 步）';
    if (lower.includes('orbit') || lower.includes('flf2v')) return '360° 环绕镜头（FL2VA，推荐 -l 29）';
    if (lower.includes('swap')) return '角色替换（Ref2VA）';
    return 'H3 LoRA 适配器';
  }

  function resolveRecommendedDest(fileSpec) {
    if (fileSpec.destKind === 'model') {
      return join(configStore.getActiveModelDir(), fileSpec.destRel);
    }
    return join(configStore.paths.lorasDir, fileSpec.destRel);
  }

  function getRecommendedLoras() {
    return RECOMMENDED_LORAS.map((item) => {
      const installed = item.files.every((f) => {
        const dest = resolveRecommendedDest(f);
        try {
          return existsSync(dest) && statSync(dest).size > 0;
        } catch {
          return false;
        }
      });
      const primary = item.files.find((f) => f.destKind === 'lora');
      return {
        id: item.id,
        name: item.name,
        tag: item.tag,
        recommended: item.recommended,
        workflows: item.workflows,
        approxSize: item.approxSize,
        description: item.description,
        installed,
        loraPath: primary ? join(configStore.paths.lorasDir, primary.destRel) : '',
        loraRel: primary ? primary.destRel : '',
      };
    });
  }

  function deleteLora(relName) {
    const safe = relName.replace(/\.\./g, '').replace(/^\/+/, '');
    const target = join(configStore.paths.lorasDir, safe);
    if (!target.startsWith(configStore.paths.lorasDir) || !existsSync(target)) {
      throw new Error('LoRA 文件不存在');
    }
    unlinkSync(target);
  }

  function clearWeightTmpDir() {
    const dir = configStore.get().storage.weightTmpDir;
    if (!existsSync(dir)) return 0;
    const before = getDirSize(dir);
    for (const ent of readdirSync(dir)) {
      rmSync(join(dir, ent), { recursive: true, force: true });
    }
    return before;
  }

  function serializeDownload() {
    if (!activeDownload) return null;
    const { abortController, ...pub } = activeDownload;
    return pub;
  }

  function emitDownload() {
    emitEvent('download', serializeDownload());
  }

  function downloadSingleFile(url, destPath, expectedSize, signal, onBytes) {
    return new Promise((resolve, reject) => {
      mkdirSync(dirname(destPath), { recursive: true });
      const partPath = `${destPath}.part`;

      // 如果目标文件已存在且大小匹配，直接跳过
      if (existsSync(destPath)) {
        const st = statSync(destPath);
        if (!expectedSize || st.size === expectedSize) {
          onBytes(st.size, true);
          resolve();
          return;
        }
      }

      let existingBytes = 0;
      if (existsSync(partPath)) {
        existingBytes = statSync(partPath).size;
        if (expectedSize && existingBytes > expectedSize) {
          unlinkSync(partPath);
          existingBytes = 0;
        }
      }
      if (existingBytes > 0) onBytes(existingBytes, true);

      const attemptDownload = (targetUrl, redirectsLeft) => {
        if (signal.aborted) {
          reject(new Error('下载已取消'));
          return;
        }
        const mod = targetUrl.startsWith('https:') ? https : http;
        const headers = { 'User-Agent': 'H3-Studio/1.0' };
        if (existingBytes > 0) headers.Range = `bytes=${existingBytes}-`;

        const req = mod.get(targetUrl, { headers, timeout: 60000 }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
            res.resume();
            const next = new URL(res.headers.location, targetUrl).toString();
            attemptDownload(next, redirectsLeft - 1);
            return;
          }

          if (res.statusCode === 416 && expectedSize && existingBytes === expectedSize) {
            res.resume();
            renameSync(partPath, destPath);
            resolve();
            return;
          }

          if (res.statusCode !== 200 && res.statusCode !== 206) {
            res.resume();
            reject(new Error(`下载失败 HTTP ${res.statusCode} (${basename(destPath)})`));
            return;
          }

          const append = res.statusCode === 206 && existingBytes > 0;
          if (!append && existingBytes > 0) {
            // 服务器不支持 Range，从头写
            onBytes(-existingBytes, true);
            existingBytes = 0;
          }

          const ws = createWriteStream(partPath, { flags: append ? 'a' : 'w' });
          const onAbort = () => {
            req.destroy();
            ws.destroy();
            reject(new Error('下载已取消'));
          };
          signal.addEventListener('abort', onAbort, { once: true });

          res.on('data', (chunk) => {
            onBytes(chunk.length, false);
          });

          ws.on('error', (err) => {
            signal.removeEventListener('abort', onAbort);
            req.destroy();
            reject(err);
          });

          res.on('error', (err) => {
            signal.removeEventListener('abort', onAbort);
            ws.destroy();
            reject(err);
          });

          ws.on('finish', () => {
            signal.removeEventListener('abort', onAbort);
            if (signal.aborted) {
              reject(new Error('下载已取消'));
              return;
            }
            renameSync(partPath, destPath);
            resolve();
          });

          res.pipe(ws);
        });

        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error(`连接超时 (${basename(destPath)})`)));
      };

      attemptDownload(url, 8);
    });
  }

  async function startDownload(bundleId) {
    if (activeDownload && activeDownload.status === 'running') {
      throw new Error('当前已有正在进行的模型下载任务，请先等待完成或取消');
    }
    const bundle = MODEL_BUNDLES.find((b) => b.id === bundleId);
    if (!bundle) throw new Error(`未知模型包：${bundleId}`);

    const cfg = configStore.get();
    const source = cfg.download.source || 'hf-mirror';
    const hfBase =
      source === 'hf-mirror'
        ? 'https://hf-mirror.com'
        : source === 'huggingface'
          ? 'https://huggingface.co'
          : source === 'custom' && cfg.download.hfEndpoint
            ? cfg.download.hfEndpoint
            : 'https://hf-mirror.com';

    const abortController = new AbortController();
    activeDownload = {
      id: randomUUID(),
      bundleId,
      bundleName: bundle.name,
      source: source === 'modelscope' ? 'ModelScope 魔搭' : hfBase,
      status: 'listing',
      totalBytes: 0,
      downloadedBytes: 0,
      speedBps: 0,
      currentFile: '正在获取文件清单…',
      completedFiles: 0,
      totalFiles: 0,
      startedAt: new Date().toISOString(),
      error: null,
      abortController,
    };
    emitDownload();

    // 后台异步执行下载，支持断点续传
    (async () => {
      try {
        const allFiles = source === 'modelscope' ? await listModelScopeFiles() : await listHfFiles(hfBase);
        const selected = allFiles.filter((f) => matchInclude(f.path, bundle.includes));
        if (selected.length === 0) {
          throw new Error('未能从下载源获取到任何匹配的模型文件');
        }

        activeDownload.status = 'running';
        activeDownload.totalFiles = selected.length;
        activeDownload.totalBytes = selected.reduce((sum, f) => sum + (f.size || 0), 0);
        emitDownload();

        let speedWindowBytes = 0;
        let lastTick = Date.now();

        for (const file of selected) {
          if (abortController.signal.aborted) break;
          activeDownload.currentFile = file.path;
          emitDownload();

          const destPath = join(configStore.paths.modelsRoot, file.path);
          await downloadSingleFile(file.url, destPath, file.size, abortController.signal, (delta, isResumeSkip) => {
            activeDownload.downloadedBytes = Math.max(0, activeDownload.downloadedBytes + delta);
            if (!isResumeSkip) speedWindowBytes += delta;
            const now = Date.now();
            if (now - lastTick >= 600) {
              activeDownload.speedBps = Math.round((speedWindowBytes * 1000) / (now - lastTick));
              speedWindowBytes = 0;
              lastTick = now;
              emitDownload();
            }
          });
          activeDownload.completedFiles += 1;
          emitDownload();
        }

        if (abortController.signal.aborted) {
          activeDownload.status = 'cancelled';
          activeDownload.speedBps = 0;
        } else {
          activeDownload.status = 'completed';
          activeDownload.speedBps = 0;
          activeDownload.currentFile = '全部文件下载完成';
        }
        emitDownload();
      } catch (err) {
        if (activeDownload) {
          activeDownload.status = abortController.signal.aborted ? 'cancelled' : 'failed';
          activeDownload.error = err.message;
          activeDownload.speedBps = 0;
          emitDownload();
        }
      }
    })();

    return serializeDownload();
  }

  function cancelDownload() {
    if (activeDownload && (activeDownload.status === 'running' || activeDownload.status === 'listing')) {
      activeDownload.abortController.abort();
      activeDownload.status = 'cancelled';
      activeDownload.speedBps = 0;
      emitDownload();
      return true;
    }
    return false;
  }

  async function startLoraDownload(loraId) {
    if (activeDownload && activeDownload.status === 'running') {
      throw new Error('当前已有正在进行的下载任务，请先等待完成或取消');
    }
    const item = RECOMMENDED_LORAS.find((r) => r.id === loraId);
    if (!item) throw new Error(`未知 LoRA 预设：${loraId}`);

    const cfg = configStore.get();
    const source = cfg.download.source || 'hf-mirror';
    // 社区 LoRA 托管在 Hugging Face，若全局选了 ModelScope 则自动走 hf-mirror.com
    const hfBase =
      source === 'huggingface'
        ? 'https://huggingface.co'
        : source === 'custom' && cfg.download.hfEndpoint
          ? cfg.download.hfEndpoint
          : 'https://hf-mirror.com';

    const abortController = new AbortController();
    activeDownload = {
      id: randomUUID(),
      bundleId: `lora:${loraId}`,
      bundleName: `LoRA · ${item.name}`,
      source: hfBase,
      status: 'listing',
      totalBytes: 0,
      downloadedBytes: 0,
      speedBps: 0,
      currentFile: '正在查询 LoRA 文件信息…',
      completedFiles: 0,
      totalFiles: item.files.length,
      startedAt: new Date().toISOString(),
      error: null,
      abortController,
    };
    emitDownload();

    (async () => {
      try {
        // 通过 HF paths-info 查询准确文件大小
        const resolvedFiles = [];
        for (const f of item.files) {
          const repo = f.repo || item.repo;
          let size = 0;
          try {
            const parentDir = dirname(f.remotePath);
            const treePath = parentDir && parentDir !== '.' ? `/${parentDir}` : '';
            const tree = await requestJson(`${hfBase}/api/models/${repo}/tree/main${treePath}`);
            if (Array.isArray(tree)) {
              const hit = tree.find((e) => e.path === f.remotePath);
              if (hit) size = Number(hit.size || hit.lfs?.size || 0);
            }
          } catch {}
          resolvedFiles.push({
            ...f,
            size,
            destPath: resolveRecommendedDest(f),
            url: `${hfBase}/${repo}/resolve/main/${encodeURI(f.remotePath)}`,
          });
        }

        activeDownload.status = 'running';
        activeDownload.totalFiles = resolvedFiles.length;
        activeDownload.totalBytes = resolvedFiles.reduce((sum, f) => sum + (f.size || 0), 0);
        emitDownload();

        let speedWindowBytes = 0;
        let lastTick = Date.now();

        for (const file of resolvedFiles) {
          if (abortController.signal.aborted) break;
          activeDownload.currentFile = file.destRel;
          emitDownload();

          await downloadSingleFile(file.url, file.destPath, file.size, abortController.signal, (delta, isResumeSkip) => {
            activeDownload.downloadedBytes = Math.max(0, activeDownload.downloadedBytes + delta);
            if (!isResumeSkip) speedWindowBytes += delta;
            const now = Date.now();
            if (now - lastTick >= 600) {
              activeDownload.speedBps = Math.round((speedWindowBytes * 1000) / (now - lastTick));
              speedWindowBytes = 0;
              lastTick = now;
              emitDownload();
            }
          });
          activeDownload.completedFiles += 1;
          emitDownload();
        }

        if (abortController.signal.aborted) {
          activeDownload.status = 'cancelled';
          activeDownload.speedBps = 0;
        } else {
          activeDownload.status = 'completed';
          activeDownload.speedBps = 0;
          activeDownload.currentFile = 'LoRA 下载完成，可在创作台立即启用';
        }
        emitDownload();
      } catch (err) {
        if (activeDownload) {
          activeDownload.status = abortController.signal.aborted ? 'cancelled' : 'failed';
          activeDownload.error = err.message;
          activeDownload.speedBps = 0;
          emitDownload();
        }
      }
    })();

    return serializeDownload();
  }

  return {
    getStatus,
    listLoras,
    deleteLora,
    clearWeightTmpDir,
    startDownload,
    startLoraDownload,
    cancelDownload,
  };
}
