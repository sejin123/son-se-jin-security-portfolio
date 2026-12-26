import { api } from './api.mjs';

const origin = 'https://security-portfolio-passkey.agreeablecoast3.chatgpt.site';
const assets = __STATIC_ASSETS__;
const headers = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'Permissions-Policy': 'publickey-credentials-create=(self), publickey-credentials-get=(self), camera=(), microphone=(), geolocation=()',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const expected = env.LOCAL_ORIGIN || origin;
    let result;
    if (url.pathname.startsWith('/api/')) {
      try {
        result = await api(request, env.DB, expected);
      } catch {
        result = Response.json({error: 'internal', message:'처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'}, {status:500});
      }
      result.headers.set('Cache-Control', 'no-store');
    } else if (['GET', 'HEAD'].includes(request.method) && Object.hasOwn(assets, url.pathname)) {
      const [type, data] = assets[url.pathname];
      const body = type.startsWith('image/') ? Uint8Array.from(atob(data), c => c.charCodeAt(0)) : data;
      result = new Response(request.method === 'HEAD' ? null : body, {
        headers:{ 'Content-Type':type, 'Cache-Control':'no-cache' },
      });
    } else {
      result = new Response('페이지를 찾을 수 없습니다.', {status:404, headers:{'Content-Type':'text/plain; charset=utf-8'}});
    }
    for (const [name, value] of Object.entries(headers)) result.headers.set(name, value);
    return result;
  }
};
