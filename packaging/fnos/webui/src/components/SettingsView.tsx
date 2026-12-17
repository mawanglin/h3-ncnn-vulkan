import { useEffect, useState } from 'react';
import {
  Cpu,
  RefreshCw,
  CheckCircle2,
  Sparkles,
  Pin,
  HardDrive,
  Globe,
  Terminal,
  Save,
  Trash2,
  Shield,
  Sliders,
  AlertTriangle,
} from 'lucide-react';
import { api, formatBytes } from '../api';
import type { GpuDevice, HardwareState, StudioConfig } from '../types';
import { VendorPill } from './GpuBadge';

interface Props {
  hardware: HardwareState | null;
  config: StudioConfig | null;
  onRefreshHardware: (force?: boolean) => Promise<void>;
  onConfigSaved: (cfg: StudioConfig) => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

export function SettingsView({ hardware, config, onRefreshHardware, onConfigSaved, onToast }: Props) {
  const [draft, setDraft] = useState<StudioConfig | null>(config);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [clearingTmp, setClearingTmp] = useState(false);
  const [showDiag, setShowDiag] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [logsPath, setLogsPath] = useState('');
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    if (config) setDraft(structuredClone(config));
  }, [config]);

  async function handleRefreshGpu() {
    setRefreshing(true);
    try {
      await onRefreshHardware(true);
      onToast('已重新扫描本机 Vulkan 显卡');
    } catch (err: any) {
      onToast(err?.message || '扫描失败', 'err');
    } finally {
      setRefreshing(false);
    }
  }

  async function handleSave(nextDraft?: StudioConfig) {
    const target = nextDraft || draft;
    if (!target) return;
    setSaving(true);
    try {
      const res = await api.saveConfig(target);
      onConfigSaved(res.config);
      await onRefreshHardware(false);
      onToast('设置已保存并立即生效');
    } catch (err: any) {
      onToast(err?.message || '保存失败', 'err');
    } finally {
      setSaving(false);
    }
  }

  function selectAutoGpu() {
    if (!draft) return;
    const next: StudioConfig = {
      ...draft,
      gpu: { ...draft.gpu, mode: 'auto' },
    };
    setDraft(next);
    handleSave(next);
  }

  function selectPinnedGpu(gpu: GpuDevice) {
    if (!draft) return;
    const next: StudioConfig = {
      ...draft,
      gpu: {
        mode: 'pinned',
        pinnedIndex: gpu.index,
        pinnedName: gpu.name,
        pinnedUuid: gpu.deviceUUID || '',
      },
    };
    setDraft(next);
    handleSave(next);
  }

  async function handleClearTmp() {
    setClearingTmp(true);
    try {
      const res = await api.clearTmp();
      await onRefreshHardware(false);
      onToast(`已清理权重分页缓存，释放 ${formatBytes(res.freedBytes)}`);
    } catch (err: any) {
      onToast(err?.message || '清理失败', 'err');
    } finally {
      setClearingTmp(false);
    }
  }

  async function loadServiceLogs() {
    setLoadingLogs(true);
    try {
      const res = await api.logs();
      setLogs(res.lines);
      setLogsPath(res.path);
    } catch (err: any) {
      onToast(err?.message || '读取日志失败', 'err');
    } finally {
      setLoadingLogs(false);
    }
  }

  const gpus = hardware?.vulkan.gpus || [];
  const activeSel = hardware?.activeSelection;

  if (!draft) return null;

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* 显卡管理（自动选择 vs 指定本机显卡） */}
      <section className="glass-card rounded-2xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
          <div>
            <div className="flex items-center gap-2.5">
              <Cpu className="w-5 h-5 text-amber-400" />
              <h2 className="text-lg font-semibold text-white">Vulkan 显卡调度策略</h2>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/12 border border-amber-400/25 text-amber-300">
                全显卡一包通吃 · NVIDIA / AMD / Intel
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-1.5">
              内置 Debian 12 Mesa 25.x（RADV / ANV）与 Khronos Vulkan Loader，并自动桥接宿主机 NVIDIA 驱动。可设为自动选卡或固定某张显卡，创作台单次任务亦可临时切换。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowDiag((v) => !v)}
              className="px-3 py-1.5 rounded-lg text-xs text-zinc-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] transition cursor-pointer"
            >
              {showDiag ? '收起诊断' : 'Vulkan 诊断'}
            </button>
            <button
              onClick={handleRefreshGpu}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-100 bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              刷新显卡
            </button>
          </div>
        </div>

        {/* 模式切换卡片 */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-5">
          <button
            type="button"
            onClick={selectAutoGpu}
            className={`text-left rounded-xl p-4 border transition cursor-pointer ${
              draft.gpu.mode === 'auto'
                ? 'bg-amber-500/10 border-amber-400/45 shadow-lg shadow-amber-500/5'
                : 'bg-white/[0.02] border-white/[0.07] hover:border-white/[0.15]'
            }`}
          >
            <div className="flex items-center justify-between mb-1.5">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-white">
                <Sparkles className="w-4 h-4 text-amber-400" />
                自动选择显卡（推荐）
              </span>
              {draft.gpu.mode === 'auto' && <CheckCircle2 className="w-4 h-4 text-amber-400" />}
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              优先使用独立显卡，若无独显则自动使用核显。
              {hardware?.vulkan.autoIndex !== undefined && hardware.vulkan.autoIndex >= 0 && (
                <span className="block text-amber-300/90 mt-1">
                  当前自动将选中：GPU #{hardware.vulkan.autoIndex}{' '}
                  {gpus.find((g) => g.index === hardware.vulkan.autoIndex)?.name || ''}
                </span>
              )}
            </p>
          </button>

          <div
            className={`rounded-xl p-4 border transition ${
              draft.gpu.mode === 'pinned'
                ? 'bg-sky-500/10 border-sky-400/45 shadow-lg shadow-sky-500/5'
                : 'bg-white/[0.02] border-white/[0.07]'
            }`}
          >
            <div className="flex items-center justify-between mb-1.5">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-white">
                <Pin className="w-4 h-4 text-sky-400" />
                指定机器上的某款显卡
              </span>
              {draft.gpu.mode === 'pinned' && <CheckCircle2 className="w-4 h-4 text-sky-400" />}
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              点击下方任意一张检测到的显卡卡片即可锁定使用它（同时记录设备 UUID 与型号，防止重启后顺序变化选错卡）。
              {draft.gpu.mode === 'pinned' && (
                <span className="block text-sky-300 mt-1">
                  当前已锁定：{activeSel?.reason || `GPU #${draft.gpu.pinnedIndex} ${draft.gpu.pinnedName}`}
                </span>
              )}
            </p>
          </div>
        </div>

        {/* 检测到的显卡卡片列表 */}
        {gpus.length === 0 ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-start gap-3 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <div>
              <p className="font-medium">当前未检测到可用的 Vulkan 显卡</p>
              <p className="text-amber-200/80 mt-1">
                若使用 NVIDIA 显卡，请确认已在飞牛应用中心安装并启用官方 NVIDIA 驱动；若使用 AMD / Intel 显卡，请确认设备节点 <code>/dev/dri/renderD*</code> 存在且应用具有 <code>video</code>/<code>render</code> 组权限。
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {gpus.map((gpu) => {
              const isPinnedThis =
                draft.gpu.mode === 'pinned' && activeSel?.gpu?.index === gpu.index;
              const isAutoThis = draft.gpu.mode === 'auto' && hardware?.vulkan.autoIndex === gpu.index;
              const vramUsedPct =
                gpu.vramTotalBytes > 0
                  ? Math.min(100, Math.round((gpu.vramUsageBytes / gpu.vramTotalBytes) * 100))
                  : 0;

              return (
                <div
                  key={gpu.index}
                  onClick={() => selectPinnedGpu(gpu)}
                  className={`group rounded-xl p-4 border transition cursor-pointer ${
                    isPinnedThis
                      ? 'bg-sky-500/[0.09] border-sky-400/50'
                      : isAutoThis
                        ? 'bg-amber-500/[0.06] border-amber-400/30 hover:border-sky-400/40'
                        : 'bg-black/30 border-white/[0.07] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-white/[0.07] text-zinc-200">
                          GPU #{gpu.index}
                        </span>
                        <VendorPill vendorId={gpu.vendorId} label={gpu.vendorLabel} />
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/[0.05] text-zinc-300">
                          {gpu.typeLabel}
                        </span>
                        {isPinnedThis && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 font-medium">
                            已指定
                          </span>
                        )}
                        {isAutoThis && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-medium">
                            自动首选
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-semibold text-white truncate" title={gpu.name}>
                        {gpu.name}
                      </h3>
                      <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                        {gpu.driverInfo || gpu.driverName || 'Vulkan ICD'} · API {gpu.apiVersion || '—'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        selectPinnedGpu(gpu);
                      }}
                      className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                        isPinnedThis
                          ? 'bg-sky-500 text-zinc-950'
                          : 'bg-white/[0.06] text-zinc-200 group-hover:bg-sky-500/20 group-hover:text-sky-200'
                      }`}
                    >
                      {isPinnedThis ? '使用中' : '指定此卡'}
                    </button>
                  </div>

                  {/* 显存容量条 */}
                  <div className="mt-4 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-zinc-400">
                        {gpu.vramTotalBytes > 0 ? '独立显存 (DEVICE_LOCAL)' : '共享系统内存'}
                      </span>
                      <span className="text-zinc-200 font-mono">
                        {gpu.vramTotalBytes > 0
                          ? `${formatBytes(gpu.vramTotalBytes)}（可用预算 ${formatBytes(gpu.vramBudgetBytes)}）`
                          : formatBytes(gpu.sharedTotalBytes)}
                      </span>
                    </div>
                    {gpu.vramTotalBytes > 0 && (
                      <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-sky-400 to-amber-400 transition-all"
                          style={{ width: `${Math.max(4, vramUsedPct)}%` }}
                        />
                      </div>
                    )}
                  </div>

                  {/* 能力标签 */}
                  <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] font-mono">
                    {gpu.features.bfloat16 && (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/12 border border-emerald-400/25 text-emerald-300">
                        BF16
                      </span>
                    )}
                    {gpu.features.cooperativeMatrix && (
                      <span className="px-2 py-0.5 rounded bg-violet-500/12 border border-violet-400/25 text-violet-300">
                        CoopMat
                        {gpu.ncnn?.fp16CoopMat && gpu.ncnn.fp16CoopMat !== '0'
                          ? ` ${gpu.ncnn.fp16CoopMat}`
                          : ''}
                      </span>
                    )}
                    {gpu.ncnn?.rScore !== undefined && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.05] text-zinc-300">
                        ncnn r-score {gpu.ncnn.rScore}
                      </span>
                    )}
                    {gpu.ncnn?.rebar && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.05] text-zinc-300">ReBAR</span>
                    )}
                    {gpu.ncnn?.subgroupSize && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.05] text-zinc-400">
                        wave{gpu.ncnn.subgroupSize}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 诊断详情 */}
        {showDiag && hardware?.vulkan.diagnostics && (
          <div className="mt-4 rounded-xl bg-black/50 border border-white/[0.08] p-4 font-mono text-[11px] text-zinc-300 space-y-2 overflow-x-auto">
            <div>
              <span className="text-zinc-500">VK_DRIVER_FILES: </span>
              {hardware.vulkan.diagnostics.driverFiles || '(未设置，使用系统默认)'}
            </div>
            <div>
              <span className="text-zinc-500">宿主机 NVIDIA 驱动链接目录: </span>
              {hardware.vulkan.diagnostics.hostLibsPresent ? '已挂载' : '未检测到宿主机 NVIDIA 库'}
            </div>
            {hardware.vulkan.diagnostics.ncnnProbeLines.length > 0 && (
              <div>
                <div className="text-zinc-500 mb-1">ncnn Vulkan 设备探测输出:</div>
                <pre className="text-zinc-300 whitespace-pre-wrap">
                  {hardware.vulkan.diagnostics.ncnnProbeLines.join('\n')}
                </pre>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 默认推理参数 & 存储与下载源 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="glass-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-amber-400" />
            <h3 className="text-base font-semibold text-white">默认推理与内存预算</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">默认 RAM 预算 (MiB，0=自动)</label>
              <input
                type="number"
                min={0}
                step={512}
                value={draft.defaults.ramBudgetMiB}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    defaults: { ...draft.defaults, ramBudgetMiB: Number(e.target.value) || 0 },
                  })
                }
                className="studio-input w-full rounded-lg px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">默认 VRAM 预算 (MiB，0=自动)</label>
              <input
                type="number"
                min={0}
                step={512}
                value={draft.defaults.vramBudgetMiB}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    defaults: { ...draft.defaults, vramBudgetMiB: Number(e.target.value) || 0 },
                  })
                }
                className="studio-input w-full rounded-lg px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">默认 Rough K/V 复用模式</label>
              <select
                value={draft.defaults.roughMode}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    defaults: { ...draft.defaults, roughMode: Number(e.target.value) },
                  })
                }
                className="studio-input w-full rounded-lg px-3 py-2 text-sm"
              >
                <option value={0}>0 · 精确模式（最高画质）</option>
                <option value={1}>1 · 交替复用文本 K/V</option>
                <option value={2}>2 · 交替复用文本与参考 K/V（推荐提速）</option>
                <option value={3}>3 · 冻结全部参考 K/V（最快）</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">KV Cache 上限 (MiB)</label>
              <input
                type="number"
                min={512}
                step={512}
                value={draft.defaults.kvCacheMiB}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    defaults: { ...draft.defaults, kvCacheMiB: Number(e.target.value) || 6144 },
                  })
                }
                className="studio-input w-full rounded-lg px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">默认输出封装格式</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(['webm', 'mkv'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setDraft({ ...draft, defaults: { ...draft.defaults, outputFormat: fmt } })}
                  className={`rounded-lg px-3 py-2 text-xs font-medium border transition cursor-pointer ${
                    draft.defaults.outputFormat === fmt
                      ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                      : 'bg-black/30 border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {fmt === 'webm' ? '.webm（VP9 + Opus，体积小、浏览器直播）' : '.mkv（无损 VP9 RGB 4:4:4 + PCM）'}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="glass-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-sky-400" />
            <h3 className="text-base font-semibold text-white">模型下载源与磁盘分页目录</h3>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">模型下载源</label>
            <select
              value={draft.download.source}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  download: {
                    ...draft.download,
                    source: e.target.value as StudioConfig['download']['source'],
                  },
                })
              }
              className="studio-input w-full rounded-lg px-3 py-2 text-sm"
            >
              <option value="hf-mirror">Hugging Face 镜像站 hf-mirror.com（推荐，国内直连）</option>
              <option value="modelscope">ModelScope 魔搭社区（国内直连）</option>
              <option value="huggingface">Hugging Face 官方站 huggingface.co</option>
              <option value="custom">自定义镜像站</option>
            </select>
          </div>

          {draft.download.source === 'custom' && (
            <div>
              <label className="block text-xs text-zinc-400 mb-1">自定义镜像地址</label>
              <input
                type="url"
                value={draft.download.hfEndpoint}
                onChange={(e) =>
                  setDraft({ ...draft, download: { ...draft.download, hfEndpoint: e.target.value } })
                }
                placeholder="https://hf-mirror.com"
                className="studio-input w-full rounded-lg px-3 py-2 text-sm font-mono"
              />
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-zinc-400">权重磁盘分页缓存目录（H3_WEIGHT_TMPDIR）</label>
              <button
                type="button"
                onClick={handleClearTmp}
                disabled={clearingTmp}
                className="inline-flex items-center gap-1 text-[11px] text-rose-300 hover:text-rose-200 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                {clearingTmp ? '清理中…' : '清理临时缓存'}
              </button>
            </div>
            <input
              type="text"
              value={draft.storage.weightTmpDir}
              onChange={(e) =>
                setDraft({ ...draft, storage: { ...draft.storage, weightTmpDir: e.target.value } })
              }
              className="studio-input w-full rounded-lg px-3 py-2 text-xs font-mono"
            />
            {hardware?.system.disks.weightTmp && (
              <p className="text-[11px] text-zinc-500 mt-1 flex items-center gap-1.5">
                <HardDrive className="w-3 h-3" />
                所在分区剩余 {formatBytes(hardware.system.disks.weightTmp.freeBytes)}（建议保留 40 GiB 以上用于大权重分页）
              </p>
            )}
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[11px] text-zinc-500 inline-flex flex-wrap items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-emerald-400/80" />
              版本 {hardware?.runtime.appVersion || 'dev'} ·{' '}
              {hardware?.runtime.gatewayEnabled ? '飞牛网关已启用' : '直连模式'} ·{' '}
              {hardware?.runtime.httpsEnabled ? '直连 HTTPS' : '直连 HTTP'}
            </div>
            <button
              type="button"
              onClick={() => handleSave()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs transition cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? '保存中…' : '保存全部设置'}
            </button>
          </div>
        </section>
      </div>

      {/* 系统运行日志 */}
      <section className="glass-card rounded-2xl p-6">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-zinc-400" />
            <h3 className="text-sm font-semibold text-white">应用服务日志</h3>
            {logsPath && <span className="text-[11px] font-mono text-zinc-500">{logsPath}</span>}
          </div>
          <button
            type="button"
            onClick={loadServiceLogs}
            disabled={loadingLogs}
            className="px-3 py-1.5 rounded-lg text-xs text-zinc-200 bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] cursor-pointer"
          >
            {loadingLogs ? '读取中…' : logs.length ? '刷新日志' : '查看最近日志'}
          </button>
        </div>
        {logs.length > 0 && (
          <pre className="rounded-xl bg-black/60 border border-white/[0.07] p-4 text-[11px] font-mono text-zinc-300 max-h-72 overflow-auto whitespace-pre-wrap">
            {logs.join('\n')}
          </pre>
        )}
      </section>
    </div>
  );
}
