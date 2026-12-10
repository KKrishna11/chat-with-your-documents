import { cookies } from 'next/headers';

const API = process.env.API_URL || 'http://localhost:4000';

/** Server-side session check: forwards the browser's cookie to the API. */
export async function getMe(): Promise<{ id: string; email: string } | null> {
  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  if (!cookieHeader) return null;
  try {
    const res = await fetch(`${API}/api/auth/me`, {
      headers: { cookie: cookieHeader },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { user: { id: string; email: string } };
    return data.user;
  } catch {
    return null;
  }
}
