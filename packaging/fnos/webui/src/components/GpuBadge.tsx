import type { GpuDevice } from '../types';

const VENDOR_STYLES: Record<string, { bg: string; border: string; text: string; dot: string }> = {
  nvidia: {
    bg: 'bg-lime-500/12',
    border: 'border-lime-400/30',
    text: 'text-lime-300',
    dot: 'bg-lime-400',
  },
  amd: {
    bg: 'bg-rose-500/12',
    border: 'border-rose-400/30',
    text: 'text-rose-300',
    dot: 'bg-rose-400',
  },
  intel: {
    bg: 'bg-sky-500/12',
    border: 'border-sky-400/30',
    text: 'text-sky-300',
    dot: 'bg-sky-400',
  },
  other: {
    bg: 'bg-zinc-500/15',
    border: 'border-zinc-500/30',
    text: 'text-zinc-300',
    dot: 'bg-zinc-400',
  },
};

export function VendorPill({ vendorId, label }: { vendorId: string; label?: string }) {
  const st = VENDOR_STYLES[vendorId] || VENDOR_STYLES.other;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border ${st.bg} ${st.border} ${st.text}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
      {label || vendorId.toUpperCase()}
    </span>
  );
}

export function gpuShortLabel(gpu: GpuDevice | null): string {
  if (!gpu) return '未检测到 GPU';
  return `GPU #${gpu.index} · ${gpu.name}`;
}
