export function apiRootUrl(value = 'https://api.blyam.ru/api/v1'): URL {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new TypeError('baseUrl must be an HTTP(S) URL without credentials, a query, or a fragment');
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/';
  return url;
}

export function apiBaseUrl(value?: string): URL {
  return new URL('bots/', apiRootUrl(value));
}

export function validateToken(token: string, label = 'bot token'): string {
  if (typeof token !== 'string' || !token || /[^\x21-\x7e]/.test(token)) {
    throw new TypeError(`A Blyam ${label} without whitespace is required`);
  }
  return token;
}
