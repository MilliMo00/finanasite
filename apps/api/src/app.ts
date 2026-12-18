import Fastify, { type FastifyError } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { ZodError, z } from 'zod';
import type { Config } from './config';
import type { Db } from './db/client';
import { AppError } from './lib/errors';
import authPlugin from './plugins/auth';
import authRoutes from './modules/auth/routes';
import systemRoutes from './modules/system/routes';
import assistantRoutes from './modules/assistant/routes';
import integrationRoutes, { webhookRoutes } from './modules/integrations/routes';
import multipart from '@fastify/multipart';
import referenceRoutes from './modules/reference/routes';
import accountRoutes from './modules/finance/accounts';
import incomeRoutes from './modules/finance/income';
import expenseRoutes from './modules/finance/expenses';
import cryptoRoutes from './modules/finance/crypto';
import attachmentRoutes from './modules/finance/attachments';
import importRoutes from './modules/imports/routes';
import overviewRoutes from './modules/overview/routes';
import metricsRoutes from './modules/growth/metrics';
import recurringRoutes from './modules/planning/recurring';
import plannedRoutes, { calendarRoutes } from './modules/planning/planned';
import budgetRoutes from './modules/planning/budgets';
import forecastRoutes from './modules/planning/forecast';
import customerRoutes from './modules/customers/customers';
import subscriptionRoutes from './modules/customers/subscriptions';
import productRoutes from './modules/customers/products';
import saasRoutes from './modules/customers/saas';
import { campaignRoutes, contentProjectRoutes, contentRoutes, infrastructureRoutes, marketingRoutes } from './modules/operations/growth';
import { employeeRoutes, teamRoutes } from './modules/operations/team';
import { partnerRoutes } from './modules/operations/partners';
import { alertRoutes, exportRoutes, reportRoutes } from './modules/reports/routes';
import metraRoutes from './modules/metra/routes';

export async function buildApp({ db, config }: { db: Db; config: Config }) {
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: config.NODE_ENV === 'production' ? 'info' : 'warn' },
    trustProxy: config.NODE_ENV === 'production',
    bodyLimit: 1024 * 1024,
  });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(multipart);
  await app.register(authPlugin, { db, config });

  app.setErrorHandler((err: FastifyError | AppError | ZodError, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: { code: 'validation_error', message: 'Some fields are invalid', details: z.flattenError(err).fieldErrors },
      });
    }
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    const status = (err as FastifyError).statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({
      error: { code: status === 429 ? 'rate_limited' : 'error', message: status >= 500 ? 'Internal server error' : err.message },
    });
  });

  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: { code: 'not_found', message: 'Route not found' } }));

  await app.register(systemRoutes, { prefix: '/api', db });
  await app.register(authRoutes, { prefix: '/api/auth', db, config });
  await app.register(integrationRoutes, { prefix: '/api/integrations', db, config });
  await app.register(webhookRoutes, { prefix: '/api/webhooks', db, config });
  await app.register(referenceRoutes, { prefix: '/api', db });
  await app.register(accountRoutes, { prefix: '/api', db });
  await app.register(incomeRoutes, { prefix: '/api/income', db });
  await app.register(expenseRoutes, { prefix: '/api/expenses', db });
  await app.register(cryptoRoutes, { prefix: '/api/crypto', db });
  await app.register(attachmentRoutes, { prefix: '/api/attachments', db });
  await app.register(importRoutes, { prefix: '/api/imports', db });
  await app.register(overviewRoutes, { prefix: '/api/overview', db });
  await app.register(metricsRoutes, { prefix: '/api/metrics', db });
  await app.register(recurringRoutes, { prefix: '/api/recurring', db });
  await app.register(plannedRoutes, { prefix: '/api/planned', db });
  await app.register(calendarRoutes, { prefix: '/api/calendar', db });
  await app.register(budgetRoutes, { prefix: '/api/budgets', db });
  await app.register(forecastRoutes, { prefix: '/api/forecast', db });
  await app.register(customerRoutes, { prefix: '/api/customers', db });
  await app.register(subscriptionRoutes, { prefix: '/api/subscriptions', db });
  await app.register(productRoutes, { prefix: '/api/products', db });
  await app.register(saasRoutes, { prefix: '/api/saas', db });
  await app.register(marketingRoutes, { prefix: '/api/marketing', db });
  await app.register(campaignRoutes, { prefix: '/api/campaigns', db });
  await app.register(contentRoutes, { prefix: '/api/content', db });
  await app.register(contentProjectRoutes, { prefix: '/api/content-projects', db });
  await app.register(infrastructureRoutes, { prefix: '/api/infrastructure', db });
  await app.register(teamRoutes, { prefix: '/api/team', db });
  await app.register(employeeRoutes, { prefix: '/api/employees', db });
  await app.register(partnerRoutes, { prefix: '/api/partners', db });
  await app.register(reportRoutes, { prefix: '/api/reports', db });
  await app.register(alertRoutes, { prefix: '/api/alerts', db });
  await app.register(exportRoutes, { prefix: '/api/exports', db });
  await app.register(metraRoutes, { prefix: '/api/metra', db });
  await app.register(assistantRoutes, { prefix: '/api/assistant', db, config });

  return app;
}
