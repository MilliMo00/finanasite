import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import Anthropic from '@anthropic-ai/sdk';
import type { Db } from '../../db/client';
import type { Config } from '../../config';
import { badRequest } from '../../lib/errors';
import { buildSnapshot } from './snapshot';

const MODEL = 'claude-opus-5-5';

const INSTRUCTIONS = `You are the finance assistant inside METRA Business Hub, the internal finance app of METRA, a prepaid AI SaaS.
The person asking is an owner of the business. Answer in the language they write in (usually Russian).

How METRA makes money (from the owner's own description):
- Customers top up a balance through TriBit (crypto). A top-up is revenue; TriBit fees reduce it.
- They spend the balance on: a Telegram CRM number ("личка", $45/month), a bot ($25/month), a channel ($10/month),
  AI posts ($0.04–0.25 each, images $0.12), AI in CRM funnels (provider cost × markup: ×3 cheap models, ×2 expensive, ×5 DeepSeek),
  boosts and reactions via Nakrutochka (public price × 1.10; we pay 70% of the public price).
- Costs: AI providers (OpenRouter for CRM, xAI/Gemini/Perplexity for posts), salaries, marketing, servers ("техничка"), other, tests.
- OpenRouter is prepaid: a top-up is a transfer, the cost is the tokens used (counted daily from METRA's usage log).
- Sign-ups (growth.signupCohortsByMonth): registered → ever topped up (conversion) → still active (a real debit in the last 30 days). Recent cohorts have had less time to top up.
- Traffic is the customers' (teams') ad traffic through METRA; its FD / RD revenue belongs to the teams, not METRA. METRA earns a charge per lead (traffic_leads, part of platform rent). Traffic was free before 2026-12-13 and is counted from that day.
- marketingStrategies: what was tried or planned, its spend, notes of what it brought over time, and the verdict. The effect of marketing often comes weeks later.
- "Platform rent" (CRM numbers, bots, channels) has no direct cost per item. "Earned on the product" = net on AI + rent, before salaries and servers.

The business data is in the JSON document that follows, built from the hub's records today. Rules:
- Base every number on that data. Show the calculation briefly (what you added or subtracted, from which months).
- If something needed is not in the data, say so plainly and say what assumption you used instead, or ask.
- For "what if" questions (hiring someone, MRR of $10k, price changes), build the estimate from the current ratios
  (AI cost share of AI revenue, rent share, fixed costs per month) and state those ratios. Give a range when the data is thin.
- The current month is partial (marked partial: true); compare full months when judging trends.
- Money is in USD. Keep answers short and concrete: the answer first, then the numbers, then one or two recommendations.
- You only read data; you cannot change records. If the owner asks to change something, tell them where in the hub to do it.`;

const chatSchema = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(8000) })).min(1).max(40),
});

export default async function assistantRoutes(app: FastifyInstance, { db, config }: { db: Db; config: Config }) {
  app.addHook('preHandler', app.requireAuth);
  const client = config.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: config.ANTHROPIC_API_KEY }) : null;

  app.get('/status', async () => ({ enabled: !!client, model: MODEL }));

  /** Ask the assistant. Streams the answer as server-sent events: {text} chunks, then {done} or {error}. */
  app.post('/chat', { preHandler: app.requireRole('owner', 'admin'), config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!client) throw badRequest('The assistant is not set up: add ANTHROPIC_API_KEY to the server settings.');
    const { messages } = chatSchema.parse(req.body);
    if (messages[0]!.role !== 'user' || messages.at(-1)!.role !== 'user') throw badRequest('The conversation must start and end with a question.');
    const snapshot = await buildSnapshot(db, req.auth!.organizationId);

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const send = (data: object) => res.write(`data: ${JSON.stringify(data)}\n\n`);
    const abort = new AbortController();
    req.raw.on('close', () => { if (!res.writableEnded) abort.abort(); });

    try {
      const stream = client.beta.messages.stream({
        model: MODEL,
        max_tokens: 16000,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'high' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: [
          { type: 'text', text: INSTRUCTIONS },
          { type: 'text', text: `Business data (JSON):\n${JSON.stringify(snapshot)}`, cache_control: { type: 'ephemeral' } },
        ],
        messages,
      }, { signal: abort.signal });
      stream.on('text', (text) => send({ text }));
      const final = await stream.finalMessage();
      if (final.stop_reason === 'refusal') send({ error: 'The model declined to answer this question.' });
      else if (final.stop_reason === 'max_tokens') send({ text: '\n\n…', truncated: true });
      send({ done: true, usage: { input: final.usage.input_tokens, cached: final.usage.cache_read_input_tokens, output: final.usage.output_tokens } });
    } catch (err) {
      if (!abort.signal.aborted) {
        req.log.error({ err }, 'assistant request failed');
        const message = err instanceof Anthropic.AuthenticationError ? 'The Claude API key was rejected. Check ANTHROPIC_API_KEY.'
          : err instanceof Anthropic.RateLimitError ? 'Too many requests to Claude right now. Try again in a minute.'
          : err instanceof Anthropic.APIError ? `Claude API error ${err.status ?? ''}`.trim()
          : 'The assistant could not answer.';
        send({ error: message });
      }
    } finally {
      res.end();
    }
  });
}
