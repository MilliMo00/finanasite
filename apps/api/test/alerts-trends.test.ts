import { afterAll, beforeAll, expect, it } from 'vitest';
import { addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import { client, makeTestApp, setupOwner } from './helpers';

const thisMonth = startOfMonth(todayISO());
const md = (k: number, day: number) => `${addMonths(thisMonth, k).slice(0, 7)}-${String(day).padStart(2, '0')}`;
let t: Awaited<ReturnType<typeof makeTestApp>>;
let c2: ReturnType<typeof client>;
beforeAll(async () => {
t = await makeTestApp();
c2 = await setupOwner(t.app);
});
afterAll(async () => {
await t.app.close();
await t.sql.end();
});

it('flags a revenue drop, an expense spike and a loss in the last complete month', async () => {
  const r2 = (await c2.get('/api/reference')).json();
  const mkt = r2.categories.find((x: any) => x.name === 'Marketing' && !x.parentId).id;
  for (const k of [-4, -3, -2]) {
    await c2.post('/api/income', { occurredOn: md(k, 10), amount: '1000' });
    await c2.post('/api/expenses', { occurredOn: md(k, 11), amount: '300', description: 'Ads', categoryId: mkt });
  }
  await c2.post('/api/income', { occurredOn: md(-1, 10), amount: '400' });
  await c2.post('/api/expenses', { occurredOn: md(-1, 11), amount: '900', description: 'Ads', categoryId: mkt });
  const { alerts } = (await c2.get('/api/alerts')).json();
  const get = (code: string) => alerts.find((a: any) => a.code === code);
  expect(get('revenue_drop').params).toMatchObject({ revenue: 400, average: 1000, dropPct: 60 });
  expect(get('expense_spike').params).toMatchObject({ category: 'Marketing', spent: 900, average: 300 });
  expect(get('loss_last_month').params).toMatchObject({ loss: 500 });
});
