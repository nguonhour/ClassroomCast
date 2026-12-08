import { apiUrl } from '../config/env';

export function apiFetch(path: string, options: RequestInit = {}) {
  if (!apiUrl) {
    throw new Error('VITE_API_URL is missing from the web environment.');
  }

  return fetch(`${apiUrl}/${path.replace(/^\/+/, '')}`, {
    credentials: 'include',
    ...options,
  });
}
