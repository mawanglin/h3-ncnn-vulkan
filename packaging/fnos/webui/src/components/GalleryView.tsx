import { useState } from 'react';
import { Clapperboard, Download, Trash2, RotateCcw, X, RefreshCw } from 'lucide-react';
import { apiUrl, formatBytes } from '../api';
import type { GalleryItem, GenerationParams } from '../types';

interface Props {
  items: GalleryItem[];
  onRefresh: () => Promise<void>;
  onDelete: (filename: string) => Promise<void>;
  onReloadParams: (params: GenerationParams) => void;
}

export function GalleryView({ items, onRefresh, onDelete, onReloadParams }: Props) {
  const [selected, setSelected] = useState<GalleryItem | null>(null);

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-white">作品库</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            生成的视频与参数元数据保存在共享文件夹 <code>outputs/</code> 中，卸载应用不会删除。
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-zinc-200 bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          刷新
        </button>
      </div>

      {items.length === 0 ? (
        <div className="glass-card rounded-2xl p-14 text-center space-y-2">
          <Clapperboard className="w-10 h-10 text-zinc-600 mx-auto" />
          <p className="text-sm font-medium text-zinc-300">还没有生成的作品</p>
          <p className="text-xs text-zinc-500">创作完成的 WebM / MKV 音视频作品将自动收录在这里。</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {items.map((item) => (
            <div
              key={item.filename}
              className="glass-card rounded-2xl overflow-hidden group flex flex-col justify-between"
            >
              <div
                onClick={() => setSelected(item)}
                className="aspect-video bg-black relative cursor-pointer overflow-hidden"
              >
                <video
                  src={apiUrl(item.url)}
                  muted
                  loop
                  playsInline
                  preload="metadata"
                  onMouseEnter={(e) => e.currentTarget.play().catch(() => {})}
                  onMouseLeave={(e) => {
                    e.currentTarget.pause();
                    e.currentTarget.currentTime = 0;
                  }}
                  className="w-full h-full object-cover group-hover:scale-[1.02] transition duration-300"
                />
                <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                  {item.meta?.workflow && (
                    <span className="px-2 py-0.5 rounded-md bg-black/70 backdrop-blur text-[10px] font-mono uppercase text-amber-300 border border-white/10">
                      {item.meta.workflow}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-md bg-black/70 backdrop-blur text-[10px] font-mono uppercase text-zinc-200 border border-white/10">
                    .{item.format}
                  </span>
                </div>
              </div>

              <div className="p-4 space-y-3">
                <p className="text-xs text-zinc-200 line-clamp-2 min-h-[2.25rem]">
                  {item.meta?.prompt || item.filename}
                </p>
                <div className="flex items-center justify-between text-[11px] text-zinc-500 font-mono">
                  <span>{formatBytes(item.sizeBytes)}</span>
                  <span>{new Date(item.mtime).toLocaleDateString()}</span>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] gap-1.5">
                  {item.meta?.params ? (
                    <button
                      type="button"
                      onClick={() => onReloadParams(item.meta!.params!)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      同款参数
                    </button>
                  ) : (
                    <span />
                  )}
                  <div className="flex items-center gap-1">
                    <a
                      href={`${apiUrl(item.url)}?download=1`}
                      className="p-1.5 rounded-lg text-zinc-300 hover:bg-white/[0.08]"
                      title="下载"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        if (confirm(`确定删除作品「${item.filename}」吗？`)) onDelete(item.filename);
                      }}
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                      title="删除"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 大屏播放弹窗 */}
      {selected && (
        <div
          onClick={() => setSelected(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="glass-card rounded-2xl max-w-4xl w-full max-h-[92dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-white/[0.08]">
              <span className="text-xs font-mono text-zinc-300 truncate">{selected.filename}</span>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-black max-h-[58dvh] flex items-center justify-center">
              <video
                src={apiUrl(selected.url)}
                controls
                autoPlay
                loop
                playsInline
                className="max-h-[58dvh] w-full object-contain"
              />
            </div>
            <div className="p-4 sm:p-5 space-y-3">
              {selected.meta?.prompt && (
                <p className="text-xs text-zinc-200 leading-relaxed whitespace-pre-wrap">{selected.meta.prompt}</p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-zinc-400">
                <span>
                  {selected.meta?.params
                    ? `${selected.meta.params.width}×${selected.meta.params.height} · ${selected.meta.params.frames} 帧 · seed ${selected.meta.params.seed}`
                    : formatBytes(selected.sizeBytes)}
                </span>
                <div className="flex items-center gap-2">
                  {selected.meta?.params && (
                    <button
                      type="button"
                      onClick={() => {
                        onReloadParams(selected.meta!.params!);
                        setSelected(null);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 text-zinc-950 font-semibold cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      载入到创作台
                    </button>
                  )}
                  <a
                    href={`${apiUrl(selected.url)}?download=1`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.08] text-zinc-100"
                  >
                    <Download className="w-3.5 h-3.5" />
                    下载
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
