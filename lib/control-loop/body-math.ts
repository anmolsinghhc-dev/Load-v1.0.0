import type { MeasurementState, Sex } from '@/lib/prisma-client';
import {
  addLocalDays,
  localDateDiffDays,
  toLocalDateString,
  utcDateToLocalDateString,
} from '@/lib/control-loop/dates';

// Continuous-time EWMA decay constant in days (PRD section 5.2A).
export const EWMA_TAU_DAYS = 7;
export const EWMA_WARMUP_DAYS = 28;
export const MIN_WEIGHT_POINTS_FOR_VELOCITY = 6;
export const MIN_WEIGHT_SPAN_DAYS_FOR_VELOCITY = 10;
export const TISSUE_MASS_FALLBACK_DAYS = 3;
export const ASYMMETRY_THRESHOLD_PCT = 3.0;

export interface RawWeightRecord {
  id?: string;
  weightKg: number;
  measuredAt: Date;
  localDate?: Date | null;
}

export interface DailyWeightPoint {
  date: string; // YYYY-MM-DD in User.timezone
  weightKg: number;
  measuredAt: Date;
  id?: string;
}

export interface EwmaWeightPoint {
  date: string;
  weightKg: number;
  ewmaKg: number;
  excluded: boolean;
}

export interface WeightTrendResult {
  latestWeightKg: number | null;
  currentEwmaKg: number | null;
  previousWindowEwmaKg: number | null;
  slopePerDayKg: number | null;
  observedWeeklyDeltaKg: number | null;
  validWindowPointCount: number;
  windowSpanDays: number;
  flags: string[];
  dailyWeights: DailyWeightPoint[];
  ewmaSeries: EwmaWeightPoint[];
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

// Collapses multiple BodyweightEntry rows sharing a localDate to the latest
// entry by (measuredAt asc, id asc), resolving legacy localDate=null rows in
// User.timezone.
export function collapseDailyWeights(
  rows: readonly RawWeightRecord[],
  timezone: string,
): DailyWeightPoint[] {
  const byDate = new Map<string, DailyWeightPoint>();
  for (const row of rows) {
    const date = row.localDate
      ? utcDateToLocalDateString(row.localDate)
      : toLocalDateString(row.measuredAt, timezone);
    const existing = byDate.get(date);
    if (!existing) {
      byDate.set(date, { date, weightKg: row.weightKg, measuredAt: row.measuredAt, id: row.id });
      continue;
    }
    const timeDiff = row.measuredAt.getTime() - existing.measuredAt.getTime();
    if (timeDiff > 0 || (timeDiff === 0 && (row.id ?? '') >= (existing.id ?? ''))) {
      byDate.set(date, { date, weightKg: row.weightKg, measuredAt: row.measuredAt, id: row.id });
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// Continuous-time EWMA warmed up from [windowStart - 28d, windowEnd].
// Excluded dates do not feed their raw reading into EWMA, carrying the prior
// EWMA forward unchanged across the gap so spikes do not bleed forward.
export function computeWarmEwmaSeries(
  dailyWeights: readonly DailyWeightPoint[],
  windowStart: string,
  windowEnd: string,
  excludedDates: ReadonlySet<string> = new Set(),
  tauDays: number = EWMA_TAU_DAYS,
): EwmaWeightPoint[] {
  const warmupStart = addLocalDays(windowStart, -EWMA_WARMUP_DAYS);
  const relevant = dailyWeights
    .filter((p) => p.date >= warmupStart && p.date <= windowEnd)
    .sort((a, b) => a.date.localeCompare(b.date));

  const series: EwmaWeightPoint[] = [];
  let prevEwma: number | null = null;
  let prevValidDate: string | null = null;

  for (const point of relevant) {
    const excluded = excludedDates.has(point.date);
    if (excluded) {
      if (prevEwma !== null) {
        series.push({
          date: point.date,
          weightKg: point.weightKg,
          ewmaKg: prevEwma,
          excluded: true,
        });
      }
      continue;
    }

    if (prevEwma === null || prevValidDate === null) {
      prevEwma = point.weightKg;
      prevValidDate = point.date;
    } else {
      const deltaT = Math.max(1, localDateDiffDays(prevValidDate, point.date));
      const alpha = 1 - Math.exp(-deltaT / tauDays);
      prevEwma = alpha * point.weightKg + (1 - alpha) * prevEwma;
      prevValidDate = point.date;
    }

    series.push({
      date: point.date,
      weightKg: point.weightKg,
      ewmaKg: prevEwma,
      excluded: false,
    });
  }

  return series;
}

// Simple arithmetic mean of daily collapsed weightKg values in [date - 6d, date].
export function computeRolling7dMean(
  dailyWeights: readonly DailyWeightPoint[],
  dateStr: string,
): number | null {
  const start = addLocalDays(dateStr, -6);
  const values = dailyWeights
    .filter((p) => p.date >= start && p.date <= dateStr)
    .map((p) => p.weightKg);
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

// OLS slope beta_1 (units of y per unit of x). Returns null if degenerate.
export function computeOlsSlope(points: readonly { x: number; y: number }[]): number | null {
  if (points.length < 2) return null;
  const n = points.length;
  const meanX = points.reduce((sum, p) => sum + p.x, 0) / n;
  const meanY = points.reduce((sum, p) => sum + p.y, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    const dx = p.x - meanX;
    num += dx * (p.y - meanY);
    den += dx * dx;
  }
  if (den <= 0) return null;
  return num / den;
}

export function computeWeightTrend(input: {
  entries: readonly RawWeightRecord[];
  timezone: string;
  windowStart: string;
  windowEnd: string;
  excludedDates?: ReadonlySet<string>;
  excludeTagged?: boolean;
}): WeightTrendResult {
  const dailyWeights = collapseDailyWeights(input.entries, input.timezone);
  const excluded =
    input.excludeTagged === false ? new Set<string>() : (input.excludedDates ?? new Set<string>());
  const ewmaSeries = computeWarmEwmaSeries(dailyWeights, input.windowStart, input.windowEnd, excluded);

  const windowAll = dailyWeights.filter(
    (p) => p.date >= input.windowStart && p.date <= input.windowEnd,
  );
  const latestWeightKg = windowAll.length > 0 ? windowAll[windowAll.length - 1]!.weightKg : null;

  const windowEwmaAll = ewmaSeries.filter(
    (p) => p.date >= input.windowStart && p.date <= input.windowEnd,
  );
  const currentEwmaRaw =
    windowEwmaAll.length > 0 ? windowEwmaAll[windowEwmaAll.length - 1]!.ewmaKg : null;

  const priorEwmaPoints = ewmaSeries.filter((p) => p.date < input.windowStart && !p.excluded);
  const previousWindowEwmaRaw =
    priorEwmaPoints.length > 0 ? priorEwmaPoints[priorEwmaPoints.length - 1]!.ewmaKg : null;

  const validWindowPoints = windowEwmaAll.filter((p) => !p.excluded);
  const validWindowPointCount = validWindowPoints.length;
  const windowSpanDays =
    validWindowPointCount >= 2
      ? localDateDiffDays(
          validWindowPoints[0]!.date,
          validWindowPoints[validWindowPointCount - 1]!.date,
        )
      : 0;

  const flags: string[] = [];
  let slopePerDayKg: number | null = null;
  let observedWeeklyDeltaKg: number | null = null;

  if (
    validWindowPointCount < MIN_WEIGHT_POINTS_FOR_VELOCITY ||
    windowSpanDays < MIN_WEIGHT_SPAN_DAYS_FOR_VELOCITY
  ) {
    flags.push('LOW_WEIGHT_CONFIDENCE');
  } else {
    const slope = computeOlsSlope(
      validWindowPoints.map((p) => ({
        x: localDateDiffDays(input.windowStart, p.date),
        y: p.ewmaKg,
      })),
    );
    if (slope === null) {
      flags.push('LOW_WEIGHT_CONFIDENCE');
    } else {
      slopePerDayKg = slope;
      observedWeeklyDeltaKg = round(slope * 7, 3);
    }
  }

  return {
    latestWeightKg: latestWeightKg !== null ? round(latestWeightKg, 2) : null,
    currentEwmaKg: currentEwmaRaw !== null ? round(currentEwmaRaw, 2) : null,
    previousWindowEwmaKg: previousWindowEwmaRaw !== null ? round(previousWindowEwmaRaw, 2) : null,
    slopePerDayKg,
    observedWeeklyDeltaKg,
    validWindowPointCount,
    windowSpanDays,
    flags,
    dailyWeights,
    ewmaSeries,
  };
}

// ---------------------------------------------------------------------------
// U.S. Navy Body Fat % & Derived Tissue Mass (PRD section 5.2B)
// ---------------------------------------------------------------------------

export interface NavyBfResult {
  bfPct: number | null;
  flag:
    | null
    | 'MISSING_OR_UNSUPPORTED_SEX_FOR_NAVY'
    | 'MISSING_NAVY_MEASUREMENTS'
    | 'INVALID_NAVY_GEOMETRY';
}

export function computeNavyBodyFatPct(input: {
  sex: Sex | null | undefined;
  heightCm: number | null | undefined;
  waistNavelCm: number | null | undefined;
  neckCm: number | null | undefined;
  hipCm?: number | null | undefined;
}): NavyBfResult {
  if (
    input.heightCm == null ||
    !Number.isFinite(input.heightCm) ||
    input.heightCm <= 0 ||
    input.sex == null ||
    input.sex === 'OTHER'
  ) {
    return { bfPct: null, flag: 'MISSING_OR_UNSUPPORTED_SEX_FOR_NAVY' };
  }

  if (input.waistNavelCm == null || input.neckCm == null) {
    return { bfPct: null, flag: 'MISSING_NAVY_MEASUREMENTS' };
  }

  let raw: number;
  if (input.sex === 'MALE') {
    const diff = input.waistNavelCm - input.neckCm;
    if (diff <= 0) return { bfPct: null, flag: 'INVALID_NAVY_GEOMETRY' };
    raw =
      495 /
        (1.0324 - 0.19077 * Math.log10(diff) + 0.15456 * Math.log10(input.heightCm)) -
      450;
  } else {
    if (input.hipCm == null) return { bfPct: null, flag: 'MISSING_NAVY_MEASUREMENTS' };
    const diff = input.waistNavelCm + input.hipCm - input.neckCm;
    if (diff <= 0) return { bfPct: null, flag: 'INVALID_NAVY_GEOMETRY' };
    raw =
      495 /
        (1.29579 - 0.35004 * Math.log10(diff) + 0.221 * Math.log10(input.heightCm)) -
      450;
  }

  if (!Number.isFinite(raw) || raw < 2 || raw > 65) {
    return { bfPct: null, flag: 'INVALID_NAVY_GEOMETRY' };
  }
  return { bfPct: round(raw, 2), flag: null };
}

export function resolveReferenceWeightForDate(
  dailyWeights: readonly DailyWeightPoint[],
  dateStr: string,
): number | null {
  const rolling = computeRolling7dMean(dailyWeights, dateStr);
  if (rolling !== null) return rolling;

  let best: { diff: number; weightKg: number } | null = null;
  for (const point of dailyWeights) {
    const diff = Math.abs(localDateDiffDays(dateStr, point.date));
    if (diff > TISSUE_MASS_FALLBACK_DAYS) continue;
    if (!best || diff < best.diff) {
      best = { diff, weightKg: point.weightKg };
    }
  }
  return best ? best.weightKg : null;
}

export function computeTissueMass(
  refWeightKg: number | null,
  bfPct: number | null,
): { fatMassKg: number | null; lbmKg: number | null } {
  if (refWeightKg === null || bfPct === null) {
    return { fatMassKg: null, lbmKg: null };
  }
  const fatMassKg = refWeightKg * (bfPct / 100);
  const lbmKg = refWeightKg - fatMassKg;
  return {
    fatMassKg: round(fatMassKg, 2),
    lbmKg: round(lbmKg, 2),
  };
}

// ---------------------------------------------------------------------------
// Circumference Snapshots, Hypertrophy-to-Waist Ratio & Asymmetry Alerts
// ---------------------------------------------------------------------------

export interface MuscleCircumferenceSnapshot {
  date: string;
  measurementState: MeasurementState;
  shouldersCm?: number | null;
  chestCm?: number | null;
  leftArmCm?: number | null;
  rightArmCm?: number | null;
  leftForearmCm?: number | null;
  rightForearmCm?: number | null;
  glutesCm?: number | null;
  leftThighCm?: number | null;
  rightThighCm?: number | null;
  leftCalfCm?: number | null;
  rightCalfCm?: number | null;
  waistNavelCm?: number | null;
}

function avgPair(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a != null && b != null) return (a + b) / 2;
  if (a != null) return a;
  if (b != null) return b;
  return null;
}

export interface HypertrophyToWaistResult {
  ratio: number | null;
  avgMuscleDeltaCm: number | null;
  waistDeltaCm: number | null;
}

// Compares matching MeasurementState rows only (PRD section 5.2D).
export function computeHypertrophyToWaistRatio(
  baseline: MuscleCircumferenceSnapshot | null,
  latest: MuscleCircumferenceSnapshot | null,
): HypertrophyToWaistResult {
  if (
    !baseline ||
    !latest ||
    baseline.measurementState !== latest.measurementState ||
    baseline.waistNavelCm == null ||
    latest.waistNavelCm == null
  ) {
    return { ratio: null, avgMuscleDeltaCm: null, waistDeltaCm: null };
  }

  const pairs: Array<[number | null | undefined, number | null | undefined]> = [
    [baseline.shouldersCm, latest.shouldersCm],
    [baseline.chestCm, latest.chestCm],
    [avgPair(baseline.leftArmCm, baseline.rightArmCm), avgPair(latest.leftArmCm, latest.rightArmCm)],
    [
      avgPair(baseline.leftThighCm, baseline.rightThighCm),
      avgPair(latest.leftThighCm, latest.rightThighCm),
    ],
  ];

  const deltas: number[] = [];
  for (const [b, l] of pairs) {
    if (b != null && l != null) deltas.push(l - b);
  }

  const waistDeltaCm = round(latest.waistNavelCm - baseline.waistNavelCm, 2);
  if (deltas.length === 0) {
    return { ratio: null, avgMuscleDeltaCm: null, waistDeltaCm };
  }

  const avgMuscleDeltaCm = round(deltas.reduce((s, d) => s + d, 0) / deltas.length, 2);
  const ratio = waistDeltaCm > 0 ? round(avgMuscleDeltaCm / waistDeltaCm, 2) : null;
  return { ratio, avgMuscleDeltaCm, waistDeltaCm };
}

export interface AsymmetryAlert {
  site: 'ARM' | 'FOREARM' | 'THIGH' | 'CALF';
  leftCm: number;
  rightCm: number;
  diffPct: number;
}

export function computeAsymmetryAlerts(
  snapshot: MuscleCircumferenceSnapshot | null,
  thresholdPct: number = ASYMMETRY_THRESHOLD_PCT,
): AsymmetryAlert[] {
  if (!snapshot) return [];
  const pairs: Array<{
    site: AsymmetryAlert['site'];
    left: number | null | undefined;
    right: number | null | undefined;
  }> = [
    { site: 'ARM', left: snapshot.leftArmCm, right: snapshot.rightArmCm },
    { site: 'FOREARM', left: snapshot.leftForearmCm, right: snapshot.rightForearmCm },
    { site: 'THIGH', left: snapshot.leftThighCm, right: snapshot.rightThighCm },
    { site: 'CALF', left: snapshot.leftCalfCm, right: snapshot.rightCalfCm },
  ];

  const alerts: AsymmetryAlert[] = [];
  for (const { site, left, right } of pairs) {
    if (left == null || right == null) continue;
    const minVal = Math.min(left, right);
    if (minVal <= 0) continue;
    const diffPct = (Math.abs(left - right) / minVal) * 100;
    if (diffPct >= thresholdPct) {
      alerts.push({
        site,
        leftCm: round(left, 1),
        rightCm: round(right, 1),
        diffPct: round(diffPct, 1),
      });
    }
  }
  return alerts;
}
