import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  IMPORT_FIELDS, importRequestSchema, PAYMENT_METHODS, type ImportEntity, type ImportRequest,
} from '@metra/shared';
import { normalizeAmount, normalizeDate, parseCsv } from '@metra/finance-engine';
import type { Db, Tx } from '../../db/client';
import {
  categories, customers, departments, expenses, importBatches, importedRecords, payments, products,
} from '../../db/schema';
import { auditCtx, WRITE_ROLES } from '../../plugins/auth';
import { insertAudited } from '../../lib/audited';
import { writeAudit, type AuditContext } from '../../lib/audit';
import { AppError, badRequest } from '../../lib/errors';
import { buildPayment } from '../finance/income';
import { buildExpense } from '../finance/expenses';

const MAX_ROWS = 10_000;

export interface ImportRowResult {
  row: number;
  status: 'ok' | 'duplicate' | 'error';
  message?: string;
  externalId: string;
  summary: { date?: string; description?: string; amount?: string; currency?: string };
}

class PreviewRollback extends Error {}

const STATUS_MAP: Record<string, string> = {
  completed: 'completed', complete: 'completed', paid: 'completed', succeeded: 'completed', success: 'completed', settled: 'completed',
  pending: 'pending', processing: 'pending', failed: 'failed', declined: 'failed', cancelled: 'cancelled', canceled: 'cancelled',
};

const key = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

function normalizeMethod(v: string) {
  const m = key(v).replace(/[\s-]+/g, '_');
  if (!m) return null;
  if ((PAYMENT_METHODS as readonly string[]).includes(m)) return m;
  if (['bank', 'wire', 'sepa', 'transfer'].includes(m)) return 'bank_transfer';
  if (['visa', 'mastercard', 'credit_card', 'debit_card'].includes(m)) return 'card';
  if (['usdt', 'usdc', 'btc', 'eth'].includes(m)) return 'crypto';
  return 'other';
}

/** Lookups for resolving names in CSV cells to ids. */
async function loadLookups(tx: Tx, org: string) {
  const [custs, prods, cats, depts] = await Promise.all([
    tx.select({ id: customers.id, name: customers.name, email: customers.email }).from(customers).where(and(eq(customers.organizationId, org), isNull(customers.deletedAt))),
    tx.select({ id: products.id, name: products.name }).from(products).where(and(eq(products.organizationId, org), isNull(products.deletedAt))),
    tx.select().from(categories).where(eq(categories.organizationId, org)),
    tx.select({ id: departments.id, name: departments.name }).from(departments).where(eq(departments.organizationId, org)),
  ]);
  const customerBy = new Map<string, string>();
  for (const c of custs) {
    customerBy.set(key(c.name), c.id);
    if (c.email) customerBy.set(key(c.email), c.id);
  }
  return {
    customerBy,
    productBy: new Map(prods.map((p) => [key(p.name), p.id])),
    incomeCatBy: new Map(cats.filter((c) => c.kind === 'income').map((c) => [key(c.name), c.id])),
    expenseCatBy: new Map(cats.filter((c) => c.kind === 'expense' && !c.parentId).map((c) => [key(c.name), c.id])),
    subcatBy: new Map(cats.filter((c) => c.kind === 'expense' && c.parentId).map((c) => [`${c.parentId}|${key(c.name)}`, c.id])),
    departmentBy: new Map(depts.map((d) => [key(d.name), d.id])),
  };
}

/** Turn one CSV row into an API input object (or throw a user-facing message). */
function rowToInput(entity: ImportEntity, get: (f: string) => string, lk: Awaited<ReturnType<typeof loadLookups>>) {
  const occurredOn = normalizeDate(get('occurredOn'));
  if (!occurredOn) throw new Error(`Unrecognised date "${get('occurredOn')}"`);
  const amountRaw = normalizeAmount(get('amount'));
  if (amountRaw === null) throw new Error(`Unrecognised amount "${get('amount')}"`);
  const currency = get('currency').toUpperCase() || 'USD';
  const fxRate = get('fxRate') ? normalizeAmount(get('fxRate')) : null;
  const notes = get('notes') || null;

  if (entity === 'income') {
    if (amountRaw.startsWith('-')) throw new Error('Negative amount — record refunds from the payment instead');
    const statusKey = key(get('status'));
    const status = statusKey ? STATUS_MAP[statusKey] : 'completed';
    if (!status) throw new Error(`Unknown status "${get('status')}"`);
    const customer = get('customer');
    const product = get('product');
    const category = get('category');
    const customerId = customer ? lk.customerBy.get(key(customer)) : null;
    const productId = product ? lk.productBy.get(key(product)) : null;
    const categoryId = category ? lk.incomeCatBy.get(key(category)) : null;
    if (product && !productId) throw new Error(`Unknown product "${product}"`);
    if (category && !categoryId) throw new Error(`Unknown revenue category "${category}"`);
    const fee = get('feeUsd') ? normalizeAmount(get('feeUsd')) : null;
    return {
      input: {
        occurredOn, amount: amountRaw, currency, fxRate, feeUsd: fee?.replace('-', '') ?? null, status,
        customerId: customerId ?? null, productId: productId ?? null, categoryId: categoryId ?? null,
        description: get('description') || null, paymentMethod: normalizeMethod(get('paymentMethod')), notes,
        transactionReference: get('externalId') || null,
      },
      warning: customer && !customerId ? `Customer "${customer}" not found — imported without customer` : undefined,
    };
  }

  // Expenses: bank exports often show spending as negative numbers; the sign is ignored.
  const category = get('category');
  const subcategory = get('subcategory');
  const department = get('department');
  const categoryId = category ? lk.expenseCatBy.get(key(category)) : null;
  if (category && !categoryId) throw new Error(`Unknown category "${category}"`);
  const subcategoryId = subcategory && categoryId ? lk.subcatBy.get(`${categoryId}|${key(subcategory)}`) : null;
  if (subcategory && !subcategoryId) throw new Error(`Unknown subcategory "${subcategory}"`);
  const departmentId = department ? lk.departmentBy.get(key(department)) : null;
  if (department && !departmentId) throw new Error(`Unknown department "${department}"`);
  const description = get('description');
  if (!description) throw new Error('Description is empty');
  return {
    input: {
      occurredOn, amount: amountRaw.replace('-', ''), currency, fxRate, description,
      categoryId: categoryId ?? null, subcategoryId: subcategoryId ?? null, departmentId: departmentId ?? null,
      vendorName: get('vendor') || null, paymentMethod: normalizeMethod(get('paymentMethod')),
      responsiblePerson: get('responsiblePerson') || null, notes, status: 'paid',
    },
    warning: undefined,
  };
}

/**
 * Validate (and, when commit=true, import) a CSV. Duplicates are detected by external id:
 * the mapped ID column, or a content hash of the row when the file has no ID column.
 */
export async function runImport(db: Db, req: ImportRequest, ctx: AuditContext & { organizationId: string; userId: string }, commit: boolean) {
  const { headers, rows } = parseCsv(req.csv);
  if (!rows.length) throw badRequest('The file has no data rows');
  if (rows.length > MAX_ROWS) throw badRequest(`At most ${MAX_ROWS} rows per import`);
  const fields = IMPORT_FIELDS[req.entityType];
  const colIndex = new Map<string, number>();
  for (const [field, header] of Object.entries(req.mapping)) {
    if (!header) continue;
    const i = headers.indexOf(header);
    if (i < 0) throw badRequest(`Column "${header}" is not in the file`);
    colIndex.set(field, i);
  }
  const missing = fields.filter((f) => f.required && !colIndex.has(f.field)).map((f) => f.label);
  if (missing.length) throw badRequest(`Map the required columns: ${missing.join(', ')}`);

  const org = ctx.organizationId;
  const results: ImportRowResult[] = [];
  let batchId: string | null = null;

  try {
    await db.transaction(async (tx) => {
      const lk = await loadLookups(tx, org);
      const ids = rows.map((cells) => {
        const explicit = colIndex.has('externalId') ? (cells[colIndex.get('externalId')!] ?? '').trim() : '';
        if (explicit) return explicit;
        const content = [...colIndex.entries()].sort().map(([, i]) => (cells[i] ?? '').trim()).join('|');
        return `hash:${createHash('sha256').update(content).digest('hex').slice(0, 32)}`;
      });
      const existing = new Set(
        (await tx.select({ e: importedRecords.externalId }).from(importedRecords).where(and(
          eq(importedRecords.organizationId, org), eq(importedRecords.source, 'csv_import'),
          eq(importedRecords.entityType, req.entityType), inArray(importedRecords.externalId, [...new Set(ids)]),
        ))).map((r) => r.e),
      );

      const [batch] = await tx.insert(importBatches).values({
        organizationId: org, source: 'csv_import', entityType: req.entityType, fileName: req.fileName ?? null,
        totalRows: rows.length, createdBy: ctx.userId,
      }).returning();
      batchId = batch!.id;

      const seen = new Set<string>();
      for (let i = 0; i < rows.length; i++) {
        const cells = rows[i]!;
        const get = (f: string) => (colIndex.has(f) ? (cells[colIndex.get(f)!] ?? '').trim() : '');
        const externalId = ids[i]!;
        const summary = { date: get('occurredOn'), description: get('description') || get('customer') || get('vendor'), amount: get('amount'), currency: get('currency') || 'USD' };
        const rowNo = i + 2; // +1 header, +1 human numbering
        if (existing.has(externalId) || seen.has(externalId)) {
          results.push({ row: rowNo, status: 'duplicate', message: existing.has(externalId) ? 'Already imported' : 'Repeated in this file', externalId, summary });
          continue;
        }
        seen.add(externalId);
        try {
          await tx.transaction(async (sp) => {
            const { input, warning } = rowToInput(req.entityType, get, lk);
            const common = { organizationId: org, source: 'csv_import' as const, externalId, importBatchId: batchId, createdBy: ctx.userId };
            let entityId: string;
            if (req.entityType === 'income') {
              const values = await buildPayment(sp, org, input);
              entityId = (await insertAudited<{ id: string }>(sp, payments, { ...values, ...common }, ctx, 'payment')).id;
            } else {
              const values = await buildExpense(sp, org, input, ctx);
              entityId = (await insertAudited<{ id: string }>(sp, expenses, { ...values, ...common }, ctx, 'expense')).id;
            }
            await sp.insert(importedRecords).values({
              organizationId: org, source: 'csv_import', entityType: req.entityType, externalId, entityId, importBatchId: batchId,
              payloadHash: createHash('sha256').update(cells.join('\u0001')).digest('hex'),
            });
            results.push({ row: rowNo, status: 'ok', message: warning, externalId, summary });
          });
        } catch (e) {
          const msg = e instanceof AppError
            ? (e.details && typeof e.details === 'object' ? Object.values(e.details as Record<string, string[]>).flat()[0] : null) ?? e.message
            : e instanceof Error && !('code' in e) ? e.message : 'Could not import this row';
          results.push({ row: rowNo, status: 'error', message: String(msg), externalId, summary });
        }
      }

      const counts = {
        importedRows: results.filter((r) => r.status === 'ok').length,
        skippedRows: results.filter((r) => r.status === 'duplicate').length,
        errorRows: results.filter((r) => r.status === 'error').length,
      };
      await tx.update(importBatches).set({
        ...counts, status: 'completed', completedAt: new Date(),
        errors: results.filter((r) => r.status === 'error').slice(0, 500).map((r) => ({ row: r.row, message: r.message ?? '' })),
      }).where(eq(importBatches.id, batchId));
      await writeAudit(tx, ctx, { action: 'import', entityType: req.entityType, entityId: batchId, metadata: { fileName: req.fileName, ...counts, totalRows: rows.length } });
      if (!commit) throw new PreviewRollback();
    });
  } catch (e) {
    if (!(e instanceof PreviewRollback)) throw e;
    batchId = null;
  }

  return {
    batchId,
    committed: commit,
    totals: {
      rows: rows.length,
      ok: results.filter((r) => r.status === 'ok').length,
      duplicates: results.filter((r) => r.status === 'duplicate').length,
      errors: results.filter((r) => r.status === 'error').length,
    },
    results,
  };
}

export default async function importRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.addHook('preHandler', app.requireRole(...WRITE_ROLES));
  const bodyLimit = 6 * 1024 * 1024;
  const ctxOf = (req: Parameters<typeof auditCtx>[0]) => ({ ...auditCtx(req), organizationId: req.auth!.organizationId, userId: req.auth!.userId });

  app.post('/preview', { bodyLimit }, async (req) => runImport(db, importRequestSchema.parse(req.body), ctxOf(req), false));
  app.post('/commit', { bodyLimit }, async (req) => runImport(db, importRequestSchema.parse(req.body), ctxOf(req), true));
  app.get('/', async (req) =>
    db.select().from(importBatches).where(eq(importBatches.organizationId, req.auth!.organizationId)).orderBy(desc(importBatches.createdAt)).limit(50),
  );
}
