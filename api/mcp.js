// Fight For SNLCians MCP server (Streamable HTTP) + OAuth sign-in. One file, Vercel edge.
import { MASTER } from './_prompt.js';
export const config = { runtime: 'edge' };

const FIREBASE_KEY = 'AIzaSyCdXpZXxq3s0qOMJp_aV8fcCMEjCOb79EQ';
const CLIENT_HOSTS = ['chatgpt.com', 'claude.ai', 'claude.com'];   // only these apps may connect
const MODERN = ['2026-07-28'];
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const DOC_DAYS = 7;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id',
  'Access-Control-Expose-Headers': 'WWW-Authenticate'
};
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS, ...headers } });

/* ---------- signed tokens ---------- */
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const key = () => crypto.subtle.importKey('raw', enc.encode(process.env.MCP_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const random = n => b64(crypto.getRandomValues(new Uint8Array(n)));
async function sign(data, seconds) {
  const body = b64(enc.encode(JSON.stringify(seconds ? { ...data, exp: Math.floor(Date.now() / 1000) + seconds } : data)));
  return body + '.' + b64(await crypto.subtle.sign('HMAC', await key(), enc.encode(body)));
}
async function open(token, type) {
  try {
    const [body, mac] = String(token).split('.');
    if (!await crypto.subtle.verify('HMAC', await key(), unb64(mac), enc.encode(body))) return null;
    const d = JSON.parse(dec.decode(unb64(body)));
    return d.t === type && (!d.exp || d.exp > Date.now() / 1000) ? d : null;
  } catch { return null; }
}

/* ---------- who may connect ---------- */
// MCP_ALLOWED_EMAILS = "a@x.com,b@y.com" while testing, "*" when you make it public. Empty = nobody.
function allowed(email) {
  const list = (process.env.MCP_ALLOWED_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  return list.includes('*') || list.includes(String(email || '').toLowerCase());
}
function goodRedirect(uri) {
  try {
    const u = new URL(uri);
    if (u.protocol === 'https:') return CLIENT_HOSTS.includes(u.hostname);
    return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
  } catch { return false; }
}
async function clientRedirects(clientId) {
  if (String(clientId).startsWith('https://')) {            // Client ID Metadata Document
    const u = new URL(clientId);
    if (!CLIENT_HOSTS.includes(u.hostname)) return [];
    const r = await fetch(u, { redirect: 'manual' });        // edge has no 'error' mode; a 3xx fails the r.ok check
    if (!r.ok) return [];
    const doc = await r.json();
    return doc.client_id === clientId && Array.isArray(doc.redirect_uris) ? doc.redirect_uris : [];
  }
  return (await open(clientId, 'client'))?.r || [];          // Dynamic registration
}

/* ---------- storage for PDF text (Upstash Redis, auto-deletes) ---------- */
async function redis(...command) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('PDF storage is not set up');
  const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(command) });
  if (!r.ok) throw new Error('PDF storage error ' + r.status);
  return (await r.json()).result;
}

/* ---------- MCP tools ---------- */
const GUIDE = MASTER + `
PRESENTATION FOR THE PDF
- First line: "# " and a short title. Use ## for Introduction, main headings and Conclusion, ### for subheadings.
- Allowed: paragraphs, - bullets, numbered points, | tables |, > key point, **bold**, *italic* for case names.
- Do not type the logo, header, footer, contact line or page numbers: the PDF adds them.
- Answer only study-related requests.`;

const INSTRUCTIONS = 'Fight For SNLCians study assistant. For a study question: call get_answer_guidelines once, write the full answer yourself following it, then call create_pdf with that answer and give the student the link. Only study-related questions. No PDF for greetings or small talk.';

const TOOLS = [
  {
    name: 'create_pdf',
    title: 'Create Fight For SNLCians PDF',
    description: 'Turns a finished study answer into a branded Fight For SNLCians PDF and returns a link to view, download or share it. Call get_answer_guidelines first and write the answer that way.',
    inputSchema: { type: 'object', properties: { title: { type: 'string', description: 'Short topic title' }, answer: { type: 'string', description: 'The complete answer in simple Markdown' } }, required: ['title', 'answer'] },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  },
  {
    name: 'get_answer_guidelines',
    title: 'Get answer-writing rules',
    description: 'Returns the Fight For SNLCians rules for writing Calcutta University exam answers (structure, marks-wise length, law citation rules). Read this before answering any study question.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }
];

async function callTool(name, args, origin) {
  const text = t => ({ content: [{ type: 'text', text: t }] });
  if (name === 'get_answer_guidelines') return text(GUIDE);
  const title = String(args?.title || '').trim().slice(0, 80), answer = String(args?.answer || '').trim();
  if (!title || !answer) return { ...text('Both title and answer are required.'), isError: true };
  if (answer.length > 60000) return { ...text('The answer is too long for one PDF. Split it.'), isError: true };
  try {
    const id = random(18);
    await redis('SET', 'doc:' + id, JSON.stringify({ title, answer }), 'EX', DOC_DAYS * 86400);
    return text(`PDF ready. Give the student this exact link: ${origin}/mcp-pdf.html?id=${id}\nIt opens the PDF with Download and Share buttons and works for ${DOC_DAYS} days.`);
  } catch (e) { return { ...text('Could not create the PDF: ' + e.message), isError: true }; }
}

async function mcp(req, origin) {
  const challenge = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="answers"`;
  const who = await open((req.headers.get('authorization') || '').replace(/^Bearer /i, ''), 'access');
  if (!who || !allowed(who.email)) return json({ error: 'invalid_token' }, 401, { 'WWW-Authenticate': challenge });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  let msg;
  try { msg = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
  const { id, method, params = {} } = msg || {};
  if (id === undefined) return new Response(null, { status: 202, headers: CORS });

  const version = params._meta?.['io.modelcontextprotocol/protocolVersion'];
  const modern = Boolean(version) || method === 'server/discover';
  if (version && !MODERN.includes(version) && !LEGACY.includes(version))
    return json({ jsonrpc: '2.0', id, error: { code: -32022, message: 'Unsupported protocol version', data: { supported: MODERN, requested: version } } }, 400);

  const serverInfo = { name: 'fight-for-snlcians', title: 'Fight For SNLCians', version: '1.0.0' };
  const reply = (result, cache) => json({ jsonrpc: '2.0', id, result: modern
    ? { resultType: 'complete', ...result, ...(cache && { ttlMs: 300000, cacheScope: 'private' }), _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo } }
    : result });

  if (method === 'server/discover') return reply({ supportedVersions: MODERN, capabilities: { tools: {} }, instructions: INSTRUCTIONS }, true);
  if (method === 'initialize') return reply({ protocolVersion: LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0], capabilities: { tools: {} }, serverInfo, instructions: INSTRUCTIONS });
  if (method === 'ping') return reply({});
  if (method === 'tools/list') return reply({ tools: TOOLS }, true);
  if (method === 'tools/call') {
    if (!TOOLS.some(t => t.name === params.name)) return json({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown tool' } });
    return reply(await callTool(params.name, params.arguments, origin));
  }
  return json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } }, modern ? 404 : 200);
}

/* ---------- OAuth ---------- */
async function register(req) {
  const body = await req.json().catch(() => null);
  const uris = body?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every(goodRedirect))
    return json({ error: 'invalid_redirect_uri' }, 400);
  return json({ client_id: await sign({ t: 'client', r: uris }), redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }, 201);
}

async function checkRequest(p) {
  if (p.response_type !== 'code' || p.code_challenge_method !== 'S256' || !p.code_challenge) return 'This sign-in request is incomplete.';
  if (!goodRedirect(p.redirect_uri) || !(await clientRedirects(p.client_id)).includes(p.redirect_uri)) return 'This app is not allowed to connect.';
  return '';
}

const page = body => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Authorize | Fight For SNLCians</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#020b22;color:#f4f6ff;font:16px/1.5 system-ui,sans-serif}
main{width:min(360px,88vw);background:#0a1a3f;border:1px solid #ffffff1f;border-radius:24px;padding:26px}h1{font-size:21px;margin:0 0 4px}p{color:#9aa6c8;margin:6px 0 16px}b{color:#f4f6ff}
input,button{box-sizing:border-box;width:100%;border-radius:14px;border:1px solid #ffffff1f;padding:13px;margin:5px 0;font:inherit}input{background:#152c66;color:#fff}
button{background:#f5bd1f;color:#020b22;font-weight:700;border:0;cursor:pointer}button.alt{background:#152c66;color:#fff}#msg{color:#f87171;min-height:22px}</style></head><body><main>${body}</main></body></html>`,
  { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' } });

async function authorize(req, url, origin) {
  if (req.method === 'POST') {
    const { idToken, params } = await req.json().catch(() => ({}));
    if (!idToken || !params) return json({ error: 'Bad request' }, 400);
    const problem = await checkRequest(params);
    if (problem) return json({ error: problem }, 400);
    const who = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_KEY, { method: 'POST', headers: { 'Content-Type': 'application/json', Referer: origin + '/' }, body: JSON.stringify({ idToken }) });
    const user = who.ok ? (await who.json()).users?.[0] : null;
    if (!user) return json({ error: 'Please sign in again.' }, 401);
    const everyone = (process.env.MCP_ALLOWED_EMAILS || '').trim() === '*';
    if (!everyone && !user.emailVerified) return json({ error: 'Please use "Continue with Google" while we are testing.' }, 403);
    if (!allowed(user.email)) return json({ error: 'This account does not have access yet.' }, 403);
    const code = await sign({ t: 'code', uid: user.localId, email: user.email, c: params.client_id, r: params.redirect_uri, ch: params.code_challenge, j: random(12) }, 120);
    const to = new URL(params.redirect_uri);
    to.searchParams.set('code', code);
    to.searchParams.set('iss', origin);
    if (params.state) to.searchParams.set('state', params.state);
    return json({ redirect: to.toString() });
  }
  const params = Object.fromEntries(url.searchParams);
  delete params.r;
  const problem = await checkRequest(params);
  if (problem) return page(`<h1>Cannot connect</h1><p>${problem}</p>`);
  const app = new URL(params.redirect_uri).hostname;
  const name = app.includes('chatgpt') ? 'ChatGPT' : app.includes('claude') ? 'Claude' : 'an app on this device';
  const safe = JSON.stringify(params).replace(/</g, '\\u003c');
  return page(`<h1>Authorize ${name}</h1><p><b>${name}</b> (${app}) wants to use <b>Fight For SNLCians</b> with your account to write study answers and create PDFs.</p>
<div id="in" hidden><button id="google">Continue with Google</button><input id="email" type="email" placeholder="Email"><input id="pass" type="password" placeholder="Password"><button class="alt" id="login">Sign in with email</button></div>
<div id="ok" hidden><p id="who"></p><button id="allow">Authorize</button><button class="alt" id="other">Use another account</button></div><p id="msg"></p>
<script type="module">
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {getAuth,onAuthStateChanged,signInWithPopup,signInWithEmailAndPassword,GoogleAuthProvider,signOut} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
const auth=getAuth(initializeApp({apiKey:'${FIREBASE_KEY}',authDomain:'fight-for-eb493.firebaseapp.com',projectId:'fight-for-eb493'})),params=${safe},$=i=>document.getElementById(i);
const say=t=>$('msg').textContent=t;
onAuthStateChanged(auth,u=>{$('in').hidden=!!u;$('ok').hidden=!u;if(u)$('who').textContent='Signed in as '+u.email});
$('google').onclick=()=>signInWithPopup(auth,new GoogleAuthProvider()).catch(()=>say('Google sign-in failed. Open this page in Chrome and try again.'));
$('login').onclick=()=>signInWithEmailAndPassword(auth,$('email').value.trim(),$('pass').value).catch(()=>say('Wrong email or password.'));
$('other').onclick=()=>signOut(auth);
$('allow').onclick=async()=>{say('');$('allow').disabled=true;
  const r=await fetch(location.pathname+location.search,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:await auth.currentUser.getIdToken(),params})});
  const j=await r.json().catch(()=>({}));if(j.redirect)location.href=j.redirect;else{say(j.error||'Something went wrong.');$('allow').disabled=false}};
</script>`);
}

const tokens = async (uid, email, client) => json({
  access_token: await sign({ t: 'access', uid, email }, 3600), token_type: 'Bearer', expires_in: 3600,
  refresh_token: await sign({ t: 'refresh', uid, email, c: client }, 30 * 86400), scope: 'answers'
});

async function token(req) {
  const f = new URLSearchParams(await req.text());
  const bad = () => json({ error: 'invalid_grant' }, 400);
  if (f.get('grant_type') === 'refresh_token') {
    const d = await open(f.get('refresh_token'), 'refresh');
    return d && allowed(d.email) && (!f.get('client_id') || f.get('client_id') === d.c) ? tokens(d.uid, d.email, d.c) : bad();
  }
  if (f.get('grant_type') !== 'authorization_code') return json({ error: 'unsupported_grant_type' }, 400);
  const d = await open(f.get('code'), 'code');
  if (!d || d.c !== f.get('client_id') || d.r !== f.get('redirect_uri')) return bad();
  if (b64(await crypto.subtle.digest('SHA-256', enc.encode(f.get('code_verifier') || ''))) !== d.ch) return bad();
  try { if (await redis('SET', 'code:' + d.j, '1', 'NX', 'EX', 180) !== 'OK') return bad(); } catch { return json({ error: 'temporarily_unavailable' }, 503); }
  return tokens(d.uid, d.email, d.c);
}

/* ---------- router ---------- */
export default async function handler(req) {
  const url = new URL(req.url), origin = url.origin, p = url.pathname;
  const route = url.searchParams.get('r') || (p === '/mcp' ? 'mcp' : p.startsWith('/.well-known/oauth-protected-resource') ? 'resource'
    : p.startsWith('/.well-known/oauth-authorization-server') ? 'server' : p.startsWith('/oauth/') ? p.slice(7) : '');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (!process.env.MCP_SECRET || process.env.MCP_SECRET.length < 32) return json({ error: 'MCP_SECRET is missing or shorter than 32 characters' }, 500);

  if (route === 'resource') return json({ resource: origin + '/mcp', authorization_servers: [origin], scopes_supported: ['answers'], bearer_methods_supported: ['header'], resource_name: 'Fight For SNLCians' });
  if (route === 'server') return json({ issuer: origin, authorization_endpoint: origin + '/oauth/authorize', token_endpoint: origin + '/oauth/token', registration_endpoint: origin + '/oauth/register',
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true, scopes_supported: ['answers'] });
  if (route === 'register' && req.method === 'POST') return register(req);
  if (route === 'authorize') return authorize(req, url, origin);
  if (route === 'token' && req.method === 'POST') return token(req);
  if (route === 'mcp') return mcp(req, origin);
  if (route === 'doc') {
    const id = url.searchParams.get('id') || '';
    const doc = /^[\w-]{24}$/.test(id) ? await redis('GET', 'doc:' + id).catch(() => null) : null;
    return doc ? json(JSON.parse(doc)) : json({ error: 'This PDF link has expired or is wrong.' }, 404);
  }
  return json({ error: 'not_found' }, 404);
}
