import { useState } from 'react';
import { Link, Route, Routes } from 'react-router';
import type { HealthResponse } from '@classroomcast/shared';

import { apiUrl } from '../shared/config/env';
import { apiFetch } from '../shared/lib/api-client';


function HomePage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function checkApi() {
    setLoading(true);
    setError(null);
    try {
      const response = await apiFetch('/health');
      const result = (await response.json()) as HealthResponse;
      setHealth(result);
      if (!response.ok) {
        setError(`API returned HTTP ${response.status}`);
      }
    } catch (reason) {
      setHealth(null);
      setError(
        reason instanceof Error ? reason.message : 'Unable to reach the API',
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-indigo-700">
        Local development
      </p>
      <h1 className="mt-3 text-4xl font-bold tracking-tight text-slate-950">
        ClassroomCast
      </h1>
      <p className="mt-4 max-w-xl text-lg text-slate-600">
        The development foundation is ready. Classroom and broadcasting features
        are not implemented yet.
      </p>
      <section className="mt-10 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-xl font-semibold text-slate-900">
          API connectivity
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          Configured API: <code>{apiUrl || 'VITE_API_URL is not set'}</code>
        </p>
        <button
          className="mt-5 rounded-lg bg-indigo-700 px-4 py-2 font-medium text-white hover:bg-indigo-800 disabled:cursor-wait disabled:opacity-60"
          disabled={loading || !apiUrl}
          onClick={checkApi}
          type="button"
        >
          {loading ? 'Checking…' : 'Check API and infrastructure'}
        </button>
        {error && <p className="mt-4 text-sm text-rose-700">{error}</p>}
        {health && (
          <div className="mt-5" aria-live="polite">
            <p className="font-medium text-slate-900">
              API status: {health.status}
            </p>
            <ul className="mt-2 grid gap-1 text-sm text-slate-700 sm:grid-cols-3">
              {Object.entries(health.checks).map(([name, status]) => (
                <li key={name}>
                  {name}: <span className="font-medium">{status}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      <footer className="mt-8 text-sm text-slate-500">
        LiveKit public URL:{' '}
        {import.meta.env.VITE_LIVEKIT_URL || 'not configured'}
      </footer>
    </main>
  );
}

function NotFoundPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <Link className="mt-4 inline-block text-indigo-700 underline" to="/">
        Return home
      </Link>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<HomePage />} path="/" />
      <Route element={<NotFoundPage />} path="*" />
    </Routes>
  );
}
