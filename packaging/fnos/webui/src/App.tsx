import { useCallback, useEffect, useState } from 'react';
import {
  Sparkles,
  ListVideo,
  Clapperboard,
  HardDriveDownload,
  SlidersHorizontal,
  LogOut,
  Cpu,
  Film,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { api, formatBytes } from './api';
import type {
  GalleryItem,
  GenerationParams,
  HardwareState,
  JobItem,
  ModelsState,
  StudioConfig,
} from './types';
import { LoginScreen } from './components/LoginScreen';
import { StudioView } from './components/StudioView';
import { QueueView } from './components/QueueView';
import { GalleryView } from './components/GalleryView';
import { ModelsView } from './components/ModelsView';
import { SettingsView } from './components/SettingsView';
import { VendorPill } from './components/GpuBadge';

type NavTab = 'studio' | 'queue' | 'gallery' | 'models' | 'settings';

const INITIAL_PARAMS: GenerationParams = {
  workflow: 't2va',
  prompt: '',
  width: 832,
  height: 480,
  frames: 56,
  steps: 50,
  seed: 42,
  roughMode: 0,
  kvCacheMiB: 6144,
  ramBudgetMiB: 0,
  vramBudgetMiB: 0,
  outputFormat: 'webm',
  gpu: 'auto',
  keyframes: [],
  segments: [],
  references: [],
  loras: [],
};

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [user, setUser] = useState<string | null>(null);
  const [expectedUser, setExpectedUser] = useState('admin');

  const [tab, setTab] = useState<NavTab>('studio');
  const [hardware, setHardware] = useState<HardwareState | null>(null);
  const [config, setConfig] = useState<StudioConfig | null>(null);
  const [models, setModels] = useState<ModelsState | null>(null);
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [gallery, setGallery] = useState<GalleryItem[]>([]);
  const [params, setParams] = useState<GenerationParams>(INITIAL_PARAMS);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'err' } | null>(null);

  const showToast = useCallback((msg: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ msg, tone });
    setTimeout(() => {
      setToast((cur) => (cur?.msg === msg ? null : cur));
    }, 3600);
  }, []);

  const refreshHardware = useCallback(async (force = false) => {
    const hw = await api.hardware(force);
    setHardware(hw);
  }, []);

  const refreshModels = useCallback(async () => {
    const m = await api.models();
    setModels(m);
  }, []);

  const refreshGallery = useCallback(async () => {
    const g = await api.gallery();
    setGallery(g.items);
  }, []);

  const bootstrap = useCallback(async () => {
    const [hw, cfgRes, m, j, g] = await Promise.all([
      api.hardware(false),
      api.getConfig(),
      api.models(),
      api.listJobs(),
      api.gallery(),
    ]);
    setHardware(hw);
    setConfig(cfgRes.config);
    setModels(m);
    setJobs(j.jobs);
    setGallery(g.items);
    setParams((prev) => ({
      ...prev,
      roughMode: cfgRes.config.defaults.roughMode,
      kvCacheMiB: cfgRes.config.defaults.kvCacheMiB,
      ramBudgetMiB: cfgRes.config.defaults.ramBudgetMiB,
      vramBudgetMiB: cfgRes.config.defaults.vramBudgetMiB,
      outputFormat: cfgRes.config.defaults.outputFormat,
    }));
  }, []);

  useEffect(() => {
    api
      .authStatus()
      .then((res) => {
        setAuthenticated(res.authenticated);
        setAuthEnabled(res.authEnabled);
        setUser(res.user);
        setExpectedUser(res.expectedUser);
      })
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    bootstrap().catch((err) => showToast(err?.message || '初始化失败', 'err'));

    const es = new EventSource('/api/events');
    es.addEventListener('job-update', (ev) => {
      const updated = JSON.parse((ev as MessageEvent).data) as JobItem;
      setJobs((prev) => {
        const exists = prev.some((j) => j.id === updated.id);
        return exists ? prev.map((j) => (j.id === updated.id ? updated : j)) : [updated, ...prev];
      });
      if (updated.status === 'completed') {
        refreshGallery().catch(() => {});
        showToast(`作品生成完成：${updated.outputFilename}`);
      }
    });
    es.addEventListener('job-log', (ev) => {
      const { id, line, progress } = JSON.parse((ev as MessageEvent).data);
      setJobs((prev) =>
        prev.map((j) =>
          j.id === id ? { ...j, progress, logs: [...(j.logs || []).slice(-300), line] } : j,
        ),
      );
    });
    es.addEventListener('job-deleted', (ev) => {
      const { id } = JSON.parse((ev as MessageEvent).data);
      setJobs((prev) => prev.filter((j) => j.id !== id));
    });
    es.addEventListener('download', (ev) => {
      const dl = JSON.parse((ev as MessageEvent).data);
      setModels((prev) => (prev ? { ...prev, download: dl } : prev));
      if (dl?.status === 'completed') {
        refreshModels().catch(() => {});
        showToast('模型下载完成');
      }
    });
    es.addEventListener('config-updated', (ev) => {
      const { config: nextCfg, activeSelection } = JSON.parse((ev as MessageEvent).data);
      setConfig(nextCfg);
      setHardware((prev) => (prev ? { ...prev, activeSelection } : prev));
    });

    const hwTimer = setInterval(() => {
      refreshHardware(false).catch(() => {});
    }, 20000);

    return () => {
      es.close();
      clearInterval(hwTimer);
    };
  }, [authenticated, bootstrap, refreshGallery, refreshHardware, refreshModels, showToast]);

  async function handleLogout() {
    await api.logout();
    setAuthenticated(false);
    setUser(null);
  }

  function handleReloadParams(p: GenerationParams) {
    setParams({ ...INITIAL_PARAMS, ...p });
    setTab('studio');
    showToast('已载入参数到创作台');
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen studio-surface flex items-center justify-center text-xs text-zinc-400">
        正在连接 H3 Studio…
      </div>
    );
  }

  if (!authenticated) {
    return (
      <LoginScreen
        defaultUsername={expectedUser}
        onSuccess={(u) => {
          setUser(u);
          setAuthenticated(true);
        }}
      />
    );
  }

  const runningCount = jobs.filter((j) => j.status === 'running' || j.status === 'queued').length;
  const activeGpu = hardware?.activeSelection.gpu || null;
  const navItems: { id: NavTab; label: string; icon: typeof Sparkles; badge?: number | string }[] = [
    { id: 'studio', label: '创作台', icon: Sparkles },
    { id: 'queue', label: '任务队列', icon: ListVideo, badge: runningCount || undefined },
    { id: 'gallery', label: '作品库', icon: Clapperboard, badge: gallery.length || undefined },
    { id: 'models', label: '模型中心', icon: HardDriveDownload, badge: models?.workflows.t2va ? undefined : '!' },
    { id: 'settings', label: '显卡与设置', icon: SlidersHorizontal },
  ];

  return (
    <div className="min-h-screen studio-surface flex flex-col lg:flex-row">
      {/* 左侧导航栏 */}
      <aside className="lg:w-60 shrink-0 border-b lg:border-b-0 lg:border-r border-white/[0.07] bg-black/30 backdrop-blur-xl flex flex-col justify-between">
        <div>
          <div className="px-5 py-4 flex items-center gap-3 border-b border-white/[0.06]">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400/25 via-amber-500/15 to-sky-400/20 border border-amber-400/35 flex items-center justify-center">
              <Film className="w-5 h-5 text-amber-400" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white tracking-tight">H3 Studio</div>
              <div className="text-[10px] font-mono text-zinc-500 truncate">MiniMax-H3 · Vulkan</div>
            </div>
          </div>

          <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-medium transition cursor-pointer shrink-0 ${
                    active
                      ? 'bg-amber-500/14 text-amber-200 border border-amber-400/35'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className={`w-4 h-4 ${active ? 'text-amber-400' : 'text-zinc-500'}`} />
                    {item.label}
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                        item.badge === '!'
                          ? 'bg-amber-500/25 text-amber-300'
                          : 'bg-white/[0.08] text-zinc-200'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* 侧栏底部显卡摘要 */}
        <div className="hidden lg:block p-3.5 border-t border-white/[0.06] space-y-2.5">
          <button
            type="button"
            onClick={() => setTab('settings')}
            className="w-full text-left rounded-xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.07] p-3 transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-[10px] text-zinc-500 mb-1.5">
              <span className="inline-flex items-center gap-1">
                <Cpu className="w-3 h-3 text-sky-400" />
                {config?.gpu.mode === 'pinned' ? '已指定显卡' : '自动选择显卡'}
              </span>
              <span className="text-amber-300">切换</span>
            </div>
            {activeGpu ? (
              <>
                <div className="text-xs font-medium text-zinc-100 truncate">{activeGpu.name}</div>
                <div className="mt-1.5 flex items-center justify-between">
                  <VendorPill vendorId={activeGpu.vendorId} label={`#${activeGpu.index} ${activeGpu.vendorLabel}`} />
                  {activeGpu.vramTotalBytes > 0 && (
                    <span className="text-[10px] font-mono text-zinc-400">
                      {formatBytes(activeGpu.vramTotalBytes, 0)}
                    </span>
                  )}
                </div>
              </>
            ) : (
              <div className="text-xs text-amber-300">未检测到 Vulkan 显卡</div>
            )}
          </button>

          {authEnabled && (
            <div className="flex items-center justify-between px-1 text-[11px] text-zinc-500">
              <span className="truncate">用户：{user}</span>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                退出
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* 主内容区 */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* 顶部遥测状态栏 */}
        <header className="px-6 py-3 border-b border-white/[0.06] bg-black/20 backdrop-blur-md flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs">
            <span className="font-semibold text-white">
              {navItems.find((n) => n.id === tab)?.label}
            </span>
            {hardware?.system && (
              <span className="hidden sm:inline text-zinc-500 font-mono text-[11px]">
                RAM 可用 {formatBytes(hardware.system.ramAvailableBytes)} / {formatBytes(hardware.system.ramTotalBytes)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 text-[11px]">
            <button
              type="button"
              onClick={() => setTab('settings')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-200 cursor-pointer"
            >
              <Cpu className="w-3.5 h-3.5 text-sky-400" />
              <span className="truncate max-w-[210px]">
                {activeGpu
                  ? `${config?.gpu.mode === 'pinned' ? '固定' : '自动'} · #${activeGpu.index} ${activeGpu.name}`
                  : '无可用显卡'}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 lg:p-6 overflow-y-auto">
          {tab === 'studio' && (
            <StudioView
              params={params}
              onChange={setParams}
              hardware={hardware}
              models={models}
              jobs={jobs}
              onJobCreated={(j) => setJobs((prev) => [j, ...prev.filter((x) => x.id !== j.id)])}
              onCancelJob={async (id) => {
                await api.cancelJob(id);
                showToast('已发送停止信号');
              }}
              onNavigate={setTab}
              onToast={showToast}
            />
          )}
          {tab === 'queue' && (
            <QueueView
              jobs={jobs}
              onCancel={async (id) => {
                await api.cancelJob(id);
                showToast('已取消任务');
              }}
              onDelete={async (id, delFile) => {
                await api.deleteJob(id, delFile);
                showToast('已移除任务记录');
              }}
              onReloadParams={handleReloadParams}
            />
          )}
          {tab === 'gallery' && (
            <GalleryView
              items={gallery}
              onRefresh={refreshGallery}
              onDelete={async (name) => {
                await api.deleteOutput(name);
                await refreshGallery();
                showToast(`已删除 ${name}`);
              }}
              onReloadParams={handleReloadParams}
            />
          )}
          {tab === 'models' && (
            <ModelsView
              models={models}
              hardware={hardware}
              config={config}
              onRefresh={refreshModels}
              onConfigSaved={setConfig}
              onToast={showToast}
            />
          )}
          {tab === 'settings' && (
            <SettingsView
              hardware={hardware}
              config={config}
              onRefreshHardware={refreshHardware}
              onConfigSaved={setConfig}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      {/* 全局 Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium shadow-2xl border backdrop-blur-md ${
            toast.tone === 'err'
              ? 'bg-rose-950/90 border-rose-500/40 text-rose-100'
              : 'bg-zinc-900/95 border-amber-400/35 text-zinc-100'
          }`}
        >
          {toast.tone === 'err' ? (
            <AlertCircle className="w-4 h-4 text-rose-400" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-amber-400" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
