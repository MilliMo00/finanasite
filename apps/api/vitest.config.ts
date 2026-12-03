import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost:5432/metra_hub_test',
      WEB_ORIGIN: 'http://localhost:5173',
    },
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
