import { addLocalDays, enumerateLocalDates } from '@/lib/control-loop/dates';
import type { MetaPolicyRules } from '@/lib/schemas/control-loop';

export const RECOVERY_BASELINE_LOOKBACK_DAYS = 28;
export const MIN_RECOVERY_BASELINE_DAYS = 10;

export interface RecoveryBiometricDay {
  date: string; // YYYY-MM-DD
  sleepDurationMins: number | null;
  hrvRmssdMs: number | null;
  restingHrBpm: number | null;
}

export interface RecoverySubjectiveDay {
  date: string; // YYYY-MM-DD
  energyScore: number | null;
  sorenessScore: number | null;
  stressScore: number | null;
}

export interface RecoveryAuditResult {
  avgSleepHours: number | null;
  minSleepTargetHours: number;
  avgDailySleepDebtHours: number | null;
  sleepLoggingCompletenessPct: number;
  medianHrvMs: number | null;
  baseline28dHrvMedianMs: number | null;
  baseline28dHrvIqrMs: number | null;
  hrvPctOfBaseline: number | null;
  medianRhrBpm: number | null;
  baseline28dRhrMedianBpm: number | null;
  baseline28dRhrIqrBpm: number | null;
  rhrDeltaBpm: number | null;
  avgEnergyScore: number | null;
  avgSorenessScore: number | null;
  avgStressScore: number | null;
  recoveryStatus: 'OPTIMAL' | 'STRAINED' | 'UNDER_RECOVERED' | 'INSUFFICIENT_DATA';
  flags: string[];
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

// Linear-interpolation percentile over a sorted ascending array.
function percentileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 1) return sorted[0]!;
  const rank = p * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  const weight = rank - low;
  return sorted[low]! + (sorted[high]! - sorted[low]!) * weight;
}

export function computeMedianAndIqr(values: readonly number[]): {
  median: number | null;
  iqr: number | null;
} {
  if (values.length === 0) return { median: null, iqr: null };
  const sorted = [...values].sort((a, b) => a - b);
  const median = percentileSorted(sorted, 0.5);
  const q1 = percentileSorted(sorted, 0.25);
  const q3 = percentileSorted(sorted, 0.75);
  return { median, iqr: q3 - q1 };
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function computeRecoveryAudit(input: {
  windowStart: string;
  windowEnd: string;
  biometrics: readonly RecoveryBiometricDay[];
  subjective: readonly RecoverySubjectiveDay[];
  excludedBaselineDates: ReadonlySet<string>;
  policy: Pick<
    MetaPolicyRules,
    | 'minSleepHours'
    | 'hrvFloorPctOfBaseline'
    | 'rhrMaxDeltaAboveBaseline'
    | 'maxAvgDailySleepDebtHours'
  >;
  targetOverrides?: {
    minSleepHours?: number | null;
    hrvFloorPctOfBaseline?: number | null;
    rhrMaxDeltaAboveBaseline?: number | null;
  };
}): RecoveryAuditResult {
  const flags: string[] = [];

  const minSleepTargetHours = input.targetOverrides?.minSleepHours ?? input.policy.minSleepHours;
  const hrvFloorPct =
    input.targetOverrides?.hrvFloorPctOfBaseline ?? input.policy.hrvFloorPctOfBaseline;
  const rhrMaxDelta =
    input.targetOverrides?.rhrMaxDeltaAboveBaseline ?? input.policy.rhrMaxDeltaAboveBaseline;

  // Strictly non-overlapping baseline: [windowStart - 28d, windowStart - 1d].
  const baselineStart = addLocalDays(input.windowStart, -RECOVERY_BASELINE_LOOKBACK_DAYS);
  const baselineEnd = addLocalDays(input.windowStart, -1);

  const baselineHrvValues: number[] = [];
  const baselineRhrValues: number[] = [];
  for (const row of input.biometrics) {
    if (row.date < baselineStart || row.date > baselineEnd) continue;
    if (input.excludedBaselineDates.has(row.date)) continue;
    if (row.hrvRmssdMs != null) baselineHrvValues.push(row.hrvRmssdMs);
    if (row.restingHrBpm != null) baselineRhrValues.push(row.restingHrBpm);
  }

  let baseline28dHrvMedianMs: number | null = null;
  let baseline28dHrvIqrMs: number | null = null;
  if (baselineHrvValues.length >= MIN_RECOVERY_BASELINE_DAYS) {
    const stats = computeMedianAndIqr(baselineHrvValues);
    baseline28dHrvMedianMs = stats.median;
    baseline28dHrvIqrMs = stats.iqr;
  } else {
    flags.push('LOW_RECOVERY_BASELINE_CONFIDENCE');
  }

  let baseline28dRhrMedianBpm: number | null = null;
  let baseline28dRhrIqrBpm: number | null = null;
  if (baselineRhrValues.length >= MIN_RECOVERY_BASELINE_DAYS) {
    const stats = computeMedianAndIqr(baselineRhrValues);
    baseline28dRhrMedianBpm = stats.median;
    baseline28dRhrIqrBpm = stats.iqr;
  } else if (!flags.includes('LOW_RECOVERY_BASELINE_CONFIDENCE')) {
    flags.push('LOW_RECOVERY_BASELINE_CONFIDENCE');
  }

  // Evaluation window (excluding baseline-excluded days).
  const windowDates = enumerateLocalDates(input.windowStart, input.windowEnd);
  const nonExcludedWindowDays = windowDates.filter(
    (d) => !input.excludedBaselineDates.has(d),
  ).length;

  const sleepHoursLogged: number[] = [];
  const windowHrvValues: number[] = [];
  const windowRhrValues: number[] = [];
  for (const row of input.biometrics) {
    if (row.date < input.windowStart || row.date > input.windowEnd) continue;
    if (input.excludedBaselineDates.has(row.date)) continue;
    if (row.sleepDurationMins != null) sleepHoursLogged.push(row.sleepDurationMins / 60);
    if (row.hrvRmssdMs != null) windowHrvValues.push(row.hrvRmssdMs);
    if (row.restingHrBpm != null) windowRhrValues.push(row.restingHrBpm);
  }

  const avgSleepHoursRaw = mean(sleepHoursLogged);
  // Logged nights only: missing wearable nights never count as 0h sleep.
  const avgDailySleepDebtHoursRaw =
    sleepHoursLogged.length > 0
      ? sleepHoursLogged.reduce((sum, h) => sum + Math.max(0, minSleepTargetHours - h), 0) /
        sleepHoursLogged.length
      : null;
  const sleepLoggingCompletenessPct =
    nonExcludedWindowDays > 0
      ? round((sleepHoursLogged.length / nonExcludedWindowDays) * 100, 1)
      : 0;

  const medianHrvRaw = computeMedianAndIqr(windowHrvValues).median;
  const medianRhrRaw = computeMedianAndIqr(windowRhrValues).median;

  const hrvPctOfBaselineRaw =
    medianHrvRaw !== null && baseline28dHrvMedianMs !== null && baseline28dHrvMedianMs > 0
      ? (medianHrvRaw / baseline28dHrvMedianMs) * 100
      : null;
  const rhrDeltaBpmRaw =
    medianRhrRaw !== null && baseline28dRhrMedianBpm !== null
      ? medianRhrRaw - baseline28dRhrMedianBpm
      : null;

  // Subjective averages over non-excluded evaluation dates.
  const energyVals: number[] = [];
  const sorenessVals: number[] = [];
  const stressVals: number[] = [];
  for (const row of input.subjective) {
    if (row.date < input.windowStart || row.date > input.windowEnd) continue;
    if (input.excludedBaselineDates.has(row.date)) continue;
    if (row.energyScore != null) energyVals.push(row.energyScore);
    if (row.sorenessScore != null) sorenessVals.push(row.sorenessScore);
    if (row.stressScore != null) stressVals.push(row.stressScore);
  }
  const avgEnergyRaw = mean(energyVals);
  const avgSorenessRaw = mean(sorenessVals);
  const avgStressRaw = mean(stressVals);

  const sleepDebtHigh =
    avgDailySleepDebtHoursRaw !== null &&
    avgDailySleepDebtHoursRaw > input.policy.maxAvgDailySleepDebtHours;
  const hrvSuppressed = hrvPctOfBaselineRaw !== null && hrvPctOfBaselineRaw < hrvFloorPct;
  const rhrElevated = rhrDeltaBpmRaw !== null && rhrDeltaBpmRaw > rhrMaxDelta;
  const highSubjectiveFatigue =
    (avgEnergyRaw !== null && avgEnergyRaw <= 2) ||
    (avgSorenessRaw !== null && avgSorenessRaw >= 4) ||
    (avgStressRaw !== null && avgStressRaw >= 4);

  if (sleepDebtHigh) flags.push('SLEEP_DEBT_HIGH');
  if (hrvSuppressed) flags.push('HRV_SUPPRESSED');
  if (rhrElevated) flags.push('RHR_ELEVATED');
  if (highSubjectiveFatigue) flags.push('HIGH_SUBJECTIVE_FATIGUE');

  const hasAnySignal =
    sleepHoursLogged.length > 0 ||
    windowHrvValues.length > 0 ||
    windowRhrValues.length > 0 ||
    energyVals.length > 0 ||
    sorenessVals.length > 0 ||
    stressVals.length > 0;

  let recoveryStatus: RecoveryAuditResult['recoveryStatus'];
  if (!hasAnySignal) {
    recoveryStatus = 'INSUFFICIENT_DATA';
  } else if (hrvSuppressed || rhrElevated || sleepDebtHigh) {
    recoveryStatus = 'UNDER_RECOVERED';
  } else if (highSubjectiveFatigue) {
    recoveryStatus = 'STRAINED';
  } else {
    recoveryStatus = 'OPTIMAL';
  }

  return {
    avgSleepHours: avgSleepHoursRaw !== null ? round(avgSleepHoursRaw, 2) : null,
    minSleepTargetHours,
    avgDailySleepDebtHours:
      avgDailySleepDebtHoursRaw !== null ? round(avgDailySleepDebtHoursRaw, 2) : null,
    sleepLoggingCompletenessPct,
    medianHrvMs: medianHrvRaw !== null ? round(medianHrvRaw, 1) : null,
    baseline28dHrvMedianMs:
      baseline28dHrvMedianMs !== null ? round(baseline28dHrvMedianMs, 1) : null,
    baseline28dHrvIqrMs: baseline28dHrvIqrMs !== null ? round(baseline28dHrvIqrMs, 1) : null,
    hrvPctOfBaseline: hrvPctOfBaselineRaw !== null ? round(hrvPctOfBaselineRaw, 1) : null,
    medianRhrBpm: medianRhrRaw !== null ? round(medianRhrRaw, 1) : null,
    baseline28dRhrMedianBpm:
      baseline28dRhrMedianBpm !== null ? round(baseline28dRhrMedianBpm, 1) : null,
    baseline28dRhrIqrBpm: baseline28dRhrIqrBpm !== null ? round(baseline28dRhrIqrBpm, 1) : null,
    rhrDeltaBpm: rhrDeltaBpmRaw !== null ? round(rhrDeltaBpmRaw, 1) : null,
    avgEnergyScore: avgEnergyRaw !== null ? round(avgEnergyRaw, 2) : null,
    avgSorenessScore: avgSorenessRaw !== null ? round(avgSorenessRaw, 2) : null,
    avgStressScore: avgStressRaw !== null ? round(avgStressRaw, 2) : null,
    recoveryStatus,
    flags,
  };
}
