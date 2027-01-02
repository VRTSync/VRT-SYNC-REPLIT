export class ApiError extends Error {
  status: number;
  data?: unknown;
  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
    this.name = "ApiError";
  }
}

export interface ApiOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

/** Go to sign-in, and come back to this page afterwards. */
export function signedOut(): void {
  const { pathname, search } = window.location;
  window.location.assign("/web/login" + (/^\/app\/./.test(pathname) ? "?next=" + encodeURIComponent(pathname + search) : ""));
}

/** Same-origin JSON fetch. 401 sends the browser to /web/login. */
export async function api<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? "GET",
      credentials: "include",
      headers: opts.body !== undefined ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    throw new ApiError(0, "Network error. Check your connection and try again.");
  }
  if (res.status === 401) {
    signedOut();
    throw new ApiError(401, "Signed out");
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!res.ok) {
    const msg = (data && typeof data === "object" && ((data as Record<string, unknown>).error || (data as Record<string, unknown>).message)) as string | undefined;
    throw new ApiError(res.status, msg || "Request failed (" + res.status + ")", data);
  }
  return data as T;
}

export function errorMessage(err: unknown, fallback = "Something went wrong."): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
