/** Server-side only. The Python backend base URL (e.g. https://nuevai-backend.onrender.com). */
export const BACKEND = (
  process.env.BACKEND_URL ??
  (process.env.CHAT_API_URL ?? 'https://nuevai-backend.onrender.com/api/chat').replace(/\/api\/chat\/?$/, '')
).replace(/\/$/, '');

/** The visitor's own address and the shared proxy key, for the backend's abuse wall (it hashes the address; nothing is stored in the clear). Vercel puts the
 *  real client first in x-forwarded-for. The key matters only when PROXY_KEY is set on both sides; it stops anyone else claiming to be a visitor. */
export function clientIpHeaders(req: Request): Record<string, string> {
  const ip = (req.headers.get('x-forwarded-for') ?? req.headers.get('x-real-ip') ?? '').split(',')[0].trim().slice(0, 64);
  return { ...(ip ? { 'x-client-ip': ip } : {}), ...(process.env.PROXY_KEY ? { 'x-proxy-key': process.env.PROXY_KEY } : {}) };
}
