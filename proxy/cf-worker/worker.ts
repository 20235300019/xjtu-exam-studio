/**
 * XJTU Exam Studio 极简 0 元 Cloudflare Worker 跨域代理
 * 仅允许白名单域名转发，杜绝开放代理滥用：
 * - 仲英学辅 (zyxf.top)
 * - 彭康学导团 (v2.pkxdt.cn)
 * - 坚果云 WebDAV (dav.jianguoyun.com)
 * - GitHub / Raw 课程包订阅直链 (raw.githubusercontent.com / github.com / objects.githubusercontent.com)
 */

const ALLOWED_HOST_SUFFIXES = [
  'zyxf.top',
  'pkxdt.cn',
  'jianguoyun.com',
  'githubusercontent.com',
  'github.com',
  'api.deepseek.com',
  'dashscope.aliyuncs.com',
  'aiplatform.googleapis.com',
];

function isAllowedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return ALLOWED_HOST_SUFFIXES.some((s) => lower === s || lower.endsWith(`.${s}`));
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, MKCOL, PROPFIND, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Depth, Accept',
    'Access-Control-Max-Age': '86400',
  };
}

export default {
  async fetch(request: Request): Promise<Response> {
    const origin = request.headers.get('Origin');

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    const reqUrl = new URL(request.url);
    if (reqUrl.pathname === '/' || reqUrl.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, service: 'xjtu-exam-studio-proxy' }), {
        headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
      });
    }

    if (reqUrl.pathname !== '/proxy') {
      return new Response('Not Found', { status: 404, headers: corsHeaders(origin) });
    }

    const targetRaw = reqUrl.searchParams.get('url');
    if (!targetRaw) {
      return new Response('Missing url parameter', { status: 400, headers: corsHeaders(origin) });
    }

    let targetUrl: URL;
    try {
      targetUrl = new URL(targetRaw);
    } catch {
      return new Response('Invalid url', { status: 400, headers: corsHeaders(origin) });
    }

    if (!['http:', 'https:'].includes(targetUrl.protocol) || !isAllowedHost(targetUrl.hostname)) {
      return new Response(`Host not allowed: ${targetUrl.hostname}`, {
        status: 403,
        headers: corsHeaders(origin),
      });
    }

    const forwardHeaders = new Headers();
    const auth = request.headers.get('Authorization');
    const contentType = request.headers.get('Content-Type');
    const accept = request.headers.get('Accept');
    if (auth) forwardHeaders.set('Authorization', auth);
    if (contentType) forwardHeaders.set('Content-Type', contentType);
    if (accept) forwardHeaders.set('Accept', accept);
    if (targetUrl.hostname.endsWith('zyxf.top')) {
      forwardHeaders.set('Referer', 'https://zyxf.top/');
    }

    const upstream = await fetch(targetUrl.toString(), {
      method: request.method,
      headers: forwardHeaders,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
      redirect: 'follow',
    });

    const respHeaders = new Headers(upstream.headers);
    for (const [k, v] of Object.entries(corsHeaders(origin))) {
      respHeaders.set(k, v);
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: respHeaders,
    });
  },
};
