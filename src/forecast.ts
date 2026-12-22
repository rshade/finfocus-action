import * as fs from 'fs';
import * as core from '@actions/core';

import { ActionConfiguration, ForecastDocument, ForecastSeries } from './types.js';
import { filterArgs } from './display.js';
import { jsonErrorWithoutExcerpt } from './errors.js';
import { supportsForecastStateFlag } from './install.js';
import { projectedInputArgs, resolveProjectedInput } from './projected-input.js';
import { runFinFocus, unwrapJson } from './v04.js';

export type GrowthModel = 'linear' | 'exponential' | 'average';

/**
 * Project a monthly cost.
 * `monthlyGrowthRate` is a fraction (0.1 is 10% per month).
 * Used as the fallback when finfocus cannot run `cost forecast`.
 */
export function projectMonthlyCost(
  current: number,
  monthlyGrowthRate: number,
  months: number,
  model: GrowthModel,
): number {
  const periods = Math.max(0, Math.floor(months));
  if (model === 'exponential') {
    return current * (1 + monthlyGrowthRate) ** periods;
  }
  if (model === 'average') {
    return current * (1 + monthlyGrowthRate);
  }
  return current * (1 + monthlyGrowthRate * periods);
}

/**
 * Parse `forecast-growth-rate` input into a finite fraction, or undefined when unset/invalid.
 */
export function parseForecastGrowthRate(raw: string | undefined): number | undefined {
  if (!raw || raw.trim() === '') {
    return undefined;
  }
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    core.warning(`forecast-growth-rate "${raw}" is not a valid number. Ignoring.`);
    return undefined;
  }
  return parsed;
}

/**
 * Build CLI arguments for `finfocus cost forecast`.
 * Returns `undefined` when a state-only run needs `--pulumi-state` (or `--terraform-plan`)
 * on a CLI older than v0.5.4, or when no supported input file is available.
 * Never passes `--growth-type`; each pricing plugin supplies its own growth type.
 */
export function forecastArgs(
  config: ActionConfiguration,
  planPath: string,
  version: string,
): string[] | undefined {
  const months = config.forecastMonths ?? 3;
  const args = ['cost', 'forecast', '--output', 'json', '--no-history', '--months', String(months)];

  const input = resolveProjectedInput({ ...config, pulumiPlanJsonPath: planPath });
  if (input.kind === 'terraform-plan' && !supportsForecastStateFlag(version)) {
    return undefined;
  }
  if (input.kind !== 'pulumi-plan' || (planPath && fs.existsSync(planPath))) {
    args.push(...projectedInputArgs(input), ...filterArgs(config.resourceFilters));
  } else if (config.pulumiStateJsonPath && supportsForecastStateFlag(version)) {
    // `overview --state-only` takes no filters, so filtering here would not match its total.
    args.push('--pulumi-state', config.pulumiStateJsonPath);
  } else {
    return undefined;
  }

  if (config.forecastGrowthRate !== undefined) {
    args.push('--growth-rate', String(config.forecastGrowthRate));
  }

  return args;
}

function isOptionalString(value: unknown): boolean {
  return value == null || typeof value === 'string';
}

/**
 * Parse and validate `finfocus cost forecast --output json` output.
 * Tolerates both unwrapped documents and a future `{"finfocus": ...}` wrapper.
 */
export function parseForecastDocument(stdout: string, expectedMonths: number): ForecastDocument {
  let doc: ForecastDocument;
  try {
    doc = unwrapJson<ForecastDocument>(stdout);
  } catch (err) {
    throw new Error(
      `finfocus cost forecast printed invalid JSON: ${jsonErrorWithoutExcerpt(err)}`,
      { cause: err },
    );
  }
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.series)) {
    throw new Error('finfocus cost forecast JSON is missing series.');
  }
  const series = extractForecastSeries(doc);
  if (!series || !Array.isArray(series.points)) {
    throw new Error('finfocus cost forecast JSON is missing the "forecast" series.');
  }
  if (doc.months !== expectedMonths) {
    throw new Error('finfocus cost forecast returned an unexpected month count.');
  }
  if (![doc.currency, doc.budget?.currency, doc.budget?.exceededAt].every(isOptionalString)) {
    throw new Error('finfocus cost forecast returned an invalid currency or budget date.');
  }
  if (doc.warnings != null && !Array.isArray(doc.warnings)) {
    throw new Error('finfocus cost forecast returned invalid warnings.');
  }
  const expectedLength = expectedMonths + 1;
  if (series.points.length !== expectedLength) {
    throw new Error(
      `finfocus cost forecast "forecast" series has ${series.points.length} point(s); expected ${expectedLength}.`,
    );
  }
  for (const point of series.points) {
    if (typeof point?.value !== 'number' || !Number.isFinite(point.value)) {
      throw new Error('finfocus cost forecast "forecast" series contains a non-numeric value.');
    }
    if (typeof point.time !== 'string') {
      throw new Error('finfocus cost forecast returned a point without a timestamp.');
    }
  }
  return doc;
}

export function extractForecastSeries(doc: ForecastDocument): ForecastSeries | undefined {
  return doc.series.find((s) => s.name === 'forecast');
}

export async function executeForecast(
  planPath: string,
  config: ActionConfiguration,
  version: string,
): Promise<ForecastDocument> {
  const months = config.forecastMonths ?? 3;
  const args = forecastArgs(config, planPath, version);
  if (!args) {
    throw new Error(
      `finfocus cost forecast has no supported input for finfocus v${version.replace(/^v/, '')}.`,
    );
  }
  const stdout = await runFinFocus(args, config.debug === true);
  return parseForecastDocument(stdout, months);
}
