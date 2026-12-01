export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string | null;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 25000;
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(path, {
      method: options.method || 'GET',
      headers,
      signal: controller.signal,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Request timed out. The server took too long to respond.');
    }
    if (err instanceof TypeError) {
      throw new Error('Unable to connect to the server (offline or restarting). Please try again in a few seconds.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { error: text || `Request failed (${res.status})` };
  }

  if (!res.ok) {
    const errMsg = typeof data.error === 'string' ? data.error : `HTTP ${res.status}`;
    const errCode = typeof data.code === 'string' ? data.code : '';
    if (res.status === 401 && options.token && typeof window !== 'undefined') {
      if (path.startsWith('/api/admin')) {
        window.dispatchEvent(new CustomEvent('ap:admin-unauthorized', { detail: { message: errMsg, code: errCode } }));
      } else if (!path.startsWith('/api/auth/google') && !path.startsWith('/api/auth/logout')) {
        window.dispatchEvent(new CustomEvent('ap:student-unauthorized', { detail: { message: errMsg, code: errCode } }));
      }
    }
    const err = new Error(errMsg) as Error & { status?: number; code?: string };
    err.status = res.status;
    err.code = errCode;
    throw err;
  }

  return data as T;
}
