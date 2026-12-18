import { useRef, useState } from 'react';
import {
  Sparkles,
  Film,
  Image as ImageIcon,
  Music,
  Video,
  Plus,
  X,
  Dices,
  Calculator,
  Play,
  Square,
  Download,
  ChevronDown,
  ChevronUp,
  Cpu,
  Terminal,
  AlertCircle,
  CheckCircle2,
  Wand2,
  Layers,
} from 'lucide-react';
import { api, apiUrl, formatBytes, formatDuration, roundH3Frames } from '../api';
import type {
  GenerationParams,
  HardwareState,
  JobItem,
  MemoryEstimate,
  ModelsState,
  UploadedMedia,
  WorkflowType,
} from '../types';
import { VendorPill } from './GpuBadge';

interface Props {
  params: GenerationParams;
  onChange: (next: GenerationParams) => void;
  hardware: HardwareState | null;
  models: ModelsState | null;
  jobs: JobItem[];
  onJobCreated: (job: JobItem) => void;
  onCancelJob: (id: string) => Promise<void>;
  onNavigate: (tab: 'studio' | 'queue' | 'gallery' | 'models' | 'settings') => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

const DURATION_PRESETS = [
  { label: '2.3s', frames: 56 },
  { label: '5.2s', frames: 124 },
  { label: '8.0s', frames: 192 },
  { label: '10.1s', frames: 243 },
  { label: '14.4s', frames: 345 },
];

const RES_PRESETS = [
  { label: '640×352 · 快速预览', w: 640, h: 352 },
  { label: '832×480 · 标清 16:9', w: 832, h: 480 },
  { label: '768×768 · 方形', w: 768, h: 768 },
  { label: '1280×736 · 高清 16:9', w: 1280, h: 736 },
  { label: '1024×1024 · 高清方形', w: 1024, h: 1024 },
  { label: '1920×1088 · 全高清', w: 1920, h: 1088 },
];

const PROMPT_TEMPLATES = [
  {
    name: '雨夜电车（官方电影结构）',
    workflow: 't2va' as WorkflowType,
    prompt: `integrated_multimodal_description: [Shot 1] A cinematic night street in light rain, viewed from beside a quiet tram stop at pavement height. A cream-and-teal vintage tram enters slowly from the left, its warm windows reflected in the puddles. It rings one clear bell as it passes the foreground streetlamp and eases toward the stop. [Shot 2] At 00:04.000 the camera cuts to a close-up of the near wheel and its reflection. The wheel rolls steadily for a moment, then comes to a complete stop as the brakes hiss. Droplets continue falling into the puddle as the camera holds.
overall_soundscape: Steady light rain and a low rail rumble. One distinct bell as the tram passes the streetlamp, then a brief brake hiss timed to the wheel stopping. The rumble fades and the rain remains.
non_diegetic_music: None.`,
  },
  {
    name: '日光红陶茶壶（轻量快测）',
    workflow: 't2va' as WorkflowType,
    prompt:
      'A red ceramic teapot slowly rotates on a pale oak table in soft morning daylight, gentle steam rising from the spout, warm acoustic room tone.',
  },
  {
    name: '结构化空模板（镜头+声景）',
    workflow: 't2va' as WorkflowType,
    prompt: `integrated_multimodal_description: [Shot 1] 画面主体、景别、光影与镜头运动描述……
overall_soundscape: 环境音、动作音效与对话声景描述……
non_diegetic_music: None.`,
  },
];

export function StudioView({
  params,
  onChange,
  hardware,
  models,
  jobs,
  onJobCreated,
  onCancelJob,
  onNavigate,
  onToast,
}: Props) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showLogs, setShowLogs] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [estimating, setEstimating] = useState(false);
  const [estimate, setEstimate] = useState<MemoryEstimate | null>(null);
  const [uploading, setUploading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadPurposeRef = useRef<'keyframe' | 'ref-image' | 'ref-video' | 'ref-audio' | 'fl2va-audio'>('keyframe');

  const activeJob = jobs.find((j) => j.status === 'running' || j.status === 'cancelling') || null;
  const latestCompleted = jobs.find((j) => j.status === 'completed' && j.outputUrl) || null;
  const gpus = hardware?.vulkan.gpus || [];
  const workflowReady = models?.workflows?.[params.workflow] ?? false;

  function triggerUpload(purpose: typeof uploadPurposeRef.current, accept: string) {
    uploadPurposeRef.current = purpose;
    if (fileInputRef.current) {
      fileInputRef.current.accept = accept;
      fileInputRef.current.click();
    }
  }

  async function handleFileSelected(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const uploaded: UploadedMedia = await api.uploadMedia(file);
      const purpose = uploadPurposeRef.current;
      if (purpose === 'keyframe') {
        const nextKfs = [...(params.keyframes || []), uploaded];
        const nextSegs =
          nextKfs.length > 2
            ? Array.from({ length: nextKfs.length - 1 }, (_, i) => params.segments?.[i] || { frames: 73, prompt: '' })
            : [];
        onChange({ ...params, keyframes: nextKfs, segments: nextSegs });
      } else if (purpose === 'fl2va-audio') {
        onChange({ ...params, referenceAudio: uploaded.path, referenceAudioName: uploaded.originalName });
      } else {
        const kind = purpose === 'ref-video' ? 'video' : purpose === 'ref-audio' ? 'audio' : 'image';
        const nextRefs = [...(params.references || []), { ...uploaded, kind } as UploadedMedia & { kind: 'image' | 'video' | 'audio' }];
        onChange({ ...params, references: nextRefs });
      }
      onToast(`已上传素材：${uploaded.originalName}`);
    } catch (err: any) {
      onToast(err?.message || '上传失败', 'err');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function removeKeyframe(idx: number) {
    const nextKfs = (params.keyframes || []).filter((_, i) => i !== idx);
    const nextSegs =
      nextKfs.length > 2
        ? Array.from({ length: nextKfs.length - 1 }, (_, i) => params.segments?.[i] || { frames: 73, prompt: '' })
        : [];
    onChange({ ...params, keyframes: nextKfs, segments: nextSegs });
  }

  function removeReference(idx: number) {
    onChange({ ...params, references: (params.references || []).filter((_, i) => i !== idx) });
  }

  function insertTag(tag: string) {
    const sep = params.prompt && !params.prompt.endsWith(' ') ? ' ' : '';
    onChange({ ...params, prompt: `${params.prompt}${sep}${tag}` });
  }

  function isSpeedLora(name: string) {
    const lower = name.toLowerCase();
    return lower.includes('turbo') || lower.includes('pi_h3') || lower.includes('pi-h3');
  }

  function addLora(path: string, name: string) {
    if ((params.loras || []).some((l) => l.path === path)) return;
    const nextLoras = [...(params.loras || []), { path, name, scale: 1.0 }];
    const shouldAutoSteps = isSpeedLora(name) && params.steps === 50;
    onChange({
      ...params,
      loras: nextLoras,
      ...(shouldAutoSteps ? { steps: null } : {}),
    });
    if (shouldAutoSteps) {
      onToast(`已启用加速 LoRA「${name}」，步数已切换为自动预设`);
    }
  }

  function toggleQuickLora(path: string, name: string) {
    const exists = (params.loras || []).some((l) => l.path === path);
    if (exists) {
      onChange({ ...params, loras: (params.loras || []).filter((l) => l.path !== path) });
    } else {
      addLora(path, name);
    }
  }

  async function handleEstimate() {
    setEstimating(true);
    try {
      const res = await api.estimate(params);
      setEstimate(res);
      if (!res.ok) {
        onToast(res.error || '当前配置超出可用内存/显存', 'err');
      } else {
        onToast('显存与内存估算完成');
      }
    } catch (err: any) {
      onToast(err?.message || '估算失败', 'err');
    } finally {
      setEstimating(false);
    }
  }

  async function handleGenerate() {
    if (!params.prompt.trim() && !(params.segments?.some((s) => s.prompt.trim()))) {
      onToast('请先输入提示词', 'err');
      return;
    }
    setSubmitting(true);
    try {
      const { job } = await api.enqueueJob(params);
      onJobCreated(job);
      setEstimate(null);
      onToast('已加入生成队列');
    } catch (err: any) {
      onToast(err?.message || '提交失败', 'err');
    } finally {
      setSubmitting(false);
    }
  }

  const roundedFrames = roundH3Frames(params.frames);
  const durationSec = (roundedFrames / 24).toFixed(2);

  // 为 Ref2VA 计算每类参考的独立编号（与 README 规则一致）
  let picCount = 0;
  let vidCount = 0;
  let audCount = 0;
  const indexedRefs = (params.references || []).map((r) => {
    const label =
      r.kind === 'image'
        ? `<Picture ${++picCount}>`
        : r.kind === 'video'
          ? `<Video ${++vidCount}>`
          : `<Audio ${++audCount}>`;
    return { ...r, label };
  });

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={(e) => handleFileSelected(e.target.files?.[0])}
      />

      {/* 左侧：创作控制面板 */}
      <div className="xl:col-span-5 space-y-4">
        {/* 模型未就绪提醒 */}
        {models && !workflowReady && (
          <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-amber-100">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">当前工作流（{params.workflow.toUpperCase()}）所需模型尚未就绪</p>
                <p className="text-amber-200/80 mt-0.5">
                  请先前往「模型中心」下载对应模型包，或将已有模型复制到共享目录。
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('models')}
              className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-400 text-zinc-950 font-semibold text-xs hover:bg-amber-300 cursor-pointer"
            >
              前往下载
            </button>
          </div>
        )}

        <div className="glass-card rounded-2xl p-5 space-y-5">
          {/* 工作流切换 */}
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-black/45 border border-white/[0.06]">
            {[
              { id: 't2va' as WorkflowType, title: '文生音视频', sub: 'T2VA' },
              { id: 'fl2va' as WorkflowType, title: '首尾/关键帧', sub: 'FL2VA' },
              { id: 'ref2va' as WorkflowType, title: '多模态参考', sub: 'Ref2VA' },
            ].map((wf) => (
              <button
                key={wf.id}
                type="button"
                onClick={() => onChange({ ...params, workflow: wf.id })}
                className={`rounded-lg py-2 px-2 text-center transition cursor-pointer ${
                  params.workflow === wf.id
                    ? 'bg-gradient-to-b from-amber-500/20 to-amber-500/10 border border-amber-400/40 text-amber-200 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                <div className="text-xs font-semibold">{wf.title}</div>
                <div className="text-[10px] font-mono opacity-75 mt-0.5">{wf.sub}</div>
              </button>
            ))}
          </div>

          {/* FL2VA 关键帧素材区 */}
          {params.workflow === 'fl2va' && (
            <div className="space-y-3 rounded-xl bg-black/30 border border-white/[0.06] p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-200">
                  关键帧图像（支持首帧、首尾帧，或 3+ 关键帧多段拼接）
                </span>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => triggerUpload('keyframe', '.png,.jpg,.jpeg,.webp')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 border border-amber-400/30 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  添加关键帧
                </button>
              </div>
              {!(params.keyframes || []).length ? (
                <button
                  type="button"
                  onClick={() => triggerUpload('keyframe', '.png,.jpg,.jpeg,.webp')}
                  className="w-full py-5 rounded-xl border border-dashed border-white/[0.12] hover:border-amber-400/40 text-xs text-zinc-400 hover:text-zinc-200 flex flex-col items-center gap-1.5 transition cursor-pointer"
                >
                  <ImageIcon className="w-5 h-5 text-zinc-500" />
                  <span>点击上传首帧 / 尾帧图片（PNG / JPEG / WebP）</span>
                </button>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(params.keyframes || []).map((kf, idx) => (
                    <div key={kf.savedName + idx} className="relative group rounded-lg overflow-hidden border border-white/10 bg-black">
                      <img src={apiUrl(kf.url)} alt={kf.originalName} className="w-full h-24 sm:h-20 object-cover" />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-1.5 py-1 text-[10px] text-zinc-200 truncate">
                        {idx === 0 ? '首帧' : idx === (params.keyframes?.length || 1) - 1 ? '尾帧' : `关键帧 ${idx + 1}`}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeKeyframe(idx)}
                        className="absolute top-1.5 right-1.5 p-1.5 sm:p-1 rounded-md bg-black/80 text-zinc-200 hover:text-rose-300 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition cursor-pointer"
                        aria-label="删除关键帧"
                      >
                        <X className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* 可选实验性音频参考 */}
              <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-[11px]">
                <span className="text-zinc-400">
                  可选参考音频（提示词用 <code>&lt;Audio 1&gt;</code>）：
                  {params.referenceAudioName && <strong className="text-sky-300 ml-1">{params.referenceAudioName}</strong>}
                </span>
                {params.referenceAudio ? (
                  <button
                    type="button"
                    onClick={() => onChange({ ...params, referenceAudio: undefined, referenceAudioName: undefined })}
                    className="text-rose-300 hover:text-rose-200 cursor-pointer"
                  >
                    移除
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => triggerUpload('fl2va-audio', '.wav,.webm,.mkv')}
                    className="text-sky-300 hover:text-sky-200 cursor-pointer"
                  >
                    + 上传音频
                  </button>
                )}
              </div>

              {/* 多段关键帧每段帧数 */}
              {(params.keyframes?.length || 0) > 2 && params.segments && (
                <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                  <div className="text-[11px] text-amber-300">多段拼接设置（共 {params.segments.length} 段）：</div>
                  {params.segments.map((seg, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <span className="col-span-2 text-[11px] font-mono text-zinc-400">段 {idx + 1}</span>
                      <input
                        type="number"
                        min={22}
                        max={345}
                        value={seg.frames}
                        onChange={(e) => {
                          const next = [...(params.segments || [])];
                          next[idx] = { ...seg, frames: Number(e.target.value) || 73 };
                          onChange({ ...params, segments: next });
                        }}
                        className="col-span-3 studio-input rounded-lg px-2 py-1 text-xs font-mono"
                        placeholder="帧数"
                      />
                      <input
                        type="text"
                        value={seg.prompt}
                        onChange={(e) => {
                          const next = [...(params.segments || [])];
                          next[idx] = { ...seg, prompt: e.target.value };
                          onChange({ ...params, segments: next });
                        }}
                        className="col-span-7 studio-input rounded-lg px-2.5 py-1 text-xs"
                        placeholder="留空则共用下方主提示词"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Ref2VA 多模态参考区 */}
          {params.workflow === 'ref2va' && (
            <div className="space-y-3 rounded-xl bg-black/30 border border-white/[0.06] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-200">多模态参考（最多 9 图 / 3 视频 / 3 音频）</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => triggerUpload('ref-image', '.png,.jpg,.jpeg,.webp')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
                  >
                    <ImageIcon className="w-3 h-3 text-amber-400" />图
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => triggerUpload('ref-video', '.webm,.mkv')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
                  >
                    <Video className="w-3 h-3 text-sky-400" />视频
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => triggerUpload('ref-audio', '.wav,.webm,.mkv')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
                  >
                    <Music className="w-3 h-3 text-emerald-400" />音频
                  </button>
                </div>
              </div>

              {indexedRefs.length === 0 ? (
                <p className="text-[11px] text-zinc-500 py-3 text-center">
                  添加参考图片、视频或音频后，点击标签即可一键插入提示词（如 <code>&lt;Picture 1&gt;</code>）。
                </p>
              ) : (
                <div className="space-y-1.5">
                  {indexedRefs.map((ref, idx) => (
                    <div
                      key={ref.savedName + idx}
                      className="flex items-center justify-between gap-2 rounded-lg bg-black/40 border border-white/[0.07] px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() => insertTag(ref.label)}
                          className="shrink-0 font-mono text-[11px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/30 hover:bg-amber-500/25 cursor-pointer"
                          title="点击插入到提示词"
                        >
                          {ref.label}
                        </button>
                        <span className="text-xs text-zinc-300 truncate">{ref.originalName}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeReference(idx)}
                        className="text-zinc-500 hover:text-rose-300 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 提示词编辑 */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-medium text-zinc-200">画面与声景提示词</label>
              <div className="flex flex-wrap items-center gap-1">
                {PROMPT_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.name}
                    type="button"
                    onClick={() => onChange({ ...params, prompt: tpl.prompt })}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 transition cursor-pointer"
                  >
                    <Wand2 className="w-2.5 h-2.5 text-amber-400" />
                    {tpl.name.split('（')[0]}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={5}
              value={params.prompt}
              onChange={(e) => onChange({ ...params, prompt: e.target.value })}
              placeholder="描述镜头画面、人物动作、光影以及同步生成的环境音、人声对话（支持中英文）…"
              className="studio-input w-full rounded-xl px-3.5 py-2.5 text-sm leading-relaxed resize-y"
            />
          </div>

          {/* 分辨率 & 帧数 */}
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {RES_PRESETS.map((p) => {
                const active = params.width === p.w && params.height === p.h;
                return (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => onChange({ ...params, width: p.w, height: p.h })}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border transition cursor-pointer ${
                      active
                        ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                        : 'bg-black/30 border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {p.w}×{p.h}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">宽 × 高（须为 32 的倍数）</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step={32}
                    min={32}
                    max={4096}
                    value={params.width}
                    onChange={(e) => onChange({ ...params, width: Number(e.target.value) || 832 })}
                    className="studio-input w-full rounded-lg px-2.5 py-1.5 text-xs font-mono"
                  />
                  <span className="text-zinc-500 text-xs">×</span>
                  <input
                    type="number"
                    step={32}
                    min={32}
                    max={4096}
                    value={params.height}
                    onChange={(e) => onChange({ ...params, height: Number(e.target.value) || 480 })}
                    className="studio-input w-full rounded-lg px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-zinc-400">视频时长 / 帧数（24 fps）</span>
                  <span className="font-mono text-amber-300">
                    {roundedFrames} 帧 · {durationSec} s
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 mb-1.5">
                  {DURATION_PRESETS.map((dp) => {
                    const active = roundedFrames === dp.frames;
                    return (
                      <button
                        key={dp.frames}
                        type="button"
                        onClick={() => onChange({ ...params, frames: dp.frames })}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-mono border transition cursor-pointer ${
                          active
                            ? 'bg-amber-500/20 border-amber-400/55 text-amber-200'
                            : 'bg-black/30 border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {dp.label}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="range"
                  min={22}
                  max={345}
                  step={17}
                  value={roundedFrames}
                  onChange={(e) => onChange({ ...params, frames: Number(e.target.value) })}
                  className="w-full accent-amber-400 cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  调度点数 (-l){' '}
                  <span className="text-zinc-500">留空=自动</span>
                </label>
                <input
                  type="number"
                  min={2}
                  max={200}
                  value={params.steps ?? ''}
                  placeholder={params.loras?.some((l) => isSpeedLora(l.name)) ? '自动（LoRA 预设）' : '自动（默认 50）'}
                  onChange={(e) =>
                    onChange({ ...params, steps: e.target.value ? Number(e.target.value) : null })
                  }
                  className="studio-input w-full rounded-lg px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">随机种子 (-r)</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    value={params.seed}
                    onChange={(e) => onChange({ ...params, seed: Number(e.target.value) || 0 })}
                    className="studio-input w-full rounded-lg px-2 py-1.5 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => onChange({ ...params, seed: Math.floor(Math.random() * 99999999) })}
                    className="px-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 cursor-pointer"
                    title="随机种子"
                  >
                    <Dices className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">运行显卡</label>
                <select
                  value={String(params.gpu)}
                  onChange={(e) =>
                    onChange({ ...params, gpu: e.target.value === 'auto' ? 'auto' : Number(e.target.value) })
                  }
                  className="studio-input w-full rounded-lg px-2 py-1.5 text-xs"
                >
                  <option value="auto">
                    跟随全局（{hardware?.activeSelection.gpu ? `#${hardware.activeSelection.gpu.index}` : '自动'}）
                  </option>
                  {gpus.map((g) => (
                    <option key={g.index} value={String(g.index)}>
                      #{g.index} {g.vendorLabel} · {g.name.slice(0, 22)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {/* 加速 LoRA 快捷开关栏 */}
            <div className="rounded-xl bg-black/30 border border-white/[0.06] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1 mr-1">
                  <Sparkles className="w-3 h-3 text-amber-400" />
                  LoRA 加速：
                </span>
                {models?.loras.length ? (
                  models.loras.slice(0, 4).map((l) => {
                    const active = (params.loras || []).some((x) => x.path === l.path);
                    const shortName = l.name
                      .replace(/\.safetensors$/i, '')
                      .replace(/^minimax_h3_/, '')
                      .replace(/^pika_h3_flex_/, 'pika_')
                      .replace(/\/diffusion_pytorch_model$/i, '');
                    return (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => toggleQuickLora(l.path, l.name)}
                        title={l.presetHint}
                        className={`px-2 py-0.5 rounded-lg text-[11px] font-mono border transition cursor-pointer ${
                          active
                            ? 'bg-amber-500/20 border-amber-400/55 text-amber-200'
                            : 'bg-white/[0.04] border-white/[0.08] text-zinc-300 hover:border-white/20'
                        }`}
                      >
                        {active ? '✓ ' : '+ '}
                        {shortName}
                      </button>
                    );
                  })
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate('models')}
                    className="text-[11px] text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
                  >
                    前往模型中心一键下载 4～6 步 Turbo 加速 LoRA（提速 8～12 倍）
                  </button>
                )}
              </div>
              {models && models.loras.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate('models')}
                  className="text-[10px] text-zinc-500 hover:text-zinc-300 cursor-pointer"
                >
                  管理 LoRA
                </button>
              )}
            </div>
          </div>

          {/* 折叠高级选项（LoRA、Rough Mode、预算、格式） */}
          <div className="border-t border-white/[0.06] pt-3">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full flex items-center justify-between text-xs text-zinc-300 hover:text-white cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Layers className="w-3.5 h-3.5 text-amber-400" />
                高级参数：LoRA 适配器、Rough 加速、显存预算与输出格式
              </span>
              {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showAdvanced && (
              <div className="mt-3.5 space-y-3.5">
                {/* LoRA 选择 */}
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">LoRA 适配器组合</label>
                  {models?.loras.length ? (
                    <select
                      value=""
                      onChange={(e) => {
                        const found = models.loras.find((l) => l.path === e.target.value);
                        if (found) addLora(found.path, found.name);
                      }}
                      className="studio-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                    >
                      <option value="">+ 选择要叠加的 LoRA 适配器…</option>
                      {models.loras.map((l) => (
                        <option key={l.id} value={l.path}>
                          {l.name} ({l.presetHint})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-[11px] text-zinc-500">
                      暂无 LoRA，可前往「模型中心」上传 <code>.safetensors</code>。
                    </p>
                  )}
                  {(params.loras || []).map((l, idx) => (
                    <div key={l.path} className="mt-1.5 flex items-center gap-2 rounded-lg bg-black/35 px-2.5 py-1.5">
                      <span className="text-xs font-mono text-zinc-200 truncate flex-1">{l.name}</span>
                      <input
                        type="number"
                        step={0.05}
                        min={-2}
                        max={2}
                        value={l.scale}
                        onChange={(e) => {
                          const next = [...(params.loras || [])];
                          next[idx] = { ...l, scale: Number(e.target.value) };
                          onChange({ ...params, loras: next });
                        }}
                        className="studio-input w-16 rounded px-1.5 py-0.5 text-xs font-mono text-center"
                      />
                      <button
                        type="button"
                        onClick={() => onChange({ ...params, loras: (params.loras || []).filter((_, i) => i !== idx) })}
                        className="text-zinc-500 hover:text-rose-300 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Rough K/V 加速模式</label>
                    <select
                      value={params.roughMode}
                      onChange={(e) => onChange({ ...params, roughMode: Number(e.target.value) })}
                      className="studio-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                    >
                      <option value={0}>0 · 精确（默认）</option>
                      <option value={1}>1 · 交替文本 K/V</option>
                      <option value={2}>2 · 交替全参考 K/V</option>
                      <option value={3}>3 · 冻结全参考（最快）</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">输出封装格式</label>
                    <select
                      value={params.outputFormat}
                      onChange={(e) =>
                        onChange({ ...params, outputFormat: e.target.value === 'mkv' ? 'mkv' : 'webm' })
                      }
                      className="studio-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                    >
                      <option value="webm">.webm（VP9 + Opus 48kHz）</option>
                      <option value="mkv">.mkv（无损 VP9 + FP32 PCM）</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">RAM 预算 MiB（0=自动）</label>
                    <input
                      type="number"
                      min={0}
                      step={512}
                      value={params.ramBudgetMiB}
                      onChange={(e) => onChange({ ...params, ramBudgetMiB: Number(e.target.value) || 0 })}
                      className="studio-input w-full rounded-lg px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">VRAM 预算 MiB（0=自动）</label>
                    <input
                      type="number"
                      min={0}
                      step={512}
                      value={params.vramBudgetMiB}
                      onChange={(e) => onChange({ ...params, vramBudgetMiB: Number(e.target.value) || 0 })}
                      className="studio-input w-full rounded-lg px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 操作按钮 */}
          <div className="grid grid-cols-12 gap-2.5 pt-1">
            <button
              type="button"
              disabled={estimating}
              onClick={handleEstimate}
              className="col-span-5 inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-3 text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] text-zinc-200 border border-white/[0.09] transition cursor-pointer disabled:opacity-50"
            >
              <Calculator className="w-4 h-4 text-sky-400" />
              {estimating ? '估算中…' : '预估显存'}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleGenerate}
              className="col-span-7 inline-flex items-center justify-center gap-2 rounded-xl py-2.5 px-4 text-sm font-semibold bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-zinc-950 shadow-lg shadow-amber-500/20 transition cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              {submitting ? '正在提交…' : activeJob ? '加入生成队列' : '开始生成'}
            </button>
          </div>
        </div>
      </div>

      {/* 右侧：实时创作舞台（实时进度 / 显存预估 / 播放器） */}
      <div className="xl:col-span-7 space-y-4">
        {/* 显存预估结果面板 */}
        {estimate && (
          <div className="glass-card rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {estimate.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-400" />
                )}
                <h3 className="text-sm font-semibold text-white">
                  显存与内存规划结果（{estimate.gpu.gpu?.name || `GPU #${estimate.gpu.gpuIndex}`}）
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEstimate(null)}
                className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {estimate.error && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200">
                {estimate.error}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-xl bg-black/35 border border-white/[0.06] p-3">
                <div className="text-[11px] text-zinc-500">规划 RAM 预算</div>
                <div className="font-mono text-sm text-white mt-0.5">
                  {estimate.budgetRamMiB !== null ? `${estimate.budgetRamMiB} MiB` : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-black/35 border border-white/[0.06] p-3">
                <div className="text-[11px] text-zinc-500">规划 VRAM 预算</div>
                <div className="font-mono text-sm text-sky-300 mt-0.5">
                  {estimate.budgetVramMiB !== null ? `${estimate.budgetVramMiB} MiB` : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-black/35 border border-white/[0.06] p-3">
                <div className="text-[11px] text-zinc-500">当前可用 RAM</div>
                <div className="font-mono text-sm text-zinc-200 mt-0.5">
                  {estimate.availableRamMiB !== null ? `${estimate.availableRamMiB} MiB` : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-black/35 border border-white/[0.06] p-3">
                <div className="text-[11px] text-zinc-500">当前可用 VRAM</div>
                <div className="font-mono text-sm text-emerald-300 mt-0.5">
                  {estimate.availableVramMiB !== null ? `${estimate.availableVramMiB} MiB` : '—'}
                </div>
              </div>
            </div>

            {estimate.stages.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-white/[0.07]">
                <table className="w-full text-[11px] font-mono">
                  <thead className="bg-white/[0.04] text-zinc-400">
                    <tr>
                      <th className="text-left px-3 py-2">阶段</th>
                      <th className="text-right px-3 py-2">RAM</th>
                      <th className="text-right px-3 py-2">VRAM</th>
                      <th className="text-right px-3 py-2">磁盘分页</th>
                      <th className="text-left px-3 py-2">权重策略</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] text-zinc-300">
                    {estimate.stages.map((s, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-1.5 text-zinc-100">{s.name}</td>
                        <td className="px-3 py-1.5 text-right">{s.ramMiB} MiB</td>
                        <td className="px-3 py-1.5 text-right text-sky-300">{s.vramMiB} MiB</td>
                        <td className="px-3 py-1.5 text-right text-amber-300">{s.diskMiB} MiB</td>
                        <td className="px-3 py-1.5 text-zinc-400">{s.placement}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 正在运行的实时任务舞台 */}
        {activeJob ? (
          <div className="glass-card rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                  <h3 className="text-base font-semibold text-white">正在生成 · {activeJob.workflow.toUpperCase()}</h3>
                  {activeJob.gpu.gpu && (
                    <VendorPill
                      vendorId={activeJob.gpu.gpu.vendorId}
                      label={`GPU #${activeJob.gpu.gpuIndex} · ${activeJob.gpu.gpu.vendorLabel}`}
                    />
                  )}
                </div>
                <p className="text-xs text-zinc-400 mt-1 line-clamp-2">{activeJob.prompt}</p>
              </div>
              <button
                type="button"
                onClick={() => onCancelJob(activeJob.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                停止生成
              </button>
            </div>

            {/* 进度可视化 */}
            <div className="rounded-xl bg-black/45 border border-white/[0.07] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-amber-300">{activeJob.progress.stage}</span>
                <span className="font-mono text-white font-semibold">{activeJob.progress.percent}%</span>
              </div>
              <div className="h-2.5 rounded-full bg-white/[0.07] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 via-amber-400 to-sky-400 transition-all duration-500"
                  style={{ width: `${Math.max(3, activeJob.progress.percent)}%` }}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 sm:gap-2 pt-1 text-[11px] font-mono text-zinc-400">
                <div>
                  DiT 步数：
                  <span className="text-zinc-200">
                    {activeJob.progress.step}/{activeJob.progress.totalSteps}
                  </span>
                </div>
                <div>
                  单步耗时：
                  <span className="text-sky-300">
                    {activeJob.progress.secPerIt ? `${activeJob.progress.secPerIt.toFixed(2)} s/it` : '计算中…'}
                  </span>
                </div>
                <div className="sm:text-right">
                  预计剩余：<span className="text-amber-300">{formatDuration(activeJob.progress.etaSeconds)}</span>
                </div>
              </div>
            </div>

            {/* 实时日志流 */}
            <div>
              <button
                type="button"
                onClick={() => setShowLogs((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 mb-2 cursor-pointer"
              >
                <Terminal className="w-3.5 h-3.5" />
                {showLogs ? '隐藏实时推理日志' : '展开实时推理日志'}
              </button>
              {showLogs && (
                <pre className="rounded-xl bg-black/65 border border-white/[0.07] p-3.5 text-[11px] font-mono text-zinc-300 max-h-64 overflow-auto whitespace-pre-wrap">
                  {(activeJob.logs || []).slice(-60).join('\n') || '等待引擎输出…'}
                </pre>
              )}
            </div>
          </div>
        ) : latestCompleted ? (
          <div className="glass-card rounded-2xl overflow-hidden">
            <div className="bg-black relative aspect-video flex items-center justify-center">
              <video
                key={latestCompleted.outputUrl}
                src={apiUrl(latestCompleted.outputUrl!)}
                controls
                loop
                playsInline
                className="w-full h-full object-contain"
              />
            </div>
            <div className="p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Play className="w-4 h-4 text-amber-400 shrink-0" />
                  <h3 className="text-sm font-semibold text-white shrink-0">最新生成作品</h3>
                  <span className="text-[11px] font-mono text-zinc-500 truncate">
                    {latestCompleted.outputFilename} · {formatBytes(latestCompleted.outputSizeBytes)}
                  </span>
                </div>
                <a
                  href={`${apiUrl(latestCompleted.outputUrl!)}?download=1`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.07] hover:bg-white/[0.12] text-zinc-100"
                >
                  <Download className="w-3.5 h-3.5" />
                  下载视频
                </a>
              </div>
              <p className="text-xs text-zinc-400 line-clamp-3 leading-relaxed">{latestCompleted.prompt}</p>
            </div>
          </div>
        ) : (
          <div className="glass-card rounded-2xl p-10 text-center space-y-4">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-amber-500/20 to-sky-500/15 border border-amber-400/25 flex items-center justify-center">
              <Film className="w-8 h-8 text-amber-400" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h3 className="text-base font-semibold text-white">准备开始本地音视频创作</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                MiniMax-H3 将同步生成 24 fps 视频与立体声音频。在左侧选择工作流、填写提示词后，建议先点击「预估显存」确认资源占用，再点击「开始生成」。
              </p>
            </div>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-2 text-[11px] text-zinc-400">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] border border-white/[0.07]">
                <Cpu className="w-3.5 h-3.5 text-sky-400" />
                当前显卡：{hardware?.activeSelection.reason || '检测中…'}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
