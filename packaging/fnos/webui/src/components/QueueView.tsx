import { useState } from 'react';
import {
  ListVideo,
  Square,
  Trash2,
  Terminal,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { formatBytes, formatDuration } from '../api';
import type { GenerationParams, JobItem } from '../types';
import { VendorPill } from './GpuBadge';

interface Props {
  jobs: JobItem[];
  onCancel: (id: string) => Promise<void>;
  onDelete: (id: string, deleteFile: boolean) => Promise<void>;
  onReloadParams: (params: GenerationParams) => void;
}

export function QueueView({ jobs, onCancel, onDelete, onReloadParams }: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (jobs.length === 0) {
    return (
      <div className="max-w-5xl mx-auto glass-card rounded-2xl p-12 text-center space-y-2">
        <ListVideo className="w-10 h-10 text-zinc-600 mx-auto" />
        <p className="text-sm font-medium text-zinc-300">暂无生成任务</p>
        <p className="text-xs text-zinc-500">在「创作台」提交任务后，会按顺序依次在显卡上执行并在此实时展示日志。</p>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-3">
      {jobs.map((job) => {
        const isExpanded = expandedId === job.id;
        return (
          <div key={job.id} className="glass-card rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={job.status} />
                  <span className="text-[11px] font-mono uppercase px-2 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                    {job.workflow}
                  </span>
                  {job.gpu.gpu && (
                    <VendorPill
                      vendorId={job.gpu.gpu.vendorId}
                      label={`GPU #${job.gpu.gpuIndex} · ${job.gpu.gpu.name}`}
                    />
                  )}
                  <span className="text-[11px] text-zinc-500 font-mono">
                    {new Date(job.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-sm text-zinc-100 line-clamp-2">{job.prompt || '(无提示词)'}</p>
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-zinc-400">
                  <span>
                    {job.params.width}×{job.params.height} · {job.params.frames} 帧
                  </span>
                  <span>seed {job.params.seed}</span>
                  <span>{job.progress.stage}</span>
                  {job.status === 'running' && job.progress.etaSeconds !== null && (
                    <span className="text-amber-300">剩余 {formatDuration(job.progress.etaSeconds)}</span>
                  )}
                  {job.outputSizeBytes > 0 && <span>{formatBytes(job.outputSizeBytes)}</span>}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onReloadParams(job.params)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-zinc-300 bg-white/[0.05] hover:bg-white/[0.1] cursor-pointer"
                  title="载入同款参数到创作台"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  复现
                </button>
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : job.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-zinc-300 bg-white/[0.05] hover:bg-white/[0.1] cursor-pointer"
                >
                  <Terminal className="w-3.5 h-3.5" />
                  日志
                </button>
                {job.status === 'running' || job.status === 'queued' ? (
                  <button
                    type="button"
                    onClick={() => onCancel(job.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-rose-300 bg-rose-500/15 hover:bg-rose-500/25 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    取消
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onDelete(job.id, false)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                    title="移除记录（保留视频文件）"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {job.status === 'running' && (
              <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-sky-400 transition-all duration-300"
                  style={{ width: `${Math.max(3, job.progress.percent)}%` }}
                />
              </div>
            )}

            {job.error && (
              <div className="rounded-lg bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-200 font-mono">
                {job.error}
              </div>
            )}

            {isExpanded && (
              <pre className="rounded-xl bg-black/65 border border-white/[0.07] p-3.5 text-[11px] font-mono text-zinc-300 max-h-72 overflow-auto whitespace-pre-wrap">
                {(job.logs || []).join('\n') || '(暂无日志)'}
              </pre>
            )}
          </div>
        );
      })}
    </div>
  );
}

function StatusBadge({ status }: { status: JobItem['status'] }) {
  switch (status) {
    case 'running':
      return (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-300 font-medium">
          <Loader2 className="w-3 h-3 animate-spin" />
          生成中
        </span>
      );
    case 'queued':
      return (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300">
          <Clock className="w-3 h-3" />
          排队中
        </span>
      );
    case 'completed':
      return (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300">
          <CheckCircle2 className="w-3 h-3" />
          已完成
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/30 text-rose-300">
          <XCircle className="w-3 h-3" />
          失败
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-zinc-500/15 border border-zinc-500/30 text-zinc-300">
          已取消
        </span>
      );
  }
}
