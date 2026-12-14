/**
 * Client HTTP côté widget public : injecte automatiquement le jeton de contexte signé
 * (`X-Luminae-Context`) émis par `/api/widget/session` dans toutes les requêtes `/api/widget/*`.
 */

let currentContextToken: string | null = null;

export function setWidgetContextToken(token: string | null): void {
  currentContextToken = token;
}

export function getWidgetContextToken(): string | null {
  return currentContextToken;
}

export function widgetFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (currentContextToken && !headers.has('X-Luminae-Context')) {
    headers.set('X-Luminae-Context', currentContextToken);
  }
  return fetch(input, { ...init, headers });
}
