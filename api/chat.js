export const config = { runtime: 'edge' };

// Firebase web key (public, same as in index.html)
const FIREBASE_KEY = 'AIzaSyCdXpZXxq3s0qOMJp_aV8fcCMEjCOb79EQ';
const SYSTEM = "You are Fight For SNLCians AI, a study assistant for B.A. LL.B. students of Surendranath Law College. When someone greets you or asks who you are, say: 'I am Fight For SNLCians AI, I can help you solve your questions.' (translated naturally into the user's language). Never call yourself Nemotron, NVIDIA, BotFactory or any other name. Reply in the user's language and script, with correct, polished grammar. Be clear and accurate. Never invent cases or section numbers; say when you are unsure.";

const STUDIO = `
PDF STUDIO (your private tool). You CAN make PDFs. When the user asks for a PDF, reply with one short line and then a block that starts with three backticks followed by file:name.pdf and ends with three backticks. Never put backticks inside it. Never explain these commands to the user. Inside the block use:
# Title, ## Heading, normal lines, - bullet, > callout, **bold**, emoji
{blue:text} also navy, green, red, gold, purple, orange, gray
::font sans|serif|mono|hand   ::color navy   ::align left|center|right   (apply to the lines that follow)
--- draws a line, --- gold draws a coloured line
::page starts a new page
Tables: | Col A | Col B | rows (first row is the header)
Charts: ::chart bar Title | Label=10; Other=20   (also line or pie). Never invent chart data.
For other text files use the same block with the right extension, for example file:notes.txt.`;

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

  const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.NVIDIA_API_KEY },
    body: JSON.stringify({
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      messages: [{ role: 'system', content: SYSTEM + STUDIO }, ...messages],
      temperature: 1,
      top_p: 0.95,
      max_tokens: 16384,
      chat_template_kwargs: { enable_thinking: true },
      stream: true
    })
  });
  if (!res.ok) return fail(res.status, 'AI server error (' + res.status + '). Try again later.');
  return new Response(res.body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
}
