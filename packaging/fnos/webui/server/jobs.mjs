import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';

const MAX_HISTORY = 120;
const MAX_LOG_LINES = 600;

export function createJobManager(configStore, vulkanManager, emitEvent) {
  const jobsFile = join(configStore.paths.dataDir, 'jobs.json');
  let jobs = loadJobs();
  let activeProc = null;
  let activeJobId = null;

  function loadJobs() {
    if (!existsSync(jobsFile)) return [];
    try {
      const list = JSON.parse(readFileSync(jobsFile, 'utf8'));
      if (!Array.isArray(list)) return [];
      // 重启后，上次未完成的任务标记为中断
      return list.map((j) =>
        j.status === 'running' || j.status === 'queued'
          ? { ...j, status: 'cancelled', error: '服务重启，任务已中断', finishedAt: new Date().toISOString() }
          : j,
      );
    } catch {
      return [];
    }
  }

  function saveJobs() {
    const trimmed = jobs.slice(0, MAX_HISTORY).map((j) => ({
      ...j,
      logs: (j.logs || []).slice(-MAX_LOG_LINES),
    }));
    writeFileSync(`${jobsFile}.tmp`, JSON.stringify(trimmed, null, 2) + '\n', 'utf8');
    renameSync(`${jobsFile}.tmp`, jobsFile);
  }

  function buildArgs(params, outputPath, gpuIndex, { estimateMemory = false } = {}) {
    const cfg = configStore.get();
    const modelDir = configStore.getActiveModelDir();
    const workflow = ['t2va', 'fl2va', 'ref2va'].includes(params.workflow) ? params.workflow : 't2va';
    const args = ['-t', workflow, '-m', modelDir, '-o', outputPath];

    if (Number.isInteger(gpuIndex) && gpuIndex >= 0) {
      args.push('-g', String(gpuIndex));
    }

    const width = Number(params.width);
    const height = Number(params.height);
    if (width > 0 && height > 0) {
      args.push('-s', `${width},${height}`);
    }

    // 多段 FL2VA 或单段
    const segments = Array.isArray(params.segments) ? params.segments : [];
    const keyframes = Array.isArray(params.keyframes) ? params.keyframes.filter((k) => k?.path) : [];

    if (workflow === 'fl2va') {
      if (keyframes.length > 0) {
        for (const kf of keyframes) {
          args.push('-i', kf.path);
        }
      } else if (params.firstImage) {
        args.push('-i', params.firstImage);
        if (params.lastImage) args.push('--last-image', params.lastImage);
      } else if (params.lastImage) {
        args.push('--last-image', params.lastImage);
      }

      if (params.referenceAudio) {
        args.push('--reference-audio', params.referenceAudio);
      }

      if (keyframes.length > 2 && segments.length === keyframes.length - 1) {
        for (const seg of segments) {
          args.push('-f', String(Number(seg.frames) || 73));
        }
        const uniquePrompts = segments.map((s) => (s.prompt || '').trim()).filter(Boolean);
        if (uniquePrompts.length === segments.length) {
          for (const p of uniquePrompts) args.push('-p', p);
        } else if (params.prompt?.trim()) {
          args.push('-p', params.prompt.trim());
        }
      } else {
        if (Number(params.frames) > 0) args.push('-f', String(Number(params.frames)));
        if (params.prompt?.trim()) args.push('-p', params.prompt.trim());
      }
    } else if (workflow === 'ref2va') {
      const refs = Array.isArray(params.references) ? params.references : [];
      for (const ref of refs) {
        if (!ref?.path) continue;
        if (ref.kind === 'video') args.push('--reference-video', ref.path);
        else if (ref.kind === 'audio') args.push('--reference-audio', ref.path);
        else args.push('-i', ref.path);
      }
      if (Number(params.referenceShortEdge) > 0) {
        args.push('--reference-short-edge', String(Number(params.referenceShortEdge)));
      }
      if (Number(params.referenceVideoShortEdge) > 0) {
        args.push('--reference-video-short-edge', String(Number(params.referenceVideoShortEdge)));
      }
      if (Number(params.frames) > 0) args.push('-f', String(Number(params.frames)));
      if (params.prompt?.trim()) args.push('-p', params.prompt.trim());
    } else {
      if (Number(params.frames) > 0) args.push('-f', String(Number(params.frames)));
      if (params.prompt?.trim()) args.push('-p', params.prompt.trim());
    }

    if (params.steps !== null && params.steps !== undefined && params.steps !== '' && Number(params.steps) >= 2) {
      args.push('-l', String(Number(params.steps)));
    }
    if (params.seed !== null && params.seed !== undefined && params.seed !== '') {
      args.push('-r', String(params.seed));
    }

    const roughMode = params.roughMode ?? cfg.defaults.roughMode ?? 0;
    if (Number(roughMode) > 0) {
      args.push('--rough-mode', String(Number(roughMode)));
    }

    const kvCache = params.kvCacheMiB ?? cfg.defaults.kvCacheMiB ?? 6144;
    if (Number(kvCache) > 0 && Number(kvCache) !== 6144) {
      args.push('--kv-cache-mib', String(Number(kvCache)));
    }

    const ramBudget = params.ramBudgetMiB ?? cfg.defaults.ramBudgetMiB ?? 0;
    if (Number(ramBudget) > 0) args.push('--ram-budget', String(Number(ramBudget)));

    const vramBudget = params.vramBudgetMiB ?? cfg.defaults.vramBudgetMiB ?? 0;
    if (Number(vramBudget) > 0) args.push('--vram-budget', String(Number(vramBudget)));

    const loras = Array.isArray(params.loras) ? params.loras : [];
    for (const lora of loras) {
      if (!lora?.path) continue;
      args.push('--lora', lora.path);
      if (lora.scale !== undefined && lora.scale !== null && lora.scale !== '') {
        args.push('--lora-scale', String(lora.scale));
      }
    }

    if (estimateMemory) {
      args.push('--estimate-memory');
    }
    return args;
  }

  function parseEstimateOutput(stderr) {
    const lines = stderr.split(/\r?\n/).filter(Boolean);
    const stages = [];
    let availableRamMiB = null;
    let availableVramMiB = null;
    let budgetRamMiB = null;
    let budgetVramMiB = null;
    let minRamMiB = null;
    let minVramMiB = null;
    let exceeds = false;
    let failureMsg = '';

    for (const line of lines) {
      let m;
      if ((m = line.match(/Current availability is RAM (\d+) MiB, VRAM (\d+) MiB/))) {
        availableRamMiB = Number(m[1]);
        availableVramMiB = Number(m[2]);
      } else if ((m = line.match(/^\s+([A-Za-z0-9_.\- ]+?)\s+RAM (\d+) MiB, VRAM (\d+) MiB \((\d+) workspace, (\d+) weights\), ([^,]+), disk (\d+) MiB/))) {
        stages.push({
          name: m[1].trim(),
          ramMiB: Number(m[2]),
          vramMiB: Number(m[3]),
          workspaceMiB: Number(m[4]),
          weightsMiB: Number(m[5]),
          placement: m[6].trim(),
          diskMiB: Number(m[7]),
        });
      } else if ((m = line.match(/^Memory budget RAM (\d+) MiB, VRAM (\d+) MiB/))) {
        budgetRamMiB = Number(m[1]);
        budgetVramMiB = Number(m[2]);
      } else if ((m = line.match(/^Estimated minimum with disk paging RAM (\d+) MiB, VRAM (\d+) MiB/))) {
        minRamMiB = Number(m[1]);
        minVramMiB = Number(m[2]);
      } else if (line.includes('exceeds currently available memory')) {
        exceeds = true;
        failureMsg = line.trim();
      }
    }

    return {
      availableRamMiB,
      availableVramMiB,
      budgetRamMiB,
      budgetVramMiB,
      minRamMiB,
      minVramMiB,
      exceeds,
      failureMsg,
      stages,
      raw: stderr,
    };
  }

  async function estimateMemory(params) {
    const bin = configStore.paths.h3Binary;
    if (!existsSync(bin)) {
      throw new Error(`未找到推理引擎二进制文件：${bin}`);
    }
    const gpuSel = await vulkanManager.resolveGpuSelection(params.gpu);
    const fmt = params.outputFormat === 'mkv' ? 'mkv' : 'webm';
    const dummyOut = join(configStore.paths.outputsDir, `.estimate.${fmt}`);
    const args = buildArgs(params, dummyOut, gpuSel.gpuIndex, { estimateMemory: true });
    const env = vulkanManager.buildVulkanEnv();

    return new Promise((resolve) => {
      execFile(bin, args, { env, timeout: 60000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
        const parsed = parseEstimateOutput(stderr || '');
        resolve({
          ok: !err && !parsed.exceeds,
          gpu: gpuSel,
          command: [basename(bin), ...args].join(' '),
          error: err ? (parsed.failureMsg || lastMeaningfulLine(stderr) || err.message) : null,
          ...parsed,
        });
      });
    });
  }

  async function enqueue(params) {
    const bin = configStore.paths.h3Binary;
    if (!existsSync(bin)) {
      throw new Error(`未找到推理引擎二进制文件：${bin}`);
    }

    const gpuSel = await vulkanManager.resolveGpuSelection(params.gpu);
    if (gpuSel.gpuIndex < 0) {
      throw new Error('未检测到可用的 Vulkan 显卡，请检查显卡驱动状态');
    }

    const id = randomUUID();
    const fmt = params.outputFormat === 'mkv' ? 'mkv' : 'webm';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const outputFilename = `h3-${params.workflow || 't2va'}-${stamp}-${id.slice(0, 6)}.${fmt}`;
    const outputPath = join(configStore.paths.outputsDir, outputFilename);

    const job = {
      id,
      status: 'queued',
      workflow: params.workflow || 't2va',
      prompt: params.prompt || params.segments?.[0]?.prompt || '',
      params: { ...params },
      gpu: gpuSel,
      outputFilename,
      outputPath,
      outputSizeBytes: 0,
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      progress: {
        stage: '排队等待',
        percent: 0,
        step: 0,
        totalSteps: Number(params.steps) ? Math.max(1, Number(params.steps) - 1) : 49,
        segment: 1,
        totalSegments: params.segments?.length || 1,
        secPerIt: null,
        etaSeconds: null,
        vaeChunk: 0,
        vaeTotal: 0,
      },
      logs: [],
      error: null,
    };

    jobs.unshift(job);
    saveJobs();
    emitEvent('job-update', sanitizeJob(job));
    pumpQueue();
    return sanitizeJob(job);
  }

  function sanitizeJob(job) {
    return {
      ...job,
      outputUrl: job.status === 'completed' ? `/api/outputs/${encodeURIComponent(job.outputFilename)}` : null,
    };
  }

  function pumpQueue() {
    if (activeProc) return;
    // FIFO 执行最早排队的任务
    const next = [...jobs].reverse().find((j) => j.status === 'queued');
    if (!next) return;
    runJob(next);
  }

  function parseLogProgress(job, line) {
    let m;
    if ((m = line.match(/^loading (.+)$/))) {
      job.progress.stage = `加载模型：${basename(m[1])}`;
      if (job.progress.percent < 5) job.progress.percent = 5;
    } else if (line.startsWith('conditioning ')) {
      job.progress.stage = '文本与条件编码完成';
      if (job.progress.percent < 12) job.progress.percent = 12;
    } else if (line.startsWith('modulation bank ')) {
      job.progress.stage = '调制库就绪';
      if (job.progress.percent < 16) job.progress.percent = 16;
    } else if (line.startsWith('DiT load ')) {
      job.progress.stage = 'DiT 主干加载完成，开始去噪';
      if (job.progress.percent < 20) job.progress.percent = 20;
    } else if ((m = line.match(/^FL2VA segment (\d+)\/(\d+)/))) {
      job.progress.segment = Number(m[1]);
      job.progress.totalSegments = Number(m[2]);
      job.progress.stage = `关键帧分段 ${m[1]}/${m[2]}`;
    } else if ((m = line.match(/^DiT (\d+)\/(\d+)\s+([0-9.]+)\s*s/))) {
      const step = Number(m[1]);
      const total = Number(m[2]);
      const sec = Number(m[3]);
      job.progress.step = step;
      job.progress.totalSteps = total;
      job.progress.secPerIt = sec;
      const segIdx = Math.max(0, (job.progress.segment || 1) - 1);
      const segTotal = Math.max(1, job.progress.totalSegments || 1);
      const segFrac = (segIdx + step / Math.max(1, total)) / segTotal;
      job.progress.percent = Math.min(86, Math.round(20 + segFrac * 66));
      const remainingSteps = (segTotal - segIdx - 1) * total + (total - step);
      job.progress.etaSeconds = Math.round(remainingSteps * sec);
      job.progress.stage = `DiT 去噪 ${step}/${total}（${sec.toFixed(1)} s/步）`;
    } else if (line.startsWith('DiT total ')) {
      job.progress.stage = 'DiT 去噪完成，开始 VAE 解码';
      job.progress.percent = 88;
      job.progress.etaSeconds = null;
    } else if ((m = line.match(/^video VAE (\d+)\/(\d+)/))) {
      const c = Number(m[1]);
      const tot = Number(m[2]);
      job.progress.vaeChunk = c;
      job.progress.vaeTotal = tot;
      job.progress.percent = Math.min(98, Math.round(88 + (c / Math.max(1, tot)) * 10));
      job.progress.stage = `视频 VAE 解码 ${c}/${tot}`;
    } else if (line.startsWith('VAE and media output ')) {
      job.progress.stage = '音视频封装完成';
      job.progress.percent = 100;
      job.progress.etaSeconds = 0;
    }
  }

  async function runJob(job) {
    activeJobId = job.id;
    job.status = 'running';
    job.startedAt = new Date().toISOString();
    job.progress.stage = '初始化 Vulkan 显卡环境…';
    job.progress.percent = 2;

    const gpuSel = await vulkanManager.resolveGpuSelection(job.params.gpu);
    job.gpu = gpuSel;

    const bin = configStore.paths.h3Binary;
    const args = buildArgs(job.params, job.outputPath, gpuSel.gpuIndex);
    const env = vulkanManager.buildVulkanEnv();

    job.command = [basename(bin), ...args].join(' ');
    job.logs.push(`[H3 Studio] 显卡选择：${gpuSel.reason}`);
    job.logs.push(`[H3 Studio] 执行命令：${job.command}`);
    saveJobs();
    emitEvent('job-update', sanitizeJob(job));

    const child = spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    activeProc = child;

    const handleChunk = (buf) => {
      const text = buf.toString('utf8');
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trimEnd();
        if (!line) continue;
        job.logs.push(line);
        if (job.logs.length > MAX_LOG_LINES) job.logs.shift();
        parseLogProgress(job, line);
        emitEvent('job-log', { id: job.id, line, progress: job.progress });
      }
    };

    child.stdout.on('data', handleChunk);
    child.stderr.on('data', handleChunk);

    child.on('close', (code, signal) => {
      activeProc = null;
      activeJobId = null;
      job.finishedAt = new Date().toISOString();

      if (job.status === 'cancelling') {
        job.status = 'cancelled';
        job.progress.stage = '已取消';
        job.error = '用户取消了任务';
        try {
          if (existsSync(job.outputPath)) unlinkSync(job.outputPath);
        } catch {}
      } else if (code === 0 && existsSync(job.outputPath)) {
        job.status = 'completed';
        job.progress.percent = 100;
        job.progress.stage = '生成完成';
        job.progress.etaSeconds = 0;
        try {
          job.outputSizeBytes = statSync(job.outputPath).size;
        } catch {}
        // 写 sidecar 元数据，方便作品库离线保留参数
        try {
          writeFileSync(
            `${job.outputPath}.meta.json`,
            JSON.stringify(
              {
                id: job.id,
                workflow: job.workflow,
                prompt: job.prompt,
                params: job.params,
                gpu: job.gpu,
                createdAt: job.createdAt,
                finishedAt: job.finishedAt,
                outputFilename: job.outputFilename,
                outputSizeBytes: job.outputSizeBytes,
              },
              null,
              2,
            ) + '\n',
            'utf8',
          );
        } catch {}
      } else {
        job.status = 'failed';
        job.progress.stage = '生成失败';
        job.error =
          lastMeaningfulLine(job.logs.join('\n')) ||
          (signal ? `进程被信号终止 (${signal})` : `进程异常退出 (exit ${code})`);
      }

      saveJobs();
      emitEvent('job-update', sanitizeJob(job));
      pumpQueue();
    });

    child.on('error', (err) => {
      activeProc = null;
      activeJobId = null;
      job.status = 'failed';
      job.finishedAt = new Date().toISOString();
      job.error = err.message;
      saveJobs();
      emitEvent('job-update', sanitizeJob(job));
      pumpQueue();
    });
  }

  function cancelJob(id) {
    const job = jobs.find((j) => j.id === id);
    if (!job) throw new Error('任务不存在');
    if (job.status === 'queued') {
      job.status = 'cancelled';
      job.finishedAt = new Date().toISOString();
      job.error = '用户取消排队';
      saveJobs();
      emitEvent('job-update', sanitizeJob(job));
      return sanitizeJob(job);
    }
    if (job.status === 'running' && activeJobId === id && activeProc) {
      job.status = 'cancelling';
      job.progress.stage = '正在停止推理进程…';
      emitEvent('job-update', sanitizeJob(job));
      activeProc.kill('SIGTERM');
      const procRef = activeProc;
      setTimeout(() => {
        try {
          if (procRef.exitCode === null) procRef.kill('SIGKILL');
        } catch {}
      }, 10000);
      return sanitizeJob(job);
    }
    return sanitizeJob(job);
  }

  function deleteJob(id, deleteOutputFile = false) {
    const idx = jobs.findIndex((j) => j.id === id);
    if (idx === -1) throw new Error('任务不存在');
    const job = jobs[idx];
    if (job.status === 'running') throw new Error('运行中的任务请先取消');
    if (deleteOutputFile && job.outputPath) {
      try {
        if (existsSync(job.outputPath)) unlinkSync(job.outputPath);
        if (existsSync(`${job.outputPath}.meta.json`)) unlinkSync(`${job.outputPath}.meta.json`);
      } catch {}
    }
    jobs.splice(idx, 1);
    saveJobs();
    emitEvent('job-deleted', { id });
  }

  function stopAll() {
    if (activeProc) {
      try {
        activeProc.kill('SIGTERM');
      } catch {}
    }
  }

  return {
    list: () => jobs.map(sanitizeJob),
    get: (id) => {
      const j = jobs.find((x) => x.id === id);
      return j ? sanitizeJob(j) : null;
    },
    enqueue,
    estimateMemory,
    cancelJob,
    deleteJob,
    stopAll,
  };
}

function lastMeaningfulLine(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('[') && !l.startsWith('prompt =') && !l.startsWith('model ='));
  return lines[lines.length - 1] || '';
}
