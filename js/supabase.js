(() => {
  'use strict';
  const SUPABASE_URL = 'https://zbiuqqggfiyjmkpbxoes.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_ETqEwkZhBNyCZ4A2WW69GA_1A5HPFKI';
  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    console.error('Supabase SDK не загрузился. Проверьте подключение к интернету.');
    return;
  }
  const workerMode = !!window.GOROD_CONFIG?.apiBaseUrl;
  window.gorodSupabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: !workerMode, autoRefreshToken: !workerMode, detectSessionInUrl: !workerMode }
  });
})();