/** An HTTP error whose message comes from the API (`{ "error": "…" }`). */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

interface ApiOptions extends Omit<RequestInit, 'body'> {
  token?: string | null;
  body?: unknown;
}

async function readError(response: Response): Promise<string> {
  try {
    const data = await response.json();
    if (typeof data?.error === 'string') return data.error;
  } catch {
    // not a JSON response
  }
  if (response.status === 429) return 'Trop de requêtes. Veuillez réessayer dans quelques instants.';
  return `Erreur ${response.status}`;
}

/** `fetch` wrapper that sends JSON, adds the admin token and throws ApiError. */
export async function apiFetch<T>(url: string, options: ApiOptions = {}): Promise<T> {
  const { token, body, headers, ...init } = options;
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;

  const response = await fetch(url, {
    ...init,
    headers: {
      ...(body !== undefined && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
  });

  if (!response.ok) throw new ApiError(response.status, await readError(response));
  return (await response.json()) as T;
}

/** Turns anything thrown by the API layer into a message worth showing. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof TypeError) return 'Erreur de connexion. Vérifiez votre réseau.';
  return error instanceof Error ? error.message : 'Une erreur est survenue.';
}
