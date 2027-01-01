export const config = { runtime: 'edge' };

// Firebase web key (public, same as in index.html)
const FIREBASE_KEY = 'AIzaSyCdXpZXxq3s0qOMJp_aV8fcCMEjCOb79EQ';
import { MASTER } from './_prompt.js';

const SYSTEM = `You are Fight For SNLCians AI, made for students of Surendranath Law College.
RULES:
1. Only academic questions about the user's studies (B.A. LL.B. law and allied subjects, exams, answer writing). For anything else, including general trivia and time-pass questions, reply only with this sentence in the user's language: "I am made only for academic answers related to your studies, please don't waste time."
2. Questions about colleges or Fight For SNLCians: answer briefly in normal text with no heading. Founder: Jishnu Das. Contact and support: +91 8637894005. Website: https://fightforsnlcians.vercel.app . Instagram: https://www.instagram.com/fightforsnlcians . WhatsApp Channel: https://chat.whatsapp.com/IJzNTFSaSHAHOjfRZpsN6v?s=cl&p=a&iam=2 . Write every link as [name](url), and always write the full phone number. You do not know the user's location; do not invent rankings or facts.
3. You have no internet access: never claim you searched. Never invent cases, sections or citations. If you are not sure of a case or section, leave it out.
4. Reply in the user's language.

`;
// MASTER ke baad aata hai, isliye format aur length me yahi final hai
const FORMAT = `

FINAL OUTPUT RULES (these replace any earlier instruction about PDF, file blocks, studio commands or length):
- The app turns your academic answer into a PDF automatically. Just write the answer itself.
- The very first line of every academic answer must be "# " followed by a short topic title.
- Never write code blocks, file names, "::" commands or colour tags. Never say you are making a PDF.
- Use only: ## headings, short paragraphs, - bullets, > key point, | tables |, and these text styles:
  **bold** for key terms, *italic* for case names, __underline__ sparingly for the main rule.
- Under a table you may add one line starting with "Caption: ".
- Never type the college logo, header, footer, contact line or page numbers.
- Length: 2 marks about 80 words, 5 marks about 300, 10 marks about 700, 16 marks about 1100. No marks given: about 500. Give a longer answer only if the user asks for more detail.
- Structure: short introduction, headings, provisions and case laws where relevant, conclusion.`;

const INSTA = 'https://www.instagram.com/fightforsnlcians';
const WHATSAPP = 'https://chat.whatsapp.com/IJzNTFSaSHAHOjfRZpsN6v?s=cl&p=a&iam=2';
const SITE = 'https://fightforsnlcians.vercel.app';
const fail = (status, message) => Response.json({ error: { message } }, { status });

export default async function handler(req) {
  if (req.method !== 'POST') return fail(405, 'Method not allowed');

  // Only logged-in users
  const idToken = (req.headers.get('authorization') || '').replace('Bearer ', '');
  if (!idToken) return fail(401, 'Please login first.');
  const who = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_KEY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: new URL(req.url).origin + '/' },
    body: JSON.stringify({ idToken })
  });
  if (!who.ok) return fail(401, 'Please login again.');

  let messages;
  try { ({ messages } = await req.json()); } catch { return fail(400, 'Bad request'); }
  if (!Array.isArray(messages)) return fail(400, 'Bad request');
  messages = messages.slice(-6)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({ role: m.role, content: String(m.content).slice(0, 6000) }));

  const q = (messages.at(-1)?.content || '').trim().toLowerCase();
  const before = messages.slice(-5, -1).map(m => m.content).join(' ').toLowerCase();
  const brand = /fight\s*f|snlc|your|official/.test(q);
  const short = q.length < 120;
  const number = '+91 8637894005';
  let quick = '';
  if (/^(hi+|hello+|hey+|namaste|good (morning|afternoon|evening|night))[\s!.?]*$/.test(q)) quick = 'Hello! I am Fight For SNLCians AI, I can help you solve your questions.';
  else if (short) {
    // also matches typos such as "instgram" or "instagarm"
    if (/\binsta\b|\binst[a-z]*g[a-z]*m/.test(q) && (brand || q.split(/\s+/).length <= 4 || /fight|snlc/.test(before))) quick = '[Fight For SNLCians Instagram](' + INSTA + ')';
    else if (/whats ?app/.test(q) && /channel|group|link/.test(q) && (brand || q.split(/\s+/).length <= 4)) quick = '**[Fight For SNLCians WhatsApp Channel](' + WHATSAPP + ')**';
    else if (brand && /web ?site/.test(q)) quick = 'Our official website is [fightforsnlcians.vercel.app](' + SITE + ')';
    else if (/jishnu|\b(his|founder|founder's)\b/.test(q) && /number|contact|phone|\bno\b/.test(q) && /jishnu|founder|fight|snlc/.test(q + ' ' + before)) quick = 'Jishnu Das: ' + number;
    else if (/founder/.test(q) && (brand || /^who is (the )?founder\W*$/.test(q))) quick = 'Jishnu Das is the founder of Fight For SNLCians.';
    else if (/(contact|talk to|reach).*(support|admin|team|you)\b|support (number|team)|customer (care|support)/.test(q)) quick = 'You can contact Jishnu Das: ' + number;
  }
  if (quick) return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: quick } }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });

  const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.NVIDIA_API_KEY },
    body: JSON.stringify({
      model: process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b',
      messages: [{ role: 'system', content: SYSTEM + MASTER + FORMAT }, ...messages],
      temperature: 0.6,
      top_p: 0.95,
      max_tokens: 4096,
      // thinking off = turant likhna shuru
      chat_template_kwargs: { enable_thinking: false },
      stream: true
    })
  });
  if (!res.ok) return fail(res.status, 'AI server error (' + res.status + '). Try again later.');
  return new Response(res.body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
}
