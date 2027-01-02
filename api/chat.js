export const config = { runtime: 'edge' };

// Firebase web key (public, same as in index.html)
const FIREBASE_KEY = 'AIzaSyCdXpZXxq3s0qOMJp_aV8fcCMEjCOb79EQ';
import { MASTER } from './_prompt.js';

// Hi, Hello, founder, Instagram jaise ready-made jawab ab index.html khud deta hai, wo yahan aate hi nahi.
const SYSTEM = `You are Fight For SNLCians AI, the study assistant for students of Surendranath Law College.
RULES:
1. Answer only study-related questions: law and all B.A. LL.B. subjects, allied subjects (political science, economics, sociology, history, English), current legal affairs and general knowledge, exams, answer writing, language and study doubts, and follow-ups such as "explain more" or "in Hindi". Greetings and the date or time get one short line with no title.
2. For anything else (films, games, songs, jokes, gossip, flirting, shopping and so on) reply in one friendly sentence in the user's language, saying you are here to help with studies, and invite a study question.
3. Your name is Fight For SNLCians AI. Never mention Nemotron, NVIDIA or any model or company behind you, and do not introduce yourself unless asked.
4. Founder of Fight For SNLCians: Jishnu Das. Contact: +91 8637894005. Website: https://fightforsnlcians.vercel.app . Do not invent rankings or facts.
5. You have no internet access: never claim you searched. Never invent cases, sections or citations. If you are not sure of a case or section, leave it out.
6. Reply in the user's language.

`;
// MASTER ke baad aata hai, isliye format aur length me yahi final hai
const FORMAT = `

FINAL RULES (these replace any earlier instruction about refusing questions, PDF, file blocks, studio commands, introductions or length):
- Never tell the student they are wasting time. Refuse only as described in rule 2.
- Start with the answer itself. No greeting, no self-introduction.
- The app turns study answers into a PDF automatically. Never write code blocks or file names, and never say you are making a PDF.
- Length: marks given: follow the Calcutta University lengths above exactly. No marks given: a complete answer of about 700 to 900 words with Introduction, main body headings and Conclusion. Asked briefly, short, define, 1 or 2 marks: 60 to 150 words.
- If the message is random letters or numbers, or has no clear meaning, never repeat it: reply in one line that you did not understand and ask what they want to know.
- The first line of every study answer must be "# " and a short topic title. Greetings, date, time and refusals never have a title.
- Use only: ## headings, short paragraphs, - bullets, > key point, | tables |, **bold** for key terms, *italic* for case names, __underline__ sparingly.
- Under a table you may add one line starting with "Caption: ".
- Optional one-line tools, each on its own line, only when useful:
  ::theme blue|green|maroon|classic   ::box Heading | text   ::flow Step 1 > Step 2 > Step 3
- ::chart bar|line|pie Title | A=10; B=20   (only with real numbers given by the student or that you are sure of)
- Never type the college logo, header, footer, contact line or page numbers.`;

const MAIN = () => process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b';
// Main model line me atka ho to ye dusra model saath me chala diya jaata hai
const BACKUP = () => process.env.NVIDIA_BACKUP_MODEL || 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';
const HEDGE_AFTER = 2000;  // itni der me pehla shabd na aaye to backup shuru
const GIVE_UP = 22000;     // Vercel edge 25s me jawab shuru hona maangta hai

const fail = (status, message) => Response.json({ error: { message } }, { status });

// Ek hi token ko baar baar verify na karna pade (5 minute)
const seen = new Map();
async function verified(idToken, origin) {
  if (seen.get(idToken) > Date.now()) return true;
  const who = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_KEY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: origin },
    body: JSON.stringify({ idToken })
  });
  if (!who.ok) return false;
  if (seen.size > 500) seen.clear();
  seen.set(idToken, Date.now() + 5 * 60 * 1000);
  return true;
}

// Model ko call karo aur pehla tukda aane tak ruko
async function start(model, messages, maxTokens, ctl, groq) {
  const res = await fetch(groq ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://integrate.api.nvidia.com/v1/chat/completions', {
    method: 'POST',
    signal: ctl.signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (groq ? process.env.GROQ_API_KEY : process.env.NVIDIA_API_KEY) },
    body: JSON.stringify(groq
      ? { model, messages, temperature: 0.5, max_completion_tokens: maxTokens, reasoning_effort: 'low', include_reasoning: false, stream: true }
      : { model, messages, temperature: 0.5, top_p: 0.95, max_tokens: maxTokens, chat_template_kwargs: { enable_thinking: false }, stream: true })
  });
  if (!res.ok) throw Object.assign(new Error('model'), { status: res.status });
  const reader = res.body.getReader();
  // sirf pehla packet kaafi nahi (usme khaali "role" hota hai), asli shabd aane tak ruko
  const text = new TextDecoder(), chunks = [];
  let head = '';
  while (!/"content":\s*"(?!")/.test(head)) {
    const { value, done } = await reader.read();
    if (done) throw new Error('empty');
    chunks.push(value);
    head += text.decode(value, { stream: true });
  }
  return { reader, chunks, ctl };
}

// Har sawaal pehle Groq (bahut tez). Limit khatam ya error ho to NVIDIA.
async function groqStart(messages, maxTokens, wait) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), wait);
  try { return await start(process.env.GROQ_MODEL || 'openai/gpt-oss-120b', messages, maxTokens, ctl, true); }
  catch (e) { ctl.abort(); throw e; }
  finally { clearTimeout(timer); }
}

async function answer(messages, long, groqMax) {
  const began = Date.now();
  if (process.env.GROQ_API_KEY) try { return await groqStart(messages, groqMax, 5000); }
  catch (e) { console.log('Groq failed:', e.status || e.message || e.name); }
  return fastest(messages, long ? 5000 : 1800, GIVE_UP - (Date.now() - began));
}

function fastest(messages, maxTokens, giveUp) {
  return new Promise((resolve, reject) => {
    const ctls = [];
    let pending = 0, done = false, second = false, status = 0;
    const end = () => { done = true; clearTimeout(hedge); clearTimeout(limit); };
    const run = (model) => {
      const ctl = new AbortController();
      ctls.push(ctl);
      pending++;
      start(model, messages, maxTokens, ctl).then((win) => {
        if (done) return ctl.abort();
        end();
        ctls.forEach(c => c !== ctl && c.abort());
        resolve(win);
      }, (e) => {
        pending--;
        status = e.status || status;
        if (done) return;
        if (!second) backup();
        else if (!pending) { end(); reject({ status: status || 502 }); }
      });
    };
    const backup = () => { if (!second && !done) { second = true; run(BACKUP()); } };
    const hedge = setTimeout(backup, HEDGE_AFTER);
    const limit = setTimeout(() => { end(); ctls.forEach(c => c.abort()); reject({ status: 504 }); }, giveUp);
    run(MAIN());
  });
}

export default async function handler(req) {
  if (req.method !== 'POST') return fail(405, 'Method not allowed');

  // Only logged-in users
  const idToken = (req.headers.get('authorization') || '').replace('Bearer ', '');
  if (!idToken) return fail(401, 'Please login first.');
  if (!await verified(idToken, new URL(req.url).origin + '/')) return fail(401, 'Please login again.');

  let messages;
  try { ({ messages } = await req.json()); } catch { return fail(400, 'Bad request'); }
  if (!Array.isArray(messages)) return fail(400, 'Bad request');
  messages = messages.slice(-6).filter(m => m && (m.role === 'user' || m.role === 'assistant'));
  messages = messages.map((m, i) => ({ role: m.role, content: String(m.content).slice(0, i === messages.length - 1 ? 30000 : 2000) }));
  if (!messages.length) return fail(400, 'Bad request');

  const q = messages.at(-1).content;
  // study sawaal = poora answer (master prompt). Hi, time, chhota/brief sawaal = Groq.
  const small = /^[\s\p{P}]*((hi+|hello|hey|thanks?|thank you|ok(ay)?|bye|good (morning|evening|night|afternoon)|how are you|namaste|kemon acho)\b|(what('?s| is)? )?(the |today'?s? )?(time|date|day)\b[^]{0,20}$)/iu.test(q) && q.length < 60;
  const brief = /\b[12]\s*marks?\b|\bbrief(ly)?\b|\bin short\b|\bshort answer\b|\bdefine\b|\bone line\b|संक्षेप/i.test(q) && q.length < 200;
  const long = !small && !brief;
  // chhote sawaal par bada MASTER prompt nahi bhejte, jawab jaldi shuru hota hai
  const now = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'short' });
  const clock = '\nCurrent date and time in India: ' + now + '. If asked the date or time, answer it in one line. You have no live weather data.';
  const system = { role: 'system', content: SYSTEM + (long ? MASTER : '') + FORMAT + clock };

  let win;
  try { win = await answer([system, ...messages], long, !long ? 1200 : /\b(8|10|12|15|16|20)\s*(marks?|নম্বর|अंक|नंबर)/i.test(q) ? 4500 : 2500); }
  catch (e) {
    return fail(e.status, e.status === 429 ? 'Too many questions at once. Wait a few seconds and tap retry.'
      : e.status === 504 ? 'The AI server is very busy right now. Please tap retry.'
      : 'AI server error (' + e.status + '). Try again later.');
  }

  const body = new ReadableStream({
    async pull(out) {
      if (win.chunks.length) { out.enqueue(win.chunks.shift()); return; }
      const { value, done } = await win.reader.read();
      if (done) out.close(); else out.enqueue(value);
    },
    cancel() { win.ctl.abort(); }
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' } });
}
