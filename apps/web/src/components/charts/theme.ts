/**
 * Chart palette (validated: CVD-safe for these 3 adjacent series on white).
 * Color follows the entity: revenue is always slot 1, costs slot 2, profit slot 3.
 * Orange/aqua sit below 3:1 contrast, so every trend chart offers a table view.
 */
export const SERIES = {
  revenue: '#257de0',
  costs: '#f47230',
  profit: '#00b894',
} as const;
export const MAGNITUDE = '#257de0'; // single-series magnitude bars
export const GRID = '#e3e6eb';
export const AXIS_TEXT = '#64748b';

/** Forecast scenarios are ordered (cautious → optimistic): one hue, light → dark (blue ramp 250/450/650). */
export const SCENARIO = {
  conservative: '#84b9f3',
  base: '#257de0',
  aggressive: '#0f4a96',
} as const;
