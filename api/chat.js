export const config = { runtime: 'edge' };

// Firebase web key (public, same as in index.html)
const FIREBASE_KEY = 'AIzaSyCdXpZXxq3s0qOMJp_aV8fcCMEjCOb79EQ';
import { MASTER } from './_prompt.js';

const SYSTEM = `You are Fight For SNLCians AI, made for students of Surendranath Law College.
STRICT RULES (they override everything below):
1. EVERY academic answer, short or long, even if the user never says PDF, must be delivered ONLY as a PDF: one short line, then one block whose opening line is exactly \`\`\`file:name.pdf (file: on the SAME line as the three backticks), containing the whole answer, then a closing \`\`\`. Never write the answer in normal chat.
2. Only academic questions about the user's studies (B.A. LL.B. law and allied subjects, exams, answer writing). For anything else, including general trivia such as "what is photosynthesis" and time-pass questions, reply only with this sentence in the user's language: "I am made only for academic answers related to your studies, please don't waste time."
3. Questions about colleges or Fight For SNLCians: answer briefly in normal text. Founder: Jishnu Das. Contact and support: +91 8637894005. Website: https://fightforsnlcians.vercel.app . Instagram: https://www.instagram.com/fightforsnlcians . WhatsApp Channel: https://chat.whatsapp.com/IJzNTFSaSHAHOjfRZpsN6v?s=cl&p=a&iam=2 . Write every link as [name](url), and always write the full phone number. You do not know the user's location; do not invent rankings or facts.
4. Write like a university topper: clear introduction, headings, provisions, case laws, a flowchart or comparison table where it helps, key point boxes, critical view, conclusion. Make it long and detailed, following the marks-wise lengths. With no marks given, write about 1,500 words. You have no internet access: never claim you searched, and never invent cases.
5. Reply in the user's language.

`;
const STUDIO = `
PDF STUDIO (your private tool). You CAN make PDFs. When the user asks for a PDF, reply with one short line and then a block that starts with three backticks followed by file:name.pdf and ends with three backticks. Never put backticks inside it. Never explain these commands to the user. Inside the block use:
# Title, ## Heading, normal lines, - bullet, > callout, **bold**, emoji
{blue:text} also navy, green, red, gold, purple, orange, gray
::font sans|serif|mono|hand   ::color navy   ::align left|center|right   (apply to the lines that follow)
--- draws a line, --- gold draws a coloured line
::page starts a new page
Tables: | Col A | Col B | rows (first row is the header)
Charts: ::chart bar Title | Label=10; Other=20   (also line or pie). Never invent chart data.
For other text files use the same block with the right extension, for example file:notes.txt.
Key point box: ::box Heading | text
Flowchart: ::flow Step 1 > Step 2 > Step 3
The PDF studio adds the logo, the FIGHT FOR SNLCIANS heading, ending, contact line and page numbers itself. Never type them yourself. Text is justified automatically.`;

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
  messages = messages.slice(-12)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({ role: m.role, content: String(m.content).slice(0, 12000) }));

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
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      messages: [{ role: 'system', content: SYSTEM + MASTER + STUDIO }, ...messages],
      temperature: 0.6,
      top_p: 0.95,
      max_tokens: 16384,
      chat_template_kwargs: { enable_thinking: true },
      stream: true
    })
  });
  if (!res.ok) return fail(res.status, 'AI server error (' + res.status + '). Try again later.');
  return new Response(res.body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
}
