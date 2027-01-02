(() => {
  'use strict';
  const baseRaw = String(window.GOROD_CONFIG?.apiBaseUrl || '');
  const base = baseRaw ? new URL(baseRaw).origin : '';
  window.GOROD_API = Object.freeze({
    configured: Boolean(base),
    async request(path, options = {}) {
      if (!base) throw new Error('API ещё не настроен');
      const response = await fetch(base + path, {
        method: options.method || 'GET',
        credentials: 'include',
        headers: options.body instanceof FormData ? {} : { 'content-type': 'application/json' },
        body: options.body == null ? undefined : (options.body instanceof FormData ? options.body : JSON.stringify(options.body)),
        cache: options.cache || 'no-store'
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Ошибка API: ' + response.status);
      return result;
    },
    get(path) { return this.request(path); },
    post(path, body) { return this.request(path, { method: 'POST', body }); }
  });
})();