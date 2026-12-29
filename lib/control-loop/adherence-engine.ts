import { enumerateLocalDates } from '@/lib/control-loop/dates';
import type { MetaPolicyRules } from '@/lib/schemas/control-loop';

export interface BitemporalTargetSlice {
  version: number;
  effectiveFrom: string; // YYYY-MM-DD inclusive
  effectiveTo: string | null; // YYYY-MM-DD exclusive; null = infinity
  supersededAt: Date | null;
  dailyKcalTarget: number;
  proteinTargetG: number;
  kcalTolerancePct: number;
  proteinFloorPct: number;
  weeklySessionsTarget: number;
  dailyStepsTarget: number;
  weeklyCardioMinsTarget: number;
  targetWeeklyWeightDeltaKg: number;
  weightDeltaToleranceKg: number;
}

export interface AdherenceNutritionLog {
  date: string; // YYYY-MM-DD
  calories: number;
  proteinG: number;
  isCompleteDay: boolean;
}

export type NutritionDayClass = 'HIT' | 'UNDER' | 'OVER' | 'PARTIAL' | 'UNLOGGED';

export interface AdherenceResult {
  avgDailyKcal: number | null;
  targetDailyKcal: number;
  nutritionMeanBiasKcal: number | null;
  avgProteinG: number | null;
  targetProteinG: number;
  proteinAdherencePct: number | null;
  kcalAdherencePct: number | null;
  daysHit: number;
  daysUnder: number;
  daysOver: number;
  daysPartial: number;
  daysLogged: number;
  completeDays: number;
  trainingSessionsTarget: number;
  trainingAdherencePct: number;
  avgDailySteps: number | null;
  stepsAdherencePct: number | null;
  cardioAdherencePct: number;
  complianceScorePct: number | null;
  isComplianceSufficient: boolean;
  dayClassifications: Array<{ date: string; status: NutritionDayClass; kcalDelta: number | null }>;
  flags: string[];
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function resolveTargetForDate<T extends Pick<BitemporalTargetSlice, 'effectiveFrom' | 'effectiveTo' | 'supersededAt'>>(
  targets: readonly T[],
  dateStr: string,
): T | null {
  let matched: T | null = null;
  for (const target of targets) {
    if (target.supersededAt !== null) continue;
    if (target.effectiveFrom > dateStr) continue;
    if (target.effectiveTo !== null && dateStr >= target.effectiveTo) continue;
    matched = target;
  }
  return matched;
}

export function classifyNutritionDay(
  log: AdherenceNutritionLog | undefined,
  target: Pick<
    BitemporalTargetSlice,
    'dailyKcalTarget' | 'proteinTargetG' | 'kcalTolerancePct' | 'proteinFloorPct'
  >,
): { status: NutritionDayClass; kcalHit: boolean; proteinHit: boolean; kcalDelta: number | null } {
  if (!log) {
    return { status: 'UNLOGGED', kcalHit: false, proteinHit: false, kcalDelta: null };
  }
  if (!log.isCompleteDay) {
    return { status: 'PARTIAL', kcalHit: false, proteinHit: false, kcalDelta: null };
  }
  const kcalDelta = log.calories - target.dailyKcalTarget;
  const kcalHit = Math.abs(kcalDelta) <= target.dailyKcalTarget * (target.kcalTolerancePct / 100);
  const proteinHit = log.proteinG >= target.proteinTargetG * (target.proteinFloorPct / 100);

  let status: NutritionDayClass;
  if (kcalHit && proteinHit) status = 'HIT';
  else if (kcalDelta < 0 && !kcalHit) status = 'UNDER';
  else if (kcalDelta > 0 && !kcalHit) status = 'OVER';
  else status = 'PARTIAL';

  return { status, kcalHit, proteinHit, kcalDelta };
}

export function computeAdherenceAudit(input: {
  windowStart: string;
  windowEnd: string;
  windowDays: number;
  targets: readonly BitemporalTargetSlice[];
  activeTarget: BitemporalTargetSlice;
  nutritionLogs: readonly AdherenceNutritionLog[];
  sessionsCompleted: number;
  stepsByDate: ReadonlyMap<string, number>;
  weeklyCardioMins: number;
  policy: Pick<
    MetaPolicyRules,
    'minAdherenceForRecalibrationPct' | 'minTrainingAdherencePct' | 'complianceWeights'
  >;
}): AdherenceResult {
  const flags: string[] = [];
  const dates = enumerateLocalDates(input.windowStart, input.windowEnd);
  const nutritionByDate = new Map(input.nutritionLogs.map((n) => [n.date, n]));

  let daysHit = 0;
  let daysUnder = 0;
  let daysOver = 0;
  let daysPartial = 0;
  let daysLogged = 0;
  let completeDays = 0;
  let kcalHitDays = 0;
  let proteinHitDays = 0;
  let sumKcal = 0;
  let sumProtein = 0;
  let sumBias = 0;
  const dayClassifications: AdherenceResult['dayClassifications'] = [];

  for (const date of dates) {
    const log = nutritionByDate.get(date);
    if (log) daysLogged++;
    const dayTarget = resolveTargetForDate(input.targets, date) ?? input.activeTarget;
    const classified = classifyNutritionDay(log, dayTarget);
    dayClassifications.push({ date, status: classified.status, kcalDelta: classified.kcalDelta });

    if (classified.status === 'HIT') daysHit++;
    else if (classified.status === 'UNDER') daysUnder++;
    else if (classified.status === 'OVER') daysOver++;
    else if (classified.status === 'PARTIAL') daysPartial++;

    if (log && log.isCompleteDay) {
      completeDays++;
      sumKcal += log.calories;
      sumProtein += log.proteinG;
      sumBias += classified.kcalDelta ?? 0;
      if (classified.kcalHit) kcalHitDays++;
      if (classified.proteinHit) proteinHitDays++;
    }
  }

  const avgDailyKcal = completeDays > 0 ? Math.round(sumKcal / completeDays) : null;
  const avgProteinG = completeDays > 0 ? round(sumProtein / completeDays, 1) : null;
  const nutritionMeanBiasKcal = completeDays > 0 ? Math.round(sumBias / completeDays) : null;
  const kcalAdherencePct = completeDays > 0 ? round((kcalHitDays / completeDays) * 100, 1) : null;
  const proteinAdherencePct =
    completeDays > 0 ? round((proteinHitDays / completeDays) * 100, 1) : null;

  const expectedSessionsRaw = (input.activeTarget.weeklySessionsTarget * input.windowDays) / 7;
  const trainingSessionsTarget = round(expectedSessionsRaw, 1);
  const trainingAdherencePct =
    expectedSessionsRaw > 0
      ? round(Math.min(100, (input.sessionsCompleted / expectedSessionsRaw) * 100), 1)
      : 100;

  const stepValues: number[] = [];
  for (const date of dates) {
    const steps = input.stepsByDate.get(date);
    if (steps !== undefined) stepValues.push(steps);
  }
  const avgDailySteps =
    stepValues.length > 0
      ? Math.round(stepValues.reduce((sum, v) => sum + v, 0) / stepValues.length)
      : null;
  const stepsAdherencePct =
    avgDailySteps !== null
      ? input.activeTarget.dailyStepsTarget > 0
        ? round(Math.min(100, (avgDailySteps / input.activeTarget.dailyStepsTarget) * 100), 1)
        : 100
      : null;

  const cardioAdherencePct =
    input.activeTarget.weeklyCardioMinsTarget > 0
      ? round(
          Math.min(100, (input.weeklyCardioMins / input.activeTarget.weeklyCardioMinsTarget) * 100),
          1,
        )
      : 100;

  // Weighted compliance score over available pillars (re-normalized if steps or nutrition absent).
  const w = input.policy.complianceWeights;
  const components: Array<{ value: number; weight: number }> = [];
  if (kcalAdherencePct !== null) components.push({ value: kcalAdherencePct, weight: w.nutritionKcal });
  if (proteinAdherencePct !== null) {
    components.push({ value: proteinAdherencePct, weight: w.nutritionProtein });
  }
  components.push({ value: trainingAdherencePct, weight: w.trainingSessions });
  if (stepsAdherencePct !== null) components.push({ value: stepsAdherencePct, weight: w.dailySteps });

  const totalWeight = components.reduce((sum, c) => sum + c.weight, 0);
  const complianceScorePct =
    totalWeight > 0
      ? round(components.reduce((sum, c) => sum + c.value * c.weight, 0) / totalWeight, 1)
      : null;

  const nutritionCompliant =
    kcalAdherencePct !== null && kcalAdherencePct >= input.policy.minAdherenceForRecalibrationPct;
  const trainingCompliant = trainingAdherencePct >= input.policy.minTrainingAdherencePct;
  const isComplianceSufficient = nutritionCompliant && trainingCompliant;

  if (!nutritionCompliant) {
    if (nutritionMeanBiasKcal !== null && nutritionMeanBiasKcal < 0) {
      flags.push('NUTRITION_UNDER_EATING_BIAS');
    } else if (nutritionMeanBiasKcal !== null && nutritionMeanBiasKcal > 0) {
      flags.push('NUTRITION_OVER_EATING_BIAS');
    } else {
      flags.push('NUTRITION_COMPLIANCE_LOW');
    }
  }
  if (!trainingCompliant) {
    flags.push('TRAINING_COMPLIANCE_LOW');
  }
  if (proteinAdherencePct !== null && proteinAdherencePct < input.policy.minAdherenceForRecalibrationPct) {
    flags.push('PROTEIN_FLOOR_MISSED');
  }

  return {
    avgDailyKcal,
    targetDailyKcal: input.activeTarget.dailyKcalTarget,
    nutritionMeanBiasKcal,
    avgProteinG,
    targetProteinG: input.activeTarget.proteinTargetG,
    proteinAdherencePct,
    kcalAdherencePct,
    daysHit,
    daysUnder,
    daysOver,
    daysPartial,
    daysLogged,
    completeDays,
    trainingSessionsTarget,
    trainingAdherencePct,
    avgDailySteps,
    stepsAdherencePct,
    cardioAdherencePct,
    complianceScorePct,
    isComplianceSufficient,
    dayClassifications,
    flags,
  };
}
