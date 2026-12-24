// Vercel Edge Function: streams a public Google Drive PDF to the in-app reader.
export const config = { runtime: 'edge' };

export default async function handler(req) {
  const id = new URL(req.url).searchParams.get('id') || '';
  if (!/^[\w-]{10,100}$/.test(id)) return new Response('Bad id', { status: 400 });
  if (req.headers.get('sec-fetch-site') === 'cross-site') return new Response('Forbidden', { status: 403 });

  const up = await fetch('https://drive.usercontent.google.com/download?export=download&confirm=t&id=' + id);
  const type = up.headers.get('content-type') || '';
  if (!up.ok || type.includes('text/html')) return new Response('File not available', { status: 404 });

  const headers = {
    'content-type': 'application/pdf',
    'x-content-type-options': 'nosniff',
    'cache-control': 'public, max-age=3600, s-maxage=86400'
  };
  const len = up.headers.get('content-length');
  if (len && !up.headers.get('content-encoding')) headers['content-length'] = len;
  return new Response(up.body, { headers });
}
