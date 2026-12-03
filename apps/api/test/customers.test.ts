import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, addMonths, startOfMonth, todayISO } from '@metra/finance-engine';
import { client, makeTestApp, setupOwner } from './helpers';

const today = todayISO();
const m = (k: number, day: number) => addDays(addMonths(startOfMonth(today), k), day - 1);

let ctx: Awaited<ReturnType<typeof makeTestApp>>;
let c: ReturnType<typeof client>;
let ref: any;
const ids: Record<string, string> = {};
const send = (method: 'PUT' | 'DELETE', url: string, body?: unknown) =>
  ctx.app.inject({ method, url, payload: body as object, headers: { cookie: c.cookie, 'x-requested-with': 'metra' } });

beforeAll(async () => {
  ctx = await makeTestApp();
  c = await setupOwner(ctx.app);
  ref = (await c.get('/api/reference')).json();
  ids.marketing = ref.departments.find((d: any) => d.name === 'Marketing').id;
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

const customer = async (name: string) => (await c.post('/api/customers', { name, email: `${name.toLowerCase()}@test.dev` })).json().id as string;
const subscribe = async (customerId: string, startedOn: string, extra: object = {}) => {
  const res = await c.post('/api/subscriptions', { customerId, productId: ids.product, amount: '100', startedOn, ...extra });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().id as string;
};

describe('SaaS metrics from subscription history', () => {
  it('computes churn, LTV, CAC from the last complete months', async () => {
    ids.product = (await c.post('/api/products', { name: 'Pro plan', pricingModel: 'subscription', defaultPrice: '100', billingInterval: 'monthly' })).json().id;
    const a = await customer('Alpha'), b = await customer('Beta'), g = await customer('Gamma');
    await subscribe(a, m(-3, 2));
    ids.betaSub = await subscribe(b, m(-3, 2), { status: 'cancelled', endedOn: m(-2, 10) });
    await subscribe(g, m(-2, 5));
    await c.post('/api/expenses', { occurredOn: m(-3, 3), amount: '600', description: 'Ads', departmentId: ids.marketing });

    const s = (await c.get('/api/saas?months=6')).json();
    expect(s.series).toHaveLength(6);
    expect(s.kpis.mrr).toMatchObject({ status: 'ok', value: 200 });
    expect(s.kpis.arr.value).toBe(2400);
    expect(s.kpis.activeCustomers.value).toBe(2);
    expect(s.kpis.arpu.value).toBe(100);
    expect(s.kpis.customerChurn.value).toBe(25); // 1 of 4 customer-months at start
    expect(s.kpis.revenueChurn.value).toBe(25);
    expect(s.kpis.ltv.value).toBe(400);
    expect(s.kpis.cac.value).toBe(200); // $600 / 3 new customers
    expect(s.kpis.ltvToCac.value).toBe(2);
    expect(s.kpis.paybackMonths.value).toBe(2);
    const feb = s.series.find((x: any) => x.month === m(-2, 1));
    expect(feb).toMatchObject({ newCustomers: 1, churnedCustomers: 1, startCustomers: 2, customerChurnPct: 50 });

    // the overview shows the same MRR
    expect((await c.get('/api/overview')).json().kpis.mrr).toMatchObject({ status: 'ok', value: 200 });
  });

  it('derives customer status from subscriptions', async () => {
    const list = (await c.get('/api/customers?sort=name')).json();
    expect(list.items.map((i: any) => [i.name, i.status])).toEqual([['Alpha', 'active'], ['Beta', 'churned'], ['Gamma', 'active']]);
    expect(list.counts.churned).toBe(1);
    const beta = list.items.find((i: any) => i.name === 'Beta');
    const resumed = await c.post(`/api/subscriptions/${ids.betaSub}/resume`);
    expect(resumed.json()).toMatchObject({ status: 'active', endedOn: null });
    expect((await c.get(`/api/customers/${beta.id}`)).json().customer.status).toBe('active');
    expect((await c.post(`/api/subscriptions/${ids.betaSub}/end`, { status: 'paused' })).json()).toMatchObject({ status: 'paused', endedOn: today });
    expect((await c.post(`/api/subscriptions/${ids.betaSub}/end`, {})).statusCode).toBe(409);
  });

  it('trials do not count toward MRR', async () => {
    const t = await customer('Trialist');
    await subscribe(t, today, { status: 'trialing', trialEndsOn: addDays(today, 14) });
    expect((await c.get(`/api/customers/${t}`)).json().customer.status).toBe('trial');
    const s = (await c.get('/api/saas')).json();
    expect(s.kpis.mrr.value).toBe(200);
    expect(s.kpis.trials.value).toBe(1);
  });

  it('a running subscription cannot have an end date in the past', async () => {
    const res = await c.post('/api/subscriptions', { customerId: ids.product, productId: ids.product, amount: '1', startedOn: m(-1, 1) });
    expect(res.statusCode).toBe(400); // customer id is not a customer
    const x = await customer('Xeno');
    const bad = await c.post('/api/subscriptions', { customerId: x, productId: ids.product, amount: '1', startedOn: m(-1, 1), endedOn: addDays(today, -1) });
    expect(bad.statusCode).toBe(400);
  });

  it('missing exchange rate makes MRR insufficient, not wrong', async () => {
    const e = await customer('Euro');
    const sub = await subscribe(e, m(-1, 1), { currency: 'EUR', amount: '90' });
    expect((await c.get('/api/saas')).json().kpis.mrr.status).toBe('insufficient_data');
    expect((await c.get('/api/overview')).json().kpis.mrr.status).toBe('insufficient_data');
    await c.post('/api/exchange-rates', { baseCode: 'EUR', rateDate: m(-1, 1), rate: '1.1' });
    expect((await c.get('/api/saas')).json().kpis.mrr.value).toBe(299);
    await send('DELETE', `/api/subscriptions/${sub}`);
  });
});

describe('customers', () => {
  it('detail shows lifetime revenue net of refunds', async () => {
    const id = await customer('Payer');
    const p = (await c.post('/api/income', { occurredOn: m(-1, 3), amount: '300', customerId: id, productId: ids.product, feeUsd: '9' })).json();
    await c.post('/api/income', { occurredOn: m(-1, 5), amount: '50', customerId: id, status: 'pending' });
    expect((await c.post(`/api/income/${p.id}/refunds`, { amount: '100', occurredOn: m(-1, 6) })).statusCode).toBe(201);
    const d = (await c.get(`/api/customers/${id}`)).json();
    expect(d.stats).toMatchObject({ lifetimeRevenueUsd: 200, paymentsCount: 1, firstPaymentOn: m(-1, 3) });
    expect(d.payments).toHaveLength(3);
    expect(d.customer.status).toBe('lead'); // no subscriptions: manual status
    expect((await send('PUT', `/api/customers/${id}`, { name: 'Payer Inc', status: 'active' })).json()).toMatchObject({ name: 'Payer Inc', status: 'active' });
  });

  it('validates email, blocks deleting a paying customer, search works', async () => {
    expect((await c.post('/api/customers', { name: 'X', email: 'nope' })).statusCode).toBe(400);
    const alpha = (await c.get('/api/customers?q=alph')).json().items[0];
    expect(alpha.name).toBe('Alpha');
    expect((await send('DELETE', `/api/customers/${alpha.id}`)).statusCode).toBe(409);
    const lead = await customer('Lead');
    expect((await send('DELETE', `/api/customers/${lead}`)).statusCode).toBe(200);
  });
});

describe('products', () => {
  it('profitability: revenue − fees − direct costs', async () => {
    await c.post('/api/expenses', { occurredOn: m(-1, 7), amount: '40', description: 'Bot hosting', productId: ids.product });
    const list = (await c.get(`/api/products?from=${m(-1, 1)}&to=${addDays(m(0, 1), -1)}`)).json();
    const pro = list.items.find((p: any) => p.id === ids.product);
    expect(pro).toMatchObject({ revenue: 200, fees: 9, refunds: 100, directCosts: 40, contribution: 151, buyers: 1, activeSubscriptions: 2, payingCustomers: 2 });
    expect(list.items.length).toBeGreaterThan(1); // default products are listed too
    const filtered = (await c.get(`/api/expenses?productId=${ids.product}`)).json();
    expect(filtered.items[0]).toMatchObject({ description: 'Bot hosting', productName: 'Pro plan' });
  });

  it('unique names, delete only unused products', async () => {
    expect((await c.post('/api/products', { name: 'pro PLAN' })).statusCode).toBe(409);
    expect((await send('DELETE', `/api/products/${ids.product}`)).statusCode).toBe(409);
    const archived = await send('PUT', `/api/products/${ids.product}`, { name: 'Pro plan', status: 'archived' });
    expect(archived.json().status).toBe('archived');
    const tmp = (await c.post('/api/products', { name: 'Temp' })).json();
    expect((await send('DELETE', `/api/products/${tmp.id}`)).statusCode).toBe(200);
  });

  it('every change is audited', async () => {
    const logs = (await c.get('/api/audit-logs?pageSize=200')).json();
    const types = new Set((logs.items ?? logs).map((l: any) => l.entityType));
    for (const t of ['customer', 'subscription', 'product']) expect(types.has(t)).toBe(true);
  });
});
