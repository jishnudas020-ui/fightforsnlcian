export const config = { runtime: 'edge' };

// Firebase web key (public, same as in index.html)
const FIREBASE_KEY = 'AIzaSyCdXpZXxq3s0qOMJp_aV8fcCMEjCOb79EQ';
import { MASTER } from './_prompt.js';

const PROJECT = 'fight-for-eb493';
const PER_MESSAGE = 5, PER_DAY = 10, DAY = 24 * 60 * 60 * 1000;
const VISION_MODEL = () => process.env.NVIDIA_VISION_MODEL || 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';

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
- Never write code blocks or file names. Never say you are making a PDF.
- One-line studio tools (use only when they really help, each on its own line, never explain them):
  ::theme blue|green|maroon|classic  (first line after the title; sets heading colour and font)
  ::box Heading | text               (highlight one definition or rule)
  ::flow Step 1 > Step 2 > Step 3    (a process or hierarchy)
  Logo, header, footer and page numbers are added by the app on its own.
- Use only: ## headings, short paragraphs, - bullets, > key point, | tables |, and these text styles:
  **bold** for key terms, *italic* for case names, __underline__ sparingly for the main rule.
- Under a table you may add one line starting with "Caption: ".
- Never type the college logo, header, footer, contact line or page numbers.
- Length: 2 marks about 80 words, 5 marks about 300, 10 marks about 700, 16 marks about 1100. No marks given: about 500. Give a longer answer only if the user asks for more detail.
- Structure: short introduction, headings, provisions and case laws where relevant, conclusion.`;

const INSTA = 'https://www.instagram.com/fightforsnlcians';
const WHATSAPP = 'https://chat.whatsapp.com/IJzNTFSaSHAHOjfRZpsN6v?s=cl&p=a&iam=2';
const SITE = 'https://fightforsnlcians.vercel.app';
const fail = (status, message, headers) => Response.json({ error: { message } }, { status, headers });
const reply = (text) => new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });

// Ek hi token ko baar baar verify na karna pade (5 minute), isse har jawab jaldi shuru hota hai
const seen = new Map();
async function verify(idToken, origin) {
  const hit = seen.get(idToken);
  if (hit && hit.until > Date.now()) return hit.uid;
  const who = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_KEY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: origin },
    body: JSON.stringify({ idToken })
  });
  if (!who.ok) return '';
  const uid = (await who.json()).users?.[0]?.localId || '';
  if (seen.size > 500) seen.clear();
  if (uid) seen.set(idToken, { uid, until: Date.now() + 5 * 60 * 1000 });
  return uid;
}

/* Photo limit Firestore me rehta hai (aiUsage/{uid}), isliye phone ka data clear karne se reset nahi hota.
   firestore.rules wala block publish hona zaroori hai, warna photo band rahegi. */
const DOCS = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents';
async function usage(uid, idToken, origin) {
  const res = await fetch(DOCS + '/aiUsage/' + uid, { headers: { Authorization: 'Bearer ' + idToken, Referer: origin } });
  if (res.status === 404) return { n: 0, fresh: true, updateTime: null, until: 0 };
  if (!res.ok) throw new Error('usage read ' + res.status);
  const d = await res.json();
  const n = Number(d.fields?.n?.integerValue || 0);
  const start = Date.parse(d.fields?.start?.timestampValue || 0);
  const at = Date.parse(d.fields?.at?.timestampValue || 0);
  // 10 poore hue to 10vi photo se 24 ghante, warna pehli photo se 24 ghante
  const until = (n >= PER_DAY ? at : start) + DAY;
  const fresh = Date.now() >= until;
  return { n: fresh ? 0 : n, fresh, updateTime: d.updateTime, until: fresh ? 0 : until };
}
async function charge(uid, idToken, origin, use, count) {
  const name = 'projects/' + PROJECT + '/databases/(default)/documents/aiUsage/' + uid;
  const fields = { n: { integerValue: String(use.n + count) } };
  const stamps = [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }];
  if (use.fresh) stamps.push({ fieldPath: 'start', setToServerValue: 'REQUEST_TIME' });
  const res = await fetch(DOCS + ':commit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken, Referer: origin },
    body: JSON.stringify({ writes: [{
      update: { name, fields },
      updateMask: { fieldPaths: ['n'] },
      updateTransforms: stamps,
      // do tab se ek saath bhejne par limit cross na ho
      currentDocument: use.updateTime ? { updateTime: use.updateTime } : { exists: false }
    }] })
  });
  if (!res.ok) throw new Error('usage write ' + res.status);
}

const nvidia = (model, messages, extra) => fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.NVIDIA_API_KEY },
  body: JSON.stringify({ model, messages, top_p: 0.95, chat_template_kwargs: { enable_thinking: false }, ...extra })
});
const picture = (url) => ({ type: 'image_url', image_url: { url } });

async function answer(messages, images) {
  const main = process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b';
  const system = { role: 'system', content: SYSTEM + MASTER + FORMAT };
  const opts = { temperature: 0.6, max_tokens: 4096, stream: true };
  if (!images.length) return nvidia(main, [system, ...messages], opts);

  // Photo wala sawaal: vision model seedha jawab deta hai
  const text = messages.at(-1).content;
  const direct = await nvidia(VISION_MODEL(), [system, ...messages.slice(0, -1), { role: 'user', content: [{ type: 'text', text }, ...images.map(picture)] }], opts);
  if (direct.ok || direct.status === 429 || images.length === 1) return direct;

  // Agar ek request me kai photo na chale: har photo alag padho, phir main model se jawab
  const notes = await Promise.all(images.map(async (url, i) => {
    const r = await nvidia(VISION_MODEL(), [{ role: 'user', content: [{ type: 'text', text: 'Write down all the text in this photo exactly, then describe any diagram. Add nothing else.' }, picture(url)] }], { temperature: 0.2, max_tokens: 1200 });
    if (!r.ok) return null;
    return 'Photo ' + (i + 1) + ':\n' + ((await r.json()).choices?.[0]?.message?.content || '');
  }));
  if (notes.includes(null)) return direct;
  return nvidia(main, [system, ...messages.slice(0, -1), { role: 'user', content: text + '\n\nContent of the attached photos:\n' + notes.join('\n\n') }], opts);
}

/* Aam baaton ke ready-made jawab: AI call hi nahi hoti (token bachta hai, turant jawab) */
const CANNED = [
  [/^(h+i+|hello+|hey+|hlo|helo|namaste|namaskar|नमस्ते|हेलो|हाय|হ্যালো|হাই|নমস্কার|good (morning|afternoon|evening|night))( (bro|sir|ai|there))?$/, {
    en: 'Hello! I am Fight For SNLCians AI, I can help you solve your questions.',
    hi: 'नमस्ते! मैं Fight For SNLCians AI हूँ, पढ़ाई का कोई भी सवाल पूछिए।',
    hg: 'Hello! Main Fight For SNLCians AI hoon, padhai ka koi bhi sawaal poochiye.',
    bn: 'নমস্কার! আমি Fight For SNLCians AI, পড়াশোনার যেকোনো প্রশ্ন করুন।' }],
  [/^((hi|hello|hey) )?(how are (you|u)|how r u|kaise ho|kaisa hai|कैसे हो|कैसे हैं आप|kemon acho|কেমন আছো|কেমন আছেন|what'?s up|wassup)$/, {
    en: 'I am doing well, thank you! Which subject shall we study today?',
    hi: 'मैं ठीक हूँ, धन्यवाद! आज कौन सा विषय पढ़ें?',
    hg: 'Main theek hoon, thank you! Aaj kaunsa subject padhein?',
    bn: 'আমি ভালো আছি, ধন্যবাদ! আজ কোন বিষয় পড়বেন?' }],
  [/^(thanks|thank you|thank u|thx|tysm|thanks a lot|dhanyavad|shukriya|धन्यवाद|ধন্যবাদ)( (bro|sir|ai))?$/, {
    en: 'You are welcome! Best of luck with your studies.', hi: 'आपका स्वागत है! पढ़ाई के लिए शुभकामनाएँ।',
    hg: 'Welcome! Padhai ke liye best of luck.', bn: 'স্বাগতম! পড়াশোনার জন্য শুভকামনা।' }],
  [/^(bye+|good ?bye|see you|tata|अलविदा|বিদায়)$/, {
    en: 'Bye! Come back whenever you have a question.', hi: 'फिर मिलेंगे! कोई सवाल हो तो आइए।',
    hg: 'Bye! Koi sawaal ho to aa jaana.', bn: 'বিদায়! প্রশ্ন থাকলে আবার আসবেন।' }],
  [/^(who are (you|u)|what is your name|tum kaun ho|aap kaun ho|तुम कौन हो|आप कौन हैं|তুমি কে|আপনি কে)$/, {
    en: 'I am Fight For SNLCians AI, made for students of Surendranath Law College.',
    hi: 'मैं Fight For SNLCians AI हूँ, सुरेंद्रनाथ लॉ कॉलेज के छात्रों के लिए।',
    hg: 'Main Fight For SNLCians AI hoon, Surendranath Law College ke students ke liye.',
    bn: 'আমি Fight For SNLCians AI, সুরেন্দ্রনাথ ল কলেজের ছাত্রছাত্রীদের জন্য।' }],
  [/^((what('| i)?s|how('| i)?s) )?(the )?(today'?s |todays )?weather( (today|now|like|like today))?$|^(aaj )?(ka |aaj ka )?(weather|mausam)( kaisa hai| kya hai)?$|^आज का (weather|वेदर|मौसम)( क्या है)?$|^(tell me a joke|joke sunao|movie suggest karo)$/, {
    en: 'I am made only for academic answers related to your studies, please don\'t waste time.',
    hi: 'मैं सिर्फ़ आपकी पढ़ाई से जुड़े जवाब देने के लिए बना हूँ, कृपया समय बर्बाद न करें।',
    hg: 'Main sirf aapki padhai se jude jawab dene ke liye bana hoon, please time waste na karein.',
    bn: 'আমি শুধু পড়াশোনা সংক্রান্ত উত্তরের জন্য, অনুগ্রহ করে সময় নষ্ট করবেন না।' }],
  [/^(which (is (the )?)?(best )?(law )?college( is (the )?best)?|(sabse )?(best|accha) (law )?college (kaun ?sa|konsa) hai|(सबसे )?(अच्छा|बेस्ट) (लॉ )?कॉलेज कौन सा है|कौन सा (लॉ )?कॉलेज (सबसे )?(अच्छा|बेस्ट) है)$/, {
    en: 'I cannot search the internet, so I will not guess a ranking. Please check the latest NIRF law ranking.',
    hi: 'मैं इंटरनेट पर खोज नहीं सकता, इसलिए रैंकिंग का अंदाज़ा नहीं लगाऊँगा। नई NIRF लॉ रैंकिंग देखें।',
    hg: 'Main internet search nahi kar sakta, isliye ranking guess nahi karunga. Latest NIRF law ranking dekhiye.',
    bn: 'আমি ইন্টারনেটে খুঁজতে পারি না, তাই র‍্যাঙ্কিং আন্দাজ করব না। সর্বশেষ NIRF ল র‍্যাঙ্কিং দেখুন।' }]
];
const lang = (q) => /[\u0900-\u097F]/.test(q) ? 'hi' : /[\u0980-\u09FF]/.test(q) ? 'bn' : /\b(hai|ho|kya|kaun|kaisa|kaise|sunao|karo|konsa|mausam|namaste|dhanyavad|shukriya|namaskar)\b/.test(q) ? 'hg' : 'en';
function canned(q) {
  const bare = q.replace(/[\s!.?,।]+$/u, '').replace(/[,!]/g, '').replace(/\s+/g, ' ');
  const hit = CANNED.find(([re]) => re.test(bare));
  return hit ? hit[1][lang(bare)] : '';
}

export default async function handler(req) {
  if (req.method !== 'POST') return fail(405, 'Method not allowed');

  // Only logged-in users
  const idToken = (req.headers.get('authorization') || '').replace('Bearer ', '');
  if (!idToken) return fail(401, 'Please login first.');
  const origin = new URL(req.url).origin + '/';
  const uid = await verify(idToken, origin);
  if (!uid) return fail(401, 'Please login again.');

  let messages, images;
  try { ({ messages, images = [] } = await req.json()); } catch { return fail(400, 'Bad request'); }
  if (!Array.isArray(messages) || !messages.length || !Array.isArray(images)) return fail(400, 'Bad request');
  if (images.length > PER_MESSAGE) return fail(400, 'You can send up to ' + PER_MESSAGE + ' photos at a time.');
  if (images.some(u => typeof u !== 'string' || u.length > 400000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(u))) return fail(400, 'Only photos can be sent.');
  messages = messages.slice(-6).filter(m => m && (m.role === 'user' || m.role === 'assistant'));
  // naya sawaal (jaise lamba paste) poora jaaye, purane messages chhote
  messages = messages.map((m, i) => ({ role: m.role, content: String(m.content).slice(0, i === messages.length - 1 ? 30000 : 6000) }));
  if (!messages.length) return fail(400, 'Bad request');

  const q = (messages.at(-1)?.content || '').trim().toLowerCase();
  const before = messages.slice(-5, -1).map(m => m.content).join(' ').toLowerCase();
  const brand = /fight\s*f|snlc|your|official/.test(q);
  const short = q.length < 120;
  const number = '+91 8637894005';
  let quick = '';
  if (images.length) quick = '';
  else if (canned(q)) quick = canned(q);
  else if (short) {
    // also matches typos such as "instgram" or "instagarm"
    if (/\binsta\b|\binst[a-z]*g[a-z]*m/.test(q) && (brand || q.split(/\s+/).length <= 4 || /fight|snlc/.test(before))) quick = '[Fight For SNLCians Instagram](' + INSTA + ')';
    else if (/whats ?app/.test(q) && /channel|group|link/.test(q) && (brand || q.split(/\s+/).length <= 4)) quick = '**[Fight For SNLCians WhatsApp Channel](' + WHATSAPP + ')**';
    else if (brand && /web ?site/.test(q)) quick = 'Our official website is [fightforsnlcians.vercel.app](' + SITE + ')';
    else if (/jishnu|\b(his|founder|founder's)\b/.test(q) && /number|contact|phone|\bno\b/.test(q) && /jishnu|founder|fight|snlc/.test(q + ' ' + before)) quick = 'Jishnu Das: ' + number;
    else if (/founder/.test(q) && (brand || /^who is (the )?founder\W*$/.test(q))) quick = 'Jishnu Das is the founder of Fight For SNLCians.';
    else if (/(contact|talk to|reach).*(support|admin|team|you)\b|support (number|team)|(your|snlcians?) customer (care|support)/.test(q)) quick = 'You can contact Jishnu Das: ' + number;
  }
  if (quick) return reply(quick);

  let use = null;
  const head = { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' };
  if (images.length) {
    try { use = await usage(uid, idToken, origin); }
    catch { return fail(503, 'Photo upload is not available right now. Please type your question.'); }
    const left = PER_DAY - use.n;
    if (images.length > left) {
      const when = new Date(use.until).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
      return fail(429, left > 0 ? 'Only ' + left + ' photo(s) left today.' : 'Daily limit of ' + PER_DAY + ' photos reached. Try again after ' + when + '.',
        { 'X-Photos-Left': String(Math.max(0, left)), 'X-Photos-Until': String(use.until) });
    }
  }

  const res = await answer(messages, images);
  if (!res.ok) return fail(res.status, res.status === 429 ? 'Too many questions at once. Wait a few seconds and tap retry.' : 'AI server error (' + res.status + '). Try again later.');

  // limit tabhi katta hai jab AI ne photo le li
  if (use) {
    try { await charge(uid, idToken, origin, use, images.length); }
    catch { res.body?.cancel(); return fail(503, 'Photo upload is not available right now. Please try again.'); }
    const total = use.n + images.length;
    head['X-Photos-Left'] = String(PER_DAY - total);
    head['X-Photos-Until'] = String(total >= PER_DAY || use.fresh ? Date.now() + DAY : use.until);
  }
  return new Response(res.body, { headers: head });
}
