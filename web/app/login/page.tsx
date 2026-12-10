'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signup') await api.signup(email, password);
      else await api.login(email, password);
      router.push('/app');
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-ink text-sm font-semibold text-white">
            VL
          </div>
          <h1 className="text-lg font-semibold">Chat with your documents</h1>
          <p className="mt-1 text-sm text-ink/60">
            Upload PDFs, ask questions, see the page every answer came from.
          </p>
        </div>

        <form onSubmit={submit} className="card p-5">
          <div className="mb-4 flex rounded-lg bg-black/[0.04] p-1 text-sm">
            {(['login', 'signup'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`flex-1 rounded-md px-3 py-1.5 font-medium transition ${
                  mode === m ? 'bg-white shadow-sm' : 'text-ink/60'
                }`}
              >
                {m === 'login' ? 'Sign in' : 'Create account'}
              </button>
            ))}
          </div>

          <label className="mb-1 block text-xs font-medium text-ink/70">Email</label>
          <input
            className="input mb-3"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
          />

          <label className="mb-1 block text-xs font-medium text-ink/70">Password</label>
          <input
            className="input"
            type="password"
            required
            minLength={8}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 8 characters"
          />

          {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

          <button className="btn-primary mt-4 w-full" disabled={busy}>
            {busy ? 'Working...' : mode === 'signup' ? 'Create account' : 'Sign in'}
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-ink/50">
          Each account only ever sees its own documents.
        </p>
      </div>
    </main>
  );
}
