import { useState, type FormEvent } from 'react';
import { Film, Lock, User, ArrowRight, ShieldCheck, AlertCircle } from 'lucide-react';
import { api } from '../api';

interface Props {
  defaultUsername: string;
  onSuccess: (user: string) => void;
}

export function LoginScreen({ defaultUsername, onSuccess }: Props) {
  const [username, setUsername] = useState(defaultUsername || 'admin');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.login(username.trim(), password);
      onSuccess(res.user);
    } catch (err: any) {
      setError(err?.message || '登录失败');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen studio-surface flex items-center justify-center p-6">
      <div className="w-full max-w-md glass-card rounded-2xl p-8 relative overflow-hidden">
        <div className="absolute -top-24 -right-24 w-56 h-56 rounded-full bg-amber-500/10 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-56 h-56 rounded-full bg-sky-500/10 blur-3xl pointer-events-none" />

        <div className="relative">
          <div className="flex items-center gap-3.5 mb-7">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-amber-400/20 via-amber-500/10 to-sky-400/20 border border-amber-400/30 flex items-center justify-center shadow-lg shadow-amber-500/10">
              <Film className="w-6 h-6 text-amber-400" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-white">H3 Studio</h1>
              <p className="text-xs text-zinc-400 mt-0.5">MiniMax-H3 · Vulkan 本地音视频创作台</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">用户名</label>
              <div className="relative">
                <User className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                  className="studio-input w-full rounded-xl pl-10 pr-3.5 py-2.5 text-sm"
                  placeholder="请输入用户名"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">访问密码</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  autoFocus
                  required
                  className="studio-input w-full rounded-xl pl-10 pr-3.5 py-2.5 text-sm"
                  placeholder="请输入安装向导设置的访问密码"
                />
              </div>
            </div>

            {error && (
              <div className="flex items-center gap-2 rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full mt-2 flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 disabled:opacity-50 text-zinc-950 font-semibold py-2.5 text-sm transition cursor-pointer shadow-lg shadow-amber-500/20"
            >
              <span>{loading ? '正在验证…' : '进入创作台'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-zinc-500">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400/80" />
              scrypt 本地加密认证
            </span>
            <span>fnOS Native · Cob</span>
          </div>
        </div>
      </div>
    </div>
  );
}
