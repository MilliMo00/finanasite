/** Each test file resets its own schema (see db-reset.ts); only guard the target here. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://localhost:5432/metra_hub_test';
  if (!/_test\b/.test(url)) throw new Error(`Refusing to run tests against non-test database: ${url}`);
}
