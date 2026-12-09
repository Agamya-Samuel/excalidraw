export type ApiConfig = {
  baseUrl: string;
  token: string;
};

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const readConfig = (): ApiConfig => {
  const baseUrl = process.env.EXCALIDRAW_API_URL ?? "https://excalidraw.agamya.dev";
  const token = process.env.EXCALIDRAW_API_TOKEN;
  if (!token) {
    throw new Error(
      "EXCALIDRAW_API_TOKEN is not set. Create one in the app (Settings → API tokens) or via POST /api/auth/tokens.",
    );
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ""), token };
};

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
};

export const apiRequest = async <T>(
  config: ApiConfig,
  path: string,
  options: RequestOptions = {},
): Promise<T> => {
  const response = await fetch(`${config.baseUrl}/api${path}`, {
    method: options.method ?? "GET",
    headers: {
      authorization: `Bearer ${config.token}`,
      ...(options.body !== undefined
        ? { "content-type": "application/json" }
        : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const error = data as { error?: string; code?: string } | null;
    throw new ApiError(
      response.status,
      error?.error ?? response.statusText,
      error?.code,
    );
  }

  return data as T;
};
