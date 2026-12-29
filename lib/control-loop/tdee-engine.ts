import { addLocalDays, enumerateLocalDates, localDateDiffDays } from '@/lib/control-loop/dates';
import { computeWeightTrend, type RawWeightRecord } from '@/lib/control-loop/body-math';
import type { MetaPolicyRules } from '@/lib/schemas/control-loop';

export const KCAL_PER_KG_TISSUE = 7700;

export type TdeeConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'INSUFFICIENT';

export interface TdeeNutritionDay {
  date: string; // YYYY-MM-DD
  calories: number;
  isCompleteDay: boolean;
}

export interface PhaseOrTargetKcalChangeEvent {
  date: string; // YYYY-MM-DD
  kind: 'PHASE_START' | 'KCAL_CHANGE';
  kcalDelta?: number; // |deltaKcal| checked against policy.washoutKcalThreshold
}

export interface AdaptiveTdeeResult {
  impliedAdaptiveTdee14d: number | null;
  impliedAdaptiveTdee28d: number | null;
  tdeeConfidence: TdeeConfidence;
  washoutActive: boolean;
  impliedDailyDeficitOrSurplus: number | null;
  avgCompleteDailyKcal14d: number | null;
  avgCompleteDailyKcal28d: number | null;
  mnarBiasRisk14d: boolean;
  flags: string[];
}

interface SubWindowStats {
  nonExcludedDays: number;
  completeNutritionDays: number;
  nutritionCompleteness: number;
  weighInDays: number;
  weighInCompleteness: number;
  avgCompleteDailyKcal: number | null;
  rawImpliedTdee: number | null;
  incompleteOrUnloggedPct: number;
}

function evaluateSubWindow(input: {
  windowStart: string;
  windowEnd: string;
  nutritionLogs: readonly TdeeNutritionDay[];
  weightEntries: readonly RawWeightRecord[];
  timezone: string;
  excludedDates: ReadonlySet<string>;
}): SubWindowStats {
  const dates = enumerateLocalDates(input.windowStart, input.windowEnd);
  const nonExcludedDates = dates.filter((d) => !input.excludedDates.has(d));
  const nonExcludedSet = new Set(nonExcludedDates);
  const nonExcludedDays = nonExcludedDates.length;

  const completeKcalValues = input.nutritionLogs
    .filter((n) => n.isCompleteDay && nonExcludedSet.has(n.date))
    .map((n) => n.calories);
  const completeNutritionDays = completeKcalValues.length;
  const nutritionCompleteness =
    nonExcludedDays > 0 ? completeNutritionDays / nonExcludedDays : 0;
  const incompleteOrUnloggedPct =
    nonExcludedDays > 0
      ? ((nonExcludedDays - completeNutritionDays) / nonExcludedDays) * 100
      : 0;
  const avgCompleteDailyKcal =
    completeNutritionDays > 0
      ? completeKcalValues.reduce((sum, c) => sum + c, 0) / completeNutritionDays
      : null;

  const trend = computeWeightTrend({
    entries: input.weightEntries,
    timezone: input.timezone,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    excludedDates: input.excludedDates,
    excludeTagged: true,
  });

  const weighInDays = trend.validWindowPointCount;
  const weighInCompleteness = nonExcludedDays > 0 ? weighInDays / nonExcludedDays : 0;

  const rawImpliedTdee =
    avgCompleteDailyKcal !== null && trend.slopePerDayKg !== null
      ? Math.round(avgCompleteDailyKcal - trend.slopePerDayKg * KCAL_PER_KG_TISSUE)
      : null;

  return {
    nonExcludedDays,
    completeNutritionDays,
    nutritionCompleteness,
    weighInDays,
    weighInCompleteness,
    avgCompleteDailyKcal,
    rawImpliedTdee,
    incompleteOrUnloggedPct,
  };
}

export function isWashoutActive(
  windowEnd: string,
  events: readonly PhaseOrTargetKcalChangeEvent[],
  policy: Pick<MetaPolicyRules, 'phaseTransitionWashoutDays' | 'washoutKcalThreshold'>,
): boolean {
  if (policy.phaseTransitionWashoutDays <= 0) return false;
  for (const event of events) {
    const daysSince = localDateDiffDays(event.date, windowEnd);
    if (daysSince < 0 || daysSince >= policy.phaseTransitionWashoutDays) continue;
    if (event.kind === 'PHASE_START') return true;
    if (
      event.kind === 'KCAL_CHANGE' &&
      event.kcalDelta !== undefined &&
      Math.abs(event.kcalDelta) > policy.washoutKcalThreshold
    ) {
      return true;
    }
  }
  return false;
}

function classifyConfidence(stats: SubWindowStats, washoutActive: boolean): TdeeConfidence {
  if (washoutActive) return 'LOW';
  if (
    stats.nonExcludedDays >= 14 &&
    stats.nutritionCompleteness >= 0.85 &&
    stats.weighInCompleteness >= 0.7
  ) {
    return 'HIGH';
  }
  if (
    stats.nonExcludedDays >= 14 &&
    stats.nutritionCompleteness >= 0.7 &&
    stats.weighInCompleteness >= 0.5
  ) {
    return 'MEDIUM';
  }
  if (
    stats.nonExcludedDays >= 10 &&
    stats.nutritionCompleteness >= 0.5 &&
    stats.weighInCompleteness >= 0.4
  ) {
    return 'LOW';
  }
  return 'INSUFFICIENT';
}

export function computeAdaptiveTdee(input: {
  windowEnd: string;
  timezone: string;
  nutritionLogs: readonly TdeeNutritionDay[];
  weightEntries: readonly RawWeightRecord[];
  excludedDates: ReadonlySet<string>;
  washoutEvents: readonly PhaseOrTargetKcalChangeEvent[];
  policy: Pick<
    MetaPolicyRules,
    'phaseTransitionWashoutDays' | 'washoutKcalThreshold' | 'mnarIncompleteDayWarnPct'
  >;
}): AdaptiveTdeeResult {
  const flags: string[] = [];
  const washoutActive = isWashoutActive(input.windowEnd, input.washoutEvents, input.policy);
  if (washoutActive) {
    flags.push('TDEE_WASHOUT_ACTIVE');
  }

  const w14 = evaluateSubWindow({
    windowStart: addLocalDays(input.windowEnd, -13),
    windowEnd: input.windowEnd,
    nutritionLogs: input.nutritionLogs,
    weightEntries: input.weightEntries,
    timezone: input.timezone,
    excludedDates: input.excludedDates,
  });

  const w28 = evaluateSubWindow({
    windowStart: addLocalDays(input.windowEnd, -27),
    windowEnd: input.windowEnd,
    nutritionLogs: input.nutritionLogs,
    weightEntries: input.weightEntries,
    timezone: input.timezone,
    excludedDates: input.excludedDates,
  });

  const mnarBiasRisk14d =
    w14.nonExcludedDays > 0 &&
    w14.incompleteOrUnloggedPct > input.policy.mnarIncompleteDayWarnPct;
  if (mnarBiasRisk14d) {
    flags.push('INCOMPLETE_INTAKE_BIAS_RISK');
  }

  // Tier against 14d first; allow 28d to qualify HIGH/MEDIUM if 14d had heavy exclusions.
  const confidence14d = classifyConfidence(w14, washoutActive);
  const confidence28d = classifyConfidence(w28, washoutActive);
  const confidenceOrder: Record<TdeeConfidence, number> = {
    INSUFFICIENT: 0,
    LOW: 1,
    MEDIUM: 2,
    HIGH: 3,
  };
  const tdeeConfidence = washoutActive
    ? 'LOW'
    : confidenceOrder[confidence14d] >= confidenceOrder[confidence28d]
      ? confidence14d
      : confidence28d;

  // PRD section 5.2C: suppress 14d calibration output during washout or LOW/INSUFFICIENT.
  const impliedAdaptiveTdee14d =
    !washoutActive && (confidence14d === 'HIGH' || confidence14d === 'MEDIUM')
      ? w14.rawImpliedTdee
      : null;

  // 28d exposes numeric estimate for HIGH, MEDIUM, or informational LOW (never INSUFFICIENT).
  const impliedAdaptiveTdee28d =
    confidence28d === 'INSUFFICIENT' ? null : w28.rawImpliedTdee;

  const referenceTdee = impliedAdaptiveTdee14d ?? impliedAdaptiveTdee28d;
  const impliedDailyDeficitOrSurplus =
    referenceTdee !== null && w14.avgCompleteDailyKcal !== null
      ? Math.round(w14.avgCompleteDailyKcal - referenceTdee)
      : null;

  return {
    impliedAdaptiveTdee14d,
    impliedAdaptiveTdee28d,
    tdeeConfidence,
    washoutActive,
    impliedDailyDeficitOrSurplus,
    avgCompleteDailyKcal14d:
      w14.avgCompleteDailyKcal !== null ? Math.round(w14.avgCompleteDailyKcal) : null,
    avgCompleteDailyKcal28d:
      w28.avgCompleteDailyKcal !== null ? Math.round(w28.avgCompleteDailyKcal) : null,
    mnarBiasRisk14d,
    flags,
  };
}
