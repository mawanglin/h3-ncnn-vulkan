import { useRef, useState } from 'react';
import {
  Download,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  Upload,
  Trash2,
  XCircle,
  Layers,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import { api, formatBytes } from '../api';
import type { HardwareState, ModelsState, StudioConfig } from '../types';

interface Props {
  models: ModelsState | null;
  hardware: HardwareState | null;
  config: StudioConfig | null;
  onRefresh: () => Promise<void>;
  onConfigSaved: (cfg: StudioConfig) => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

export function ModelsView({ models, hardware, config, onRefresh, onConfigSaved, onToast }: Props) {
  const [busyBundle, setBusyBundle] = useState<string | null>(null);
  const [uploadingLora, setUploadingLora] = useState(false);
  const loraInputRef = useRef<HTMLInputElement>(null);

  const dl = models?.download;
  const dlRunning = dl && (dl.status === 'running' || dl.status === 'listing');
  const dlPct =
    dl && dl.totalBytes > 0 ? Math.min(100, Math.round((dl.downloadedBytes / dl.totalBytes) * 100)) : 0;

  async function handleStartDownload(bundleId: string) {
    setBusyBundle(bundleId);
    try {
      await api.startDownload(bundleId);
      await onRefresh();
      onToast('已启动断点续传模型下载');
    } catch (err: any) {
      onToast(err?.message || '启动下载失败', 'err');
    } finally {
      setBusyBundle(null);
    }
  }

  async function handleDownloadLora(loraId: string) {
    setBusyBundle(`lora:${loraId}`);
    try {
      await api.downloadLora(loraId);
      await onRefresh();
      onToast('已启动断点续传 LoRA 下载');
    } catch (err: any) {
      onToast(err?.message || '启动 LoRA 下载失败', 'err');
    } finally {
      setBusyBundle(null);
    }
  }

  async function handleCancelDownload() {
    try {
      await api.cancelDownload();
      await onRefresh();
      onToast('已暂停/取消下载，已下载的分片会保留以便下次续传');
    } catch (err: any) {
      onToast(err?.message || '取消失败', 'err');
    }
  }

  async function handleSwitchModelDir(subdir: string) {
    if (!config) return;
    try {
      const next: StudioConfig = {
        ...config,
        defaults: { ...config.defaults, modelSubdir: subdir },
      };
      const res = await api.saveConfig(next);
      onConfigSaved(res.config);
      await onRefresh();
      onToast(`已切换当前模型目录为：${subdir}`);
    } catch (err: any) {
      onToast(err?.message || '切换失败', 'err');
    }
  }

  async function handleUploadLora(file: File | undefined) {
    if (!file) return;
    setUploadingLora(true);
    try {
      await api.uploadLora(file);
      await onRefresh();
      onToast(`LoRA 上传成功：${file.name}`);
    } catch (err: any) {
      onToast(err?.message || 'LoRA 上传失败', 'err');
    } finally {
      setUploadingLora(false);
      if (loraInputRef.current) loraInputRef.current.value = '';
    }
  }

  async function handleDeleteLora(name: string) {
    if (!confirm(`确定删除 LoRA 文件「${name}」吗？`)) return;
    try {
      await api.deleteLora(name);
      await onRefresh();
      onToast(`已删除 ${name}`);
    } catch (err: any) {
      onToast(err?.message || '删除失败', 'err');
    }
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* 顶部目录与空间概览 */}
      <section className="glass-card rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <FolderOpen className="w-5 h-5 text-amber-400" />
              <h2 className="text-lg font-semibold text-white">MiniMax-H3 模型仓库</h2>
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              当前模型路径：<code className="text-zinc-200 font-mono">{models?.activeModelDir || '—'}</code>
              {hardware?.system.disks.models && (
                <span className="ml-3 inline-flex items-center gap-1 text-zinc-400">
                  <HardDrive className="w-3.5 h-3.5" />
                  可用空间 <strong className="text-zinc-200">{formatBytes(hardware.system.disks.models.freeBytes)}</strong>
                </span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {models && models.availableModelDirs.length > 1 && (
              <select
                value={models.activeModelSubdir}
                onChange={(e) => handleSwitchModelDir(e.target.value)}
                className="studio-input rounded-lg px-3 py-1.5 text-xs font-mono"
                title="支持切换社区模型包（如 Sulphur-3-ncnn）"
              >
                {models.availableModelDirs.map((d) => (
                  <option key={d.name} value={d.name}>
                    目录：{d.name} {d.t2vaReady ? '✓' : ''}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-zinc-200 bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              重新扫描
            </button>
          </div>
        </div>

        {/* 工作流就绪指示 */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 mt-4">
          {[
            { key: 't2va', label: 'T2VA 文生音视频', ok: models?.workflows.t2va },
            { key: 'fl2va', label: 'FL2VA 首尾帧 / 长视频', ok: models?.workflows.fl2va },
            { key: 'ref2va', label: 'Ref2VA 多模态参考', ok: models?.workflows.ref2va },
          ].map((item) => (
            <div
              key={item.key}
              className={`rounded-xl px-4 py-3 border flex items-center justify-between ${
                item.ok
                  ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-200'
                  : 'bg-black/30 border-white/[0.07] text-zinc-400'
              }`}
            >
              <span className="text-xs font-medium">{item.label}</span>
              <span className="text-[11px] font-mono">{item.ok ? '已就绪' : '未下载'}</span>
            </div>
          ))}
        </div>

        {/* 活跃下载进度条 */}
        {dl && (
          <div className="mt-5 rounded-xl bg-black/45 border border-amber-400/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="text-xs font-medium text-white flex items-center gap-2">
                <Download className={`w-4 h-4 text-amber-400 ${dlRunning ? 'animate-bounce' : ''}`} />
                <span>{dl.bundleName}</span>
                <span className="text-zinc-500">· 来源 {dl.source}</span>
              </div>
              <div className="flex items-center gap-3 text-xs font-mono">
                {dlRunning && dl.speedBps > 0 && (
                  <span className="text-sky-300">{formatBytes(dl.speedBps)}/s</span>
                )}
                <span className="text-zinc-300">
                  {dl.completedFiles}/{dl.totalFiles} 文件 · {formatBytes(dl.downloadedBytes)} /{' '}
                  {formatBytes(dl.totalBytes)} ({dlPct}%)
                </span>
                {dlRunning && (
                  <button
                    type="button"
                    onClick={handleCancelDownload}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    暂停取消
                  </button>
                )}
              </div>
            </div>
            <div className="h-2 rounded-full bg-white/[0.07] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  dl.status === 'failed'
                    ? 'bg-rose-500'
                    : dl.status === 'completed'
                      ? 'bg-emerald-400'
                      : 'bg-gradient-to-r from-amber-500 to-sky-400'
                }`}
                style={{ width: `${dl.status === 'completed' ? 100 : Math.max(2, dlPct)}%` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-400">
              <span className="font-mono truncate">{dl.currentFile}</span>
              {dl.error && <span className="text-rose-300 ml-2 shrink-0">{dl.error}</span>}
            </div>
          </div>
        )}
      </section>

      {/* 模块化下载包卡片 */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(models?.bundles || []).map((bundle) => (
          <div key={bundle.id} className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-sm font-semibold text-white">{bundle.name}</h3>
                <span className="shrink-0 text-[11px] font-mono px-2 py-0.5 rounded-full bg-white/[0.06] text-zinc-300">
                  {bundle.approxSize}
                </span>
              </div>
              <p className="text-xs text-zinc-400 mt-2 leading-relaxed">{bundle.subtitle}</p>
            </div>
            <div className="flex items-center justify-between pt-3 border-t border-white/[0.06]">
              <div className="flex items-center gap-2 text-xs">
                {bundle.ready ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                    <CheckCircle2 className="w-4 h-4" />
                    已完整就绪
                  </span>
                ) : (
                  <span className="text-zinc-500">
                    完整性检查：{bundle.presentCount}/{bundle.totalCheckCount}
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={Boolean(dlRunning) || busyBundle === bundle.id}
                onClick={() => handleStartDownload(bundle.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer disabled:opacity-45 ${
                  bundle.ready
                    ? 'bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200'
                    : 'bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold'
                }`}
              >
                <Download className="w-3.5 h-3.5" />
                {bundle.ready ? '校验 / 补齐' : '一键下载（支持续传）'}
              </button>
            </div>
          </div>
        ))}
      </section>

      {/* 精选加速与风格 LoRA 一键下载 */}
      {models?.recommendedLoras && models.recommendedLoras.length > 0 && (
        <section className="glass-card rounded-2xl p-6 space-y-4">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <h3 className="text-base font-semibold text-white">精选加速与风格 LoRA（一键下载）</h3>
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              内置常用 2～8 步蒸馏加速 LoRA（自动保留官方文件名与目录结构，创作台选中并将步数留空即可自动提速 6～20 倍）。走镜像站断点续传，下载完成后直接出现在创作台快捷栏。
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {models.recommendedLoras.map((item) => (
              <div
                key={item.id}
                className={`rounded-xl p-4 border flex flex-col justify-between gap-3 ${
                  item.recommended
                    ? 'bg-amber-500/[0.06] border-amber-400/30'
                    : 'bg-black/30 border-white/[0.07]'
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white">{item.name}</span>
                      {item.recommended && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-medium">
                          推荐
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-zinc-400">{item.approxSize}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <span className="px-2 py-0.5 rounded-full bg-sky-500/12 border border-sky-400/25 text-sky-300 text-[10px]">
                      {item.tag}
                    </span>
                    {item.workflows.map((wf) => (
                      <span
                        key={wf}
                        className="px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400 text-[10px] font-mono"
                      >
                        {wf}
                      </span>
                    ))}
                  </div>
                  <p className="text-xs text-zinc-400 mt-2 leading-relaxed">{item.description}</p>
                </div>
                <div className="flex items-center justify-between pt-2.5 border-t border-white/[0.06]">
                  {item.installed ? (
                    <span className="inline-flex items-center gap-1 text-xs text-emerald-400 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      已下载就绪
                    </span>
                  ) : (
                    <span className="text-[11px] text-zinc-500">未下载</span>
                  )}
                  <button
                    type="button"
                    disabled={Boolean(dlRunning) || busyBundle === `lora:${item.id}`}
                    onClick={() => handleDownloadLora(item.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer disabled:opacity-45 ${
                      item.installed
                        ? 'bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200'
                        : 'bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold'
                    }`}
                  >
                    <Download className="w-3.5 h-3.5" />
                    {item.installed ? '校验 / 重下' : '一键下载'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* LoRA 适配器管理 */}
      <section className="glass-card rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400" />
              <h3 className="text-base font-semibold text-white">LoRA 适配器库</h3>
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              支持 <code>pi-H3</code>、<code>Pika Flex Turbo</code>、<code>Larry H3 Turbo</code>、<code>360 Orbit</code> 等 <code>.safetensors</code> 适配器（保留原文件名可自动识别采样预设）。也可直接放入共享文件夹 <code>loras/</code> 目录。
            </p>
          </div>
          <div>
            <input
              ref={loraInputRef}
              type="file"
              accept=".safetensors"
              className="hidden"
              onChange={(e) => handleUploadLora(e.target.files?.[0])}
            />
            <button
              type="button"
              disabled={uploadingLora}
              onClick={() => loraInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.07] hover:bg-white/[0.12] text-zinc-100 border border-white/[0.1] cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploadingLora ? '上传中…' : '上传 .safetensors'}
            </button>
          </div>
        </div>

        {!models?.loras.length ? (
          <div className="rounded-xl border border-dashed border-white/[0.1] py-8 text-center text-xs text-zinc-500">
            尚未添加任何 LoRA 适配器。上传或复制到共享文件夹 <code>loras/</code> 后即可在创作台自由组合。
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-black/25">
            {models.loras.map((lora) => (
              <div key={lora.id} className="px-4 py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-mono text-zinc-100 truncate">{lora.name}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5 flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-amber-300/90">
                      <Sparkles className="w-3 h-3" />
                      {lora.presetHint}
                    </span>
                    <span>· {formatBytes(lora.sizeBytes)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteLora(lora.name)}
                  className="p-2 rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-rose-500/10 transition cursor-pointer"
                  title="删除"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
