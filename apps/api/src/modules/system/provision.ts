import {
  DEFAULT_ASSETS, DEFAULT_DEPARTMENTS, DEFAULT_EXPENSE_CATEGORIES, DEFAULT_INCOME_CATEGORIES,
  DEFAULT_PRODUCTS, FORECAST_SCENARIOS, INTEGRATION_PROVIDERS,
} from '@metra/shared';
import type { DbOrTx } from '../../db/client';
import {
  assets, categories, departments, exchangeRates, forecastAssumptions, integrations, products,
} from '../../db/schema';

/**
 * Seeds the editable reference data a new organization starts with: assets, category tree,
 * departments, initial products, integration placeholders and forecast assumptions.
 * No financial records are created — all business data is entered by the user.
 */
export async function provisionOrganization(db: DbOrTx, organizationId: string, createdBy: string | null) {
  await db.insert(assets).values(DEFAULT_ASSETS.map((a) => ({ ...a, organizationId })));

  // USD is the reporting currency: its rate to itself is always 1.
  await db.insert(exchangeRates).values({
    organizationId, baseCode: 'USD', quoteCode: 'USD', rate: '1', rateDate: '2000-01-01', source: 'manual',
  });

  for (const [kind, tree] of [
    ['expense', DEFAULT_EXPENSE_CATEGORIES],
    ['income', DEFAULT_INCOME_CATEGORIES],
  ] as const) {
    let order = 0;
    for (const [parentName, children] of Object.entries(tree)) {
      const [parent] = await db
        .insert(categories)
        .values({ organizationId, kind, name: parentName, sortOrder: order++ })
        .returning({ id: categories.id });
      if (children.length) {
        await db.insert(categories).values(
          children.map((name, i) => ({ organizationId, kind, name, parentId: parent!.id, sortOrder: i })),
        );
      }
    }
  }

  await db.insert(departments).values(DEFAULT_DEPARTMENTS.map((name) => ({ organizationId, name })));

  await db.insert(products).values(
    DEFAULT_PRODUCTS.map((p) => ({
      organizationId,
      name: p.name,
      pricingModel: p.pricingModel,
      billingInterval: p.pricingModel === 'subscription' ? ('monthly' as const) : null,
      createdBy,
    })),
  );

  await db.insert(integrations).values(INTEGRATION_PROVIDERS.map((provider) => ({ organizationId, provider })));

  await db.insert(forecastAssumptions).values(
    FORECAST_SCENARIOS.map((scenario) => ({ organizationId, scenario, assumptions: {} })),
  );
}
