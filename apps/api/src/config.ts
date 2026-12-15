import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default('127.0.0.1'),
  DATABASE_URL: z.string().url(),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  /** Key for encrypting integration credentials at rest (any long random string). Connecting integrations is refused without it. */
  INTEGRATIONS_SECRET: z.string().min(32).optional(),
  /** Public base URL used to show webhook addresses (defaults to WEB_ORIGIN). */
  PUBLIC_URL: z.string().url().optional(),
  /** Claude API key for the in-app finance assistant. Without it the assistant is off. */
  ANTHROPIC_API_KEY: z.string().min(20).optional(),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    console.error('Invalid environment configuration:', z.prettifyError(parsed.error));
    process.exit(1);
  }
  return parsed.data;
}
