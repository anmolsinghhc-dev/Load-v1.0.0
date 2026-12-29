import {
  BodyMeasurementSite,
  InlineStatus,
  MeasurementState,
  type MuscleGroup,
  type PhaseType,
  type Prisma,
  RollupCadence,
  type Sex,
} from '@/lib/prisma-client';
import { db } from '@/lib/db';
import type { DbClient } from '@/lib/db-transaction';
import {
  addLocalDays,
  enumerateLocalDates,
  localDateDiffDays,
  localDateToUtcDate,
  toLocalDateString,
  userLocalToday,
  utcDateToLocalDateString,
} from '@/lib/control-loop/dates';
import {
  computeAsymmetryAlerts,
  computeHypertrophyToWaistRatio,
  computeNavyBodyFatPct,
  computeTissueMass,
  computeWeightTrend,
  type MuscleCircumferenceSnapshot,
  type RawWeightRecord,
  resolveReferenceWeightForDate,
} from '@/lib/control-loop/body-math';
import {
  computeAdaptiveTdee,
  type PhaseOrTargetKcalChangeEvent,
} from '@/lib/control-loop/tdee-engine';
import {
  type AuditSetRow,
  type CardioSetIntervalInput,
  computeFractionalMuscleVolume,
  computeOverloadSummary,
  type DatedWearableWorkout,
  deduplicateCardioWorkouts,
} from '@/lib/control-loop/hypertrophy-engine';
import {
  computeRecoveryAudit,
  type RecoveryBiometricDay,
  type RecoverySubjectiveDay,
} from '@/lib/control-loop/recovery-engine';
import {
  type BitemporalTargetSlice,
  computeAdherenceAudit,
} from '@/lib/control-loop/adherence-engine';
import {
  type AuditPillar,
  CONTROL_LOOP_SCHEMA_VERSION,
  type ExitCriterion,
  exitCriteriaJsonSchema,
  type MetaPolicyRules,
  metaPolicyRulesSchema,
  type MuscleVolumeTargetEntry,
  muscleVolumeTargetsJsonSchema,
  STARTER_META_POLICY_RULES,
  wearableWorkoutsJsonSchema,
} from '@/lib/schemas/control-loop';

export interface InlineAuditExitCriterionResult {
  criterion: string;
  required: boolean;
  target: number | string;
  current: number | string | null;
  met: boolean;
}

// Canonical InlineAuditSnapshot contract (PRD section 5.4).
export interface InlineAuditSnapshot {
  schemaVersion: 1;
  meta: {
    generatedAt: string;
    timezone: string;
    windowStart: string;
    windowEnd: string;
    windowDays: number;
    nonExcludedDays: number;
    excludedDates: Array<{ date: string; tags: string[] }>;
    dataCompleteness: {
      nutritionCompleteDays: number;
      nutritionCompletenessPct: number;
      weighInDays: number;
      weighInCompletenessPct: number;
      recoveryDays: number;
      sleepLoggingCompletenessPct: number;
      activityDays: number;
      trainingSessionsLogged: number;
    };
  };
  blueprint: {
    goalId: string;
    goalName: string;
    goalType: string;
    phaseId: string;
    phaseName: string;
    phaseType: string;
    phaseDayNumber: number;
    phaseTotalPlannedDays: number;
    activeTargetVersion: number;
    washoutActive: boolean;
    exitCriteria: InlineAuditExitCriterionResult[];
  };
  execution: {
    nutrition: {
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
      complianceScorePct: number | null;
    };
    training: {
      sessionsCompleted: number;
      sessionsTarget: number;
      trainingAdherencePct: number;
      muscleBreakdown: Array<{
        muscleGroup: string;
        effectiveWeeklySets: number;
        targetWeeklySets: number | null;
        minMev: number | null;
        maxMrv: number | null;
        frequencyPerWeek: number;
        status: 'UNDER_VOLUME' | 'IN_RANGE' | 'OVER_VOLUME';
      }>;
      overloadSummary: {
        trackedExercises: number;
        progressingCount: number;
        maintainingCount: number;
        stalledExercises: Array<{
          exerciseId: string;
          name: string;
          consecutiveStallSessions: number;
          metricKind: 'E1RM' | 'TONNAGE';
          lastValue: number;
        }>;
        regressingExercises: Array<{
          exerciseId: string;
          name: string;
          dropPct: number;
        }>;
      };
      conditioning: {
        avgDailySteps: number | null;
        targetDailySteps: number;
        stepsAdherencePct: number | null;
        weeklyCardioMins: number;
        targetCardioMins: number;
        cardioAdherencePct: number | null;
        dedupedWearableWorkouts: Array<{
          externalId: string;
          linkedSessionId: string | null;
          durationMins: number;
        }>;
      };
    };
    recovery: {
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
    };
  };
  outcomes: {
    weight: {
      latestWeightKg: number | null;
      currentEwmaKg: number | null;
      previousWindowEwmaKg: number | null;
      observedWeeklyDeltaKg: number | null;
      targetWeeklyDeltaKg: number;
      velocityVarianceKg: number | null;
    };
    energyBalance: {
      impliedAdaptiveTdee14d: number | null;
      impliedAdaptiveTdee28d: number | null;
      tdeeConfidence: 'HIGH' | 'MEDIUM' | 'LOW' | 'INSUFFICIENT';
      impliedDailyDeficitOrSurplus: number | null;
    };
    bodyComp: {
      latestDate: string | null;
      latestWaistCm: number | null;
      waistDeltaSincePhaseStartCm: number | null;
      latestNavyBfPct: number | null;
      bfDeltaSincePhaseStartPct: number | null;
      latestLbmKg: number | null;
      lbmDeltaSincePhaseStartKg: number | null;
      hypertrophyToWaistRatio: number | null;
    };
    muscleSizes: {
      latestDate: string | null;
      measurementState: string | null;
      deltasSincePhaseStartCm: Record<string, number | null>;
      deltasSincePreviousCheckCm: Record<string, number | null>;
      asymmetryAlerts: Array<{
        site: string;
        leftCm: number;
        rightCm: number;
        diffPct: number;
      }>;
    };
  };
  diagnosis: {
    overallStatus: InlineStatus;
    phaseExitReady: boolean;
    isComplianceSufficient: boolean;
    flags: string[];
    recentAdjustments: Array<{
      id: string;
      date: string;
      correlationId: string | null;
      category: string;
      summary: string;
    }>;
  };
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function evaluatePhaseExitCriteria(input: {
  criteria: readonly ExitCriterion[];
  phaseDayNumber: number;
  currentWeightKg: number | null;
  latestBfPct: number | null;
  latestWaistCm: number | null;
}): { exitCriteria: InlineAuditExitCriterionResult[]; phaseExitReady: boolean } {
  const phaseWeeks = round(input.phaseDayNumber / 7, 1);

  const results: InlineAuditExitCriterionResult[] = input.criteria.map((c) => {
    let current: number | string | null = null;
    let met = false;
    const targetNum = typeof c.target === 'number' ? c.target : Number(c.target);

    switch (c.criterion) {
      case 'TARGET_WEIGHT_KG': {
        current = input.currentWeightKg;
        if (current !== null && Number.isFinite(targetNum)) {
          met = c.direction === 'AT_OR_ABOVE' ? current >= targetNum : current <= targetNum;
        }
        break;
      }
      case 'TARGET_BF_PCT': {
        current = input.latestBfPct;
        if (current !== null && Number.isFinite(targetNum)) {
          met = c.direction === 'AT_OR_ABOVE' ? current >= targetNum : current <= targetNum;
        }
        break;
      }
      case 'TARGET_WAIST_CM': {
        current = input.latestWaistCm;
        if (current !== null && Number.isFinite(targetNum)) {
          met = c.direction === 'AT_OR_ABOVE' ? current >= targetNum : current <= targetNum;
        }
        break;
      }
      case 'MIN_WEEKS': {
        current = phaseWeeks;
        if (Number.isFinite(targetNum)) met = phaseWeeks >= targetNum;
        break;
      }
      case 'MAX_WEEKS': {
        current = phaseWeeks;
        if (Number.isFinite(targetNum)) met = phaseWeeks >= targetNum;
        break;
      }
      case 'CUSTOM': {
        current = null;
        met = false;
        break;
      }
    }

    return {
      criterion: c.label ?? c.criterion,
      required: c.required,
      target: c.target,
      current,
      met,
    };
  });

  const required = results.filter((r) => r.required);
  const phaseExitReady = required.length > 0 && required.every((r) => r.met);
  return { exitCriteria: results, phaseExitReady };
}

// Strict top-down parameterized InlineStatus waterfall (PRD section 5.3).
export function evaluateInlineStatusWaterfall(input: {
  nonExcludedDays: number;
  windowDays: number;
  weighInCompletenessPct: number;
  nutritionCompletenessPct: number;
  recoveryStatus: 'OPTIMAL' | 'STRAINED' | 'UNDER_RECOVERED' | 'INSUFFICIENT_DATA';
  isComplianceSufficient: boolean;
  washoutActive: boolean;
  observedWeeklyDeltaKg: number | null;
  targetWeeklyDeltaKg: number;
  weightDeltaToleranceKg: number;
  policy: MetaPolicyRules;
}): InlineStatus {
  // 1. INSUFFICIENT_DATA
  if (
    input.weighInCompletenessPct < input.policy.minWeighInCompletenessPct ||
    input.nutritionCompletenessPct < input.policy.minNutritionCompletenessPct ||
    input.nonExcludedDays < input.policy.minEvaluationWindowDays
  ) {
    return InlineStatus.INSUFFICIENT_DATA;
  }

  // 2. UNDER_RECOVERED
  if (input.recoveryStatus === 'UNDER_RECOVERED') {
    return InlineStatus.UNDER_RECOVERED;
  }

  // 3. COMPLIANCE_GAP
  if (!input.isComplianceSufficient) {
    return InlineStatus.COMPLIANCE_GAP;
  }

  // 4. Calibration checks outside washout window
  if (!input.washoutActive && input.observedWeeklyDeltaKg !== null) {
    const tol = input.weightDeltaToleranceKg;
    const err = input.observedWeeklyDeltaKg - input.targetWeeklyDeltaKg;

    if (
      Math.abs(input.observedWeeklyDeltaKg) < input.policy.phaseStallMaxDeltaKgPerWeek &&
      Math.abs(input.targetWeeklyDeltaKg) >= tol &&
      input.windowDays >= 14
    ) {
      return InlineStatus.PHASE_STALLED;
    }

    if (Math.abs(err) > tol * input.policy.offTrackToleranceMultiplier) {
      return InlineStatus.OFF_TRACK;
    }

    if (Math.abs(err) > tol) {
      return InlineStatus.DRIFTING;
    }
  }

  // 5. Default
  return InlineStatus.ON_TRACK;
}

export interface MeasurementRowForAudit {
  localDate: string; // YYYY-MM-DD
  site: BodyMeasurementSite;
  valueCm: number;
  measurementState: MeasurementState | null;
  waistKind: 'NAVEL' | 'NARROWEST' | null;
  measuredAt: Date;
}

export interface PureInlineAuditInput {
  generatedAt: Date;
  timezone: string;
  userSex: Sex | null;
  userHeightCm: number | null;
  userBodyweightKg: number | null;
  windowStart: string;
  windowEnd: string;
  goal: { id: string; name: string; goalType: string };
  phase: {
    id: string;
    name: string;
    phaseType: PhaseType;
    startDate: string;
    plannedEndDate: string;
    exitCriteria: ExitCriterion[];
  };
  targets: Array<
    BitemporalTargetSlice & {
      muscleVolumeTargets: Partial<Record<MuscleGroup, MuscleVolumeTargetEntry>>;
      minSleepHours?: number | null;
      hrvFloorPctOfBaseline?: number | null;
      rhrMaxDeltaAboveBaseline?: number | null;
    }
  >;
  activeTarget: BitemporalTargetSlice & {
    muscleVolumeTargets: Partial<Record<MuscleGroup, MuscleVolumeTargetEntry>>;
    minSleepHours?: number | null;
    hrvFloorPctOfBaseline?: number | null;
    rhrMaxDeltaAboveBaseline?: number | null;
  };
  policy: MetaPolicyRules;
  nutritionLogs: Array<{ date: string; calories: number; proteinG: number; isCompleteDay: boolean }>;
  weightEntries: RawWeightRecord[];
  biometrics: RecoveryBiometricDay[];
  subjective: RecoverySubjectiveDay[];
  activityLogs: Array<{
    date: string;
    steps: number | null;
    wearableWorkouts: DatedWearableWorkout[];
  }>;
  contextTags: Array<{
    date: string;
    tag: string;
    excludeFromTdee: boolean;
    excludeFromBaseline: boolean;
  }>;
  sets: AuditSetRow[];
  cardioSets: CardioSetIntervalInput[];
  sessionFinishedDates: string[]; // Distinct or all finished session start localDates
  finishedSessionCount: number;
  creditsByExerciseId: ReadonlyMap<string, ReadonlyArray<{ muscleGroup: MuscleGroup; creditFactor: number }>>;
  fallbackVolumeTargets: Partial<Record<MuscleGroup, { mev: number; mrv: number }>>;
  measurements: MeasurementRowForAudit[];
  recentAdjustments: Array<{
    id: string;
    date: string;
    correlationId: string | null;
    category: string;
    summary: string;
  }>;
}

function buildMuscleSnapshot(
  date: string,
  state: MeasurementState,
  rows: readonly MeasurementRowForAudit[],
): MuscleCircumferenceSnapshot {
  const bySite = new Map<BodyMeasurementSite, number>();
  let waistNavel: number | null = null;
  for (const r of rows) {
    if (r.site === BodyMeasurementSite.WAIST) {
      if (r.waistKind === 'NAVEL' || r.waistKind === null) {
        waistNavel = r.valueCm;
      }
      continue;
    }
    bySite.set(r.site, r.valueCm);
  }
  return {
    date,
    measurementState: state,
    shouldersCm: bySite.get(BodyMeasurementSite.SHOULDERS) ?? null,
    chestCm: bySite.get(BodyMeasurementSite.CHEST) ?? null,
    leftArmCm: bySite.get(BodyMeasurementSite.ARM_LEFT) ?? null,
    rightArmCm: bySite.get(BodyMeasurementSite.ARM_RIGHT) ?? null,
    leftForearmCm: bySite.get(BodyMeasurementSite.FOREARM_LEFT) ?? null,
    rightForearmCm: bySite.get(BodyMeasurementSite.FOREARM_RIGHT) ?? null,
    glutesCm: bySite.get(BodyMeasurementSite.HIPS) ?? null,
    leftThighCm: bySite.get(BodyMeasurementSite.THIGH_LEFT) ?? null,
    rightThighCm: bySite.get(BodyMeasurementSite.THIGH_RIGHT) ?? null,
    leftCalfCm: bySite.get(BodyMeasurementSite.CALF_LEFT) ?? null,
    rightCalfCm: bySite.get(BodyMeasurementSite.CALF_RIGHT) ?? null,
    waistNavelCm: waistNavel,
  };
}

function snapshotDeltas(
  base: MuscleCircumferenceSnapshot | null,
  curr: MuscleCircumferenceSnapshot | null,
): Record<string, number | null> {
  const keys = [
    'shouldersCm',
    'chestCm',
    'leftArmCm',
    'rightArmCm',
    'leftForearmCm',
    'rightForearmCm',
    'glutesCm',
    'leftThighCm',
    'rightThighCm',
    'leftCalfCm',
    'rightCalfCm',
  ] as const;
  const out: Record<string, number | null> = {};
  for (const key of keys) {
    const b = base?.[key];
    const c = curr?.[key];
    out[key] = b != null && c != null ? round(c - b, 2) : null;
  }
  return out;
}

export function computeInlineAuditSnapshot(input: PureInlineAuditInput): InlineAuditSnapshot {
  const flags = new Set<string>();
  const windowDays = Math.max(1, localDateDiffDays(input.windowStart, input.windowEnd) + 1);
  const windowDateList = enumerateLocalDates(input.windowStart, input.windowEnd);
  const windowDateSet = new Set(windowDateList);

  const tdeeExcludedDates = new Set<string>();
  const baselineExcludedDates = new Set<string>();
  const tagsByDate = new Map<string, string[]>();
  for (const tag of input.contextTags) {
    if (tag.excludeFromTdee) tdeeExcludedDates.add(tag.date);
    if (tag.excludeFromBaseline) baselineExcludedDates.add(tag.date);
    if (windowDateSet.has(tag.date)) {
      const existing = tagsByDate.get(tag.date) ?? [];
      existing.push(tag.tag);
      tagsByDate.set(tag.date, existing);
    }
  }

  const excludedDates = [...tagsByDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, tags]) => ({ date, tags }));
  const nonExcludedDays = windowDateList.filter((d) => !tdeeExcludedDates.has(d)).length;

  // 1. Weight trend (warmed up EWMA + OLS slope)
  const weightTrend = computeWeightTrend({
    entries: input.weightEntries,
    timezone: input.timezone,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    excludedDates: tdeeExcludedDates,
    excludeTagged: true,
  });
  for (const f of weightTrend.flags) flags.add(f);

  // 2. Washout events (phase start + calorie steps > threshold)
  const washoutEvents: PhaseOrTargetKcalChangeEvent[] = [
    { date: input.phase.startDate, kind: 'PHASE_START' },
  ];
  const nonSupersededTargets = input.targets
    .filter((t) => t.supersededAt === null)
    .sort((a, b) => a.version - b.version);
  for (let i = 1; i < nonSupersededTargets.length; i++) {
    const prev = nonSupersededTargets[i - 1]!;
    const curr = nonSupersededTargets[i]!;
    washoutEvents.push({
      date: curr.effectiveFrom,
      kind: 'KCAL_CHANGE',
      kcalDelta: curr.dailyKcalTarget - prev.dailyKcalTarget,
    });
  }

  // 3. Adaptive TDEE
  const tdee = computeAdaptiveTdee({
    windowEnd: input.windowEnd,
    timezone: input.timezone,
    nutritionLogs: input.nutritionLogs,
    weightEntries: input.weightEntries,
    excludedDates: tdeeExcludedDates,
    washoutEvents,
    policy: input.policy,
  });
  for (const f of tdee.flags) flags.add(f);

  // 4. Muscle volume, overload & cardio dedup
  const muscleBreakdown = computeFractionalMuscleVolume({
    sets: input.sets,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    windowDays,
    timezone: input.timezone,
    maxEffectiveRir: input.policy.maxEffectiveRir,
    creditsByExerciseId: input.creditsByExerciseId,
    phaseVolumeTargets: input.activeTarget.muscleVolumeTargets,
    fallbackVolumeTargets: input.fallbackVolumeTargets,
  });

  const overload = computeOverloadSummary({
    sets: input.sets,
    userBodyweightKg: input.userBodyweightKg,
    phaseType: input.phase.phaseType,
  });

  const allWearableWorkouts = input.activityLogs.flatMap((a) => a.wearableWorkouts);
  const cardio = deduplicateCardioWorkouts({
    cardioSets: input.cardioSets,
    wearableWorkouts: allWearableWorkouts,
    timezone: input.timezone,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    windowDays,
  });
  for (const f of cardio.flags) flags.add(f);

  // 5. Recovery audit
  const recovery = computeRecoveryAudit({
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    biometrics: input.biometrics,
    subjective: input.subjective,
    excludedBaselineDates: baselineExcludedDates,
    policy: input.policy,
    targetOverrides: {
      minSleepHours: input.activeTarget.minSleepHours,
      hrvFloorPctOfBaseline: input.activeTarget.hrvFloorPctOfBaseline,
      rhrMaxDeltaAboveBaseline: input.activeTarget.rhrMaxDeltaAboveBaseline,
    },
  });
  for (const f of recovery.flags) flags.add(f);

  // 6. Adherence audit
  const stepsByDate = new Map<string, number>();
  for (const a of input.activityLogs) {
    if (a.steps !== null && windowDateSet.has(a.date)) {
      stepsByDate.set(a.date, a.steps);
    }
  }
  const adherence = computeAdherenceAudit({
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    windowDays,
    targets: input.targets,
    activeTarget: input.activeTarget,
    nutritionLogs: input.nutritionLogs,
    sessionsCompleted: input.finishedSessionCount,
    stepsByDate,
    weeklyCardioMins: cardio.weeklyCardioMins,
    policy: input.policy,
  });
  for (const f of adherence.flags) flags.add(f);

  // 7. Body composition (Navy BF%, LBM/FM) & muscle circumferences
  const byDateMeasurements = new Map<string, MeasurementRowForAudit[]>();
  for (const row of input.measurements) {
    if (row.localDate > input.windowEnd) continue;
    const list = byDateMeasurements.get(row.localDate) ?? [];
    list.push(row);
    byDateMeasurements.set(row.localDate, list);
  }
  const sortedMeasDates = [...byDateMeasurements.keys()].sort();

  const navyByDate: Array<{
    date: string;
    waistCm: number | null;
    bfPct: number | null;
    lbmKg: number | null;
  }> = [];

  for (const date of sortedMeasDates) {
    const rows = byDateMeasurements.get(date)!;
    let waist: number | null = null;
    let neck: number | null = null;
    let hips: number | null = null;
    for (const r of rows) {
      if (r.site === BodyMeasurementSite.WAIST && (r.waistKind === 'NAVEL' || r.waistKind === null)) {
        waist = r.valueCm;
      } else if (r.site === BodyMeasurementSite.NECK) {
        neck = r.valueCm;
      } else if (r.site === BodyMeasurementSite.HIPS) {
        hips = r.valueCm;
      }
    }
    if (waist === null && neck === null && hips === null) continue;
    const navy = computeNavyBodyFatPct({
      sex: input.userSex,
      heightCm: input.userHeightCm,
      waistNavelCm: waist,
      neckCm: neck,
      hipCm: hips,
    });
    if (navy.flag && date === sortedMeasDates[sortedMeasDates.length - 1]) {
      flags.add(navy.flag);
    }
    const refWeight = resolveReferenceWeightForDate(weightTrend.dailyWeights, date);
    const { lbmKg } = computeTissueMass(refWeight, navy.bfPct);
    navyByDate.push({ date, waistCm: waist, bfPct: navy.bfPct, lbmKg });
  }

  const latestComp = navyByDate.length > 0 ? navyByDate[navyByDate.length - 1]! : null;
  const phaseCompBaseline =
    navyByDate.find((c) => c.date >= input.phase.startDate) ??
    [...navyByDate].reverse().find((c) => c.date < input.phase.startDate) ??
    null;

  // Muscle size snapshots grouped by (date, measurementState).
  const stateSnapshots: MuscleCircumferenceSnapshot[] = [];
  for (const date of sortedMeasDates) {
    const rows = byDateMeasurements.get(date)!;
    const byState = new Map<MeasurementState, MeasurementRowForAudit[]>();
    const waistNavelRows = rows.filter(
      (r) =>
        r.site === BodyMeasurementSite.WAIST && (r.waistKind === 'NAVEL' || r.waistKind === null),
    );
    for (const r of rows) {
      if (!r.measurementState) continue;
      const list = byState.get(r.measurementState) ?? [];
      list.push(r);
      byState.set(r.measurementState, list);
    }
    for (const [state, stateRows] of byState.entries()) {
      const combined = [...stateRows];
      if (
        !combined.some((r) => r.site === BodyMeasurementSite.WAIST) &&
        waistNavelRows.length > 0
      ) {
        combined.push(waistNavelRows[waistNavelRows.length - 1]!);
      }
      stateSnapshots.push(buildMuscleSnapshot(date, state, combined));
    }
  }

  const latestMuscleSnap =
    stateSnapshots.length > 0 ? stateSnapshots[stateSnapshots.length - 1]! : null;
  const matchingStateSnaps = latestMuscleSnap
    ? stateSnapshots.filter((s) => s.measurementState === latestMuscleSnap.measurementState)
    : [];
  const prevMuscleSnap =
    matchingStateSnaps.length >= 2 ? matchingStateSnaps[matchingStateSnaps.length - 2]! : null;
  const phaseStartMuscleSnap =
    matchingStateSnaps.find((s) => s.date >= input.phase.startDate && s !== latestMuscleSnap) ??
    [...matchingStateSnaps].reverse().find((s) => s.date < input.phase.startDate) ??
    null;

  const htw = computeHypertrophyToWaistRatio(phaseStartMuscleSnap, latestMuscleSnap);
  const asymmetryAlerts = computeAsymmetryAlerts(latestMuscleSnap);

  // 8. Data completeness metrics
  const nutritionCompleteDays = input.nutritionLogs.filter(
    (n) => n.isCompleteDay && windowDateSet.has(n.date) && !tdeeExcludedDates.has(n.date),
  ).length;
  const nutritionCompletenessPct =
    nonExcludedDays > 0 ? round((nutritionCompleteDays / nonExcludedDays) * 100, 1) : 0;
  const weighInDays = weightTrend.validWindowPointCount;
  const weighInCompletenessPct =
    nonExcludedDays > 0 ? round((weighInDays / nonExcludedDays) * 100, 1) : 0;
  const recoveryDays = input.biometrics.filter(
    (b) =>
      windowDateSet.has(b.date) &&
      !baselineExcludedDates.has(b.date) &&
      (b.sleepDurationMins != null || b.hrvRmssdMs != null || b.restingHrBpm != null),
  ).length;
  const activityDays = input.activityLogs.filter(
    (a) => windowDateSet.has(a.date) && a.steps !== null,
  ).length;

  // 9. Phase timing & orthogonal exit criteria
  const phaseDayNumber = Math.max(1, localDateDiffDays(input.phase.startDate, input.windowEnd) + 1);
  const phaseTotalPlannedDays = Math.max(
    1,
    localDateDiffDays(input.phase.startDate, input.phase.plannedEndDate) + 1,
  );
  const { exitCriteria, phaseExitReady } = evaluatePhaseExitCriteria({
    criteria: input.phase.exitCriteria,
    phaseDayNumber,
    currentWeightKg: weightTrend.currentEwmaKg ?? weightTrend.latestWeightKg,
    latestBfPct: latestComp?.bfPct ?? null,
    latestWaistCm: latestComp?.waistCm ?? null,
  });

  // 10. Overall status waterfall
  const overallStatus = evaluateInlineStatusWaterfall({
    nonExcludedDays,
    windowDays,
    weighInCompletenessPct,
    nutritionCompletenessPct,
    recoveryStatus: recovery.recoveryStatus,
    isComplianceSufficient: adherence.isComplianceSufficient,
    washoutActive: tdee.washoutActive,
    observedWeeklyDeltaKg: weightTrend.observedWeeklyDeltaKg,
    targetWeeklyDeltaKg: input.activeTarget.targetWeeklyWeightDeltaKg,
    weightDeltaToleranceKg: input.activeTarget.weightDeltaToleranceKg,
    policy: input.policy,
  });

  const velocityVarianceKg =
    weightTrend.observedWeeklyDeltaKg !== null
      ? round(
          weightTrend.observedWeeklyDeltaKg - input.activeTarget.targetWeeklyWeightDeltaKg,
          3,
        )
      : null;

  return {
    schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
    meta: {
      generatedAt: input.generatedAt.toISOString(),
      timezone: input.timezone,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      windowDays,
      nonExcludedDays,
      excludedDates,
      dataCompleteness: {
        nutritionCompleteDays,
        nutritionCompletenessPct,
        weighInDays,
        weighInCompletenessPct,
        recoveryDays,
        sleepLoggingCompletenessPct: recovery.sleepLoggingCompletenessPct,
        activityDays,
        trainingSessionsLogged: input.finishedSessionCount,
      },
    },
    blueprint: {
      goalId: input.goal.id,
      goalName: input.goal.name,
      goalType: input.goal.goalType,
      phaseId: input.phase.id,
      phaseName: input.phase.name,
      phaseType: input.phase.phaseType,
      phaseDayNumber,
      phaseTotalPlannedDays,
      activeTargetVersion: input.activeTarget.version,
      washoutActive: tdee.washoutActive,
      exitCriteria,
    },
    execution: {
      nutrition: {
        avgDailyKcal: adherence.avgDailyKcal,
        targetDailyKcal: adherence.targetDailyKcal,
        nutritionMeanBiasKcal: adherence.nutritionMeanBiasKcal,
        avgProteinG: adherence.avgProteinG,
        targetProteinG: adherence.targetProteinG,
        proteinAdherencePct: adherence.proteinAdherencePct,
        kcalAdherencePct: adherence.kcalAdherencePct,
        daysHit: adherence.daysHit,
        daysUnder: adherence.daysUnder,
        daysOver: adherence.daysOver,
        daysPartial: adherence.daysPartial,
        daysLogged: adherence.daysLogged,
        complianceScorePct: adherence.complianceScorePct,
      },
      training: {
        sessionsCompleted: input.finishedSessionCount,
        sessionsTarget: adherence.trainingSessionsTarget,
        trainingAdherencePct: adherence.trainingAdherencePct,
        muscleBreakdown,
        overloadSummary: overload.summary,
        conditioning: {
          avgDailySteps: adherence.avgDailySteps,
          targetDailySteps: input.activeTarget.dailyStepsTarget,
          stepsAdherencePct: adherence.stepsAdherencePct,
          weeklyCardioMins: cardio.weeklyCardioMins,
          targetCardioMins: input.activeTarget.weeklyCardioMinsTarget,
          cardioAdherencePct: adherence.cardioAdherencePct,
          dedupedWearableWorkouts: cardio.dedupedWearableWorkouts.map((w) => ({
            externalId: w.externalId,
            linkedSessionId: w.linkedSessionId,
            durationMins: w.durationMins,
          })),
        },
      },
      recovery: {
        avgSleepHours: recovery.avgSleepHours,
        minSleepTargetHours: recovery.minSleepTargetHours,
        avgDailySleepDebtHours: recovery.avgDailySleepDebtHours,
        sleepLoggingCompletenessPct: recovery.sleepLoggingCompletenessPct,
        medianHrvMs: recovery.medianHrvMs,
        baseline28dHrvMedianMs: recovery.baseline28dHrvMedianMs,
        baseline28dHrvIqrMs: recovery.baseline28dHrvIqrMs,
        hrvPctOfBaseline: recovery.hrvPctOfBaseline,
        medianRhrBpm: recovery.medianRhrBpm,
        baseline28dRhrMedianBpm: recovery.baseline28dRhrMedianBpm,
        baseline28dRhrIqrBpm: recovery.baseline28dRhrIqrBpm,
        rhrDeltaBpm: recovery.rhrDeltaBpm,
        avgEnergyScore: recovery.avgEnergyScore,
        avgSorenessScore: recovery.avgSorenessScore,
        avgStressScore: recovery.avgStressScore,
        recoveryStatus: recovery.recoveryStatus,
      },
    },
    outcomes: {
      weight: {
        latestWeightKg: weightTrend.latestWeightKg,
        currentEwmaKg: weightTrend.currentEwmaKg,
        previousWindowEwmaKg: weightTrend.previousWindowEwmaKg,
        observedWeeklyDeltaKg: weightTrend.observedWeeklyDeltaKg,
        targetWeeklyDeltaKg: input.activeTarget.targetWeeklyWeightDeltaKg,
        velocityVarianceKg,
      },
      energyBalance: {
        impliedAdaptiveTdee14d: tdee.impliedAdaptiveTdee14d,
        impliedAdaptiveTdee28d: tdee.impliedAdaptiveTdee28d,
        tdeeConfidence: tdee.tdeeConfidence,
        impliedDailyDeficitOrSurplus: tdee.impliedDailyDeficitOrSurplus,
      },
      bodyComp: {
        latestDate: latestComp?.date ?? null,
        latestWaistCm: latestComp?.waistCm ?? null,
        waistDeltaSincePhaseStartCm:
          latestComp?.waistCm != null &&
          phaseCompBaseline?.waistCm != null &&
          latestComp !== phaseCompBaseline
            ? round(latestComp.waistCm - phaseCompBaseline.waistCm, 2)
            : null,
        latestNavyBfPct: latestComp?.bfPct ?? null,
        bfDeltaSincePhaseStartPct:
          latestComp?.bfPct != null &&
          phaseCompBaseline?.bfPct != null &&
          latestComp !== phaseCompBaseline
            ? round(latestComp.bfPct - phaseCompBaseline.bfPct, 2)
            : null,
        latestLbmKg: latestComp?.lbmKg ?? null,
        lbmDeltaSincePhaseStartKg:
          latestComp?.lbmKg != null &&
          phaseCompBaseline?.lbmKg != null &&
          latestComp !== phaseCompBaseline
            ? round(latestComp.lbmKg - phaseCompBaseline.lbmKg, 2)
            : null,
        hypertrophyToWaistRatio: htw.ratio,
      },
      muscleSizes: {
        latestDate: latestMuscleSnap?.date ?? null,
        measurementState: latestMuscleSnap?.measurementState ?? null,
        deltasSincePhaseStartCm: snapshotDeltas(phaseStartMuscleSnap, latestMuscleSnap),
        deltasSincePreviousCheckCm: snapshotDeltas(prevMuscleSnap, latestMuscleSnap),
        asymmetryAlerts,
      },
    },
    diagnosis: {
      overallStatus,
      phaseExitReady,
      isComplianceSufficient: adherence.isComplianceSufficient,
      flags: [...flags].sort(),
      recentAdjustments: input.recentAdjustments,
    },
  };
}

export function sliceAuditByPillar(
  snapshot: InlineAuditSnapshot,
  pillar: AuditPillar,
): Partial<InlineAuditSnapshot> & Pick<InlineAuditSnapshot, 'schemaVersion' | 'meta' | 'blueprint' | 'diagnosis'> {
  if (pillar === 'ALL') return snapshot;
  const base = {
    schemaVersion: snapshot.schemaVersion,
    meta: snapshot.meta,
    blueprint: snapshot.blueprint,
    diagnosis: snapshot.diagnosis,
  };
  switch (pillar) {
    case 'NUTRITION':
      return {
        ...base,
        execution: {
          nutrition: snapshot.execution.nutrition,
          training: {
            ...snapshot.execution.training,
            muscleBreakdown: [],
            overloadSummary: {
              trackedExercises: 0,
              progressingCount: 0,
              maintainingCount: 0,
              stalledExercises: [],
              regressingExercises: [],
            },
          },
          recovery: snapshot.execution.recovery,
        },
        outcomes: {
          ...snapshot.outcomes,
          muscleSizes: {
            latestDate: null,
            measurementState: null,
            deltasSincePhaseStartCm: {},
            deltasSincePreviousCheckCm: {},
            asymmetryAlerts: [],
          },
        },
      };
    case 'TRAINING':
      return {
        ...base,
        execution: {
          ...snapshot.execution,
          training: snapshot.execution.training,
        },
      };
    case 'RECOVERY':
      return {
        ...base,
        execution: {
          ...snapshot.execution,
          recovery: snapshot.execution.recovery,
        },
      };
    case 'OUTCOMES':
      return { ...base, outcomes: snapshot.outcomes };
    case 'HYPERTROPHY':
      return {
        ...base,
        execution: {
          ...snapshot.execution,
          training: snapshot.execution.training,
        },
        outcomes: {
          ...snapshot.outcomes,
          bodyComp: snapshot.outcomes.bodyComp,
          muscleSizes: snapshot.outcomes.muscleSizes,
        },
      };
  }
}

export function parsePolicyRulesOrDefault(raw: unknown): MetaPolicyRules {
  const parsed = metaPolicyRulesSchema.safeParse(raw);
  return parsed.success ? parsed.data : STARTER_META_POLICY_RULES;
}

export async function runInlineAudit(
  userId: string,
  options: {
    windowDays?: number;
    phaseId?: string;
    windowEndOverride?: string;
    persistRollup?: boolean;
    cadence?: RollupCadence;
    now?: Date;
  } = {},
  client: DbClient = db,
): Promise<{
  snapshot: InlineAuditSnapshot;
  policy: MetaPolicyRules;
  policyId: string | null;
  policyVersion: number;
  rollupId: string | null;
}> {
  const now = options.now ?? new Date();
  const windowDays = Math.max(1, Math.min(90, options.windowDays ?? 14));

  const user = await client.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true,
      timezone: true,
      sex: true,
      heightCm: true,
      bodyweight: true,
    },
  });

  const phase = options.phaseId
    ? await client.phase.findFirst({
        where: { id: options.phaseId, userId },
        include: {
          goal: true,
          targets: { orderBy: { version: 'asc' } },
        },
      })
    : await client.phase.findFirst({
        where: { userId, status: 'ACTIVE' },
        include: {
          goal: true,
          targets: { orderBy: { version: 'asc' } },
        },
      });

  if (!phase) {
    throw new Error(options.phaseId ? 'Phase not found.' : 'No active phase found.');
  }

  const nonSuperseded = phase.targets.filter((t) => t.supersededAt === null);
  const activeTargetRow =
    nonSuperseded.find((t) => t.effectiveTo === null) ??
    nonSuperseded[nonSuperseded.length - 1];
  if (!activeTargetRow) {
    throw new Error('Phase has no active target.');
  }

  const policyRow = await client.metaRulePolicy.findFirst({
    where: { userId, isActive: true },
    orderBy: { version: 'desc' },
  });
  const policy = policyRow
    ? parsePolicyRulesOrDefault(policyRow.rulesJson)
    : STARTER_META_POLICY_RULES;

  const windowEnd = options.windowEndOverride ?? userLocalToday(user.timezone, now);
  const windowStart = addLocalDays(windowEnd, -(windowDays - 1));
  const lookbackStart = addLocalDays(windowStart, -28);
  const lookbackStartDate = localDateToUtcDate(lookbackStart);
  const windowEndDate = localDateToUtcDate(windowEnd);
  const phaseStartStr = utcDateToLocalDateString(phase.startDate);
  // Wide UTC buffer for timestamped queries so timezone offsets never clip edges.
  const queryStartInstant = new Date(
    localDateToUtcDate(
      addLocalDays(phaseStartStr < lookbackStart ? phaseStartStr : lookbackStart, -1),
    ).getTime(),
  );
  const queryEndInstant = new Date(localDateToUtcDate(addLocalDays(windowEnd, 2)).getTime());

  const [
    nutritionRows,
    weightRows,
    biometricRows,
    subjectiveRows,
    activityRows,
    tagRows,
    sessions,
    volumeTargets,
    measurementRows,
    adjustments,
  ] = await Promise.all([
    client.nutritionLog.findMany({
      where: { userId, date: { gte: lookbackStartDate, lte: windowEndDate } },
      orderBy: { date: 'asc' },
    }),
    client.bodyweightEntry.findMany({
      where: { userId, measuredAt: { lte: queryEndInstant } },
      orderBy: [{ measuredAt: 'asc' }, { id: 'asc' }],
      select: { id: true, weightKg: true, measuredAt: true, localDate: true },
    }),
    client.biometricRecoveryLog.findMany({
      where: { userId, date: { gte: lookbackStartDate, lte: windowEndDate } },
      orderBy: { date: 'asc' },
    }),
    client.subjectiveCheckIn.findMany({
      where: { userId, date: { gte: lookbackStartDate, lte: windowEndDate } },
      orderBy: { date: 'asc' },
    }),
    client.dailyActivityLog.findMany({
      where: { userId, date: { gte: lookbackStartDate, lte: windowEndDate } },
      orderBy: { date: 'asc' },
    }),
    client.dayContextTag.findMany({
      where: { userId, date: { gte: lookbackStartDate, lte: windowEndDate } },
      orderBy: { date: 'asc' },
    }),
    client.session.findMany({
      where: {
        userId,
        finishedAt: { not: null },
        startedAt: { gte: queryStartInstant, lte: queryEndInstant },
      },
      orderBy: { startedAt: 'asc' },
      include: {
        sets: {
          include: {
            exercise: {
              include: { muscleCredits: true },
            },
          },
        },
      },
    }),
    client.volumeTarget.findMany({ where: { userId } }),
    client.bodyMeasurement.findMany({
      where: { userId, measuredAt: { lte: queryEndInstant } },
      orderBy: [{ measuredAt: 'asc' }, { id: 'asc' }],
    }),
    client.adjustmentLedger.findMany({
      where: { userId, phaseId: phase.id },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        createdAt: true,
        correlationId: true,
        category: true,
        summary: true,
      },
    }),
  ]);

  const mappedTargets = phase.targets.map((t) => {
    const volParsed = muscleVolumeTargetsJsonSchema.safeParse(t.muscleVolumeTargetsJson);
    return {
      version: t.version,
      effectiveFrom: utcDateToLocalDateString(t.effectiveFrom),
      effectiveTo: t.effectiveTo ? utcDateToLocalDateString(t.effectiveTo) : null,
      supersededAt: t.supersededAt,
      dailyKcalTarget: t.dailyKcalTarget,
      proteinTargetG: t.proteinTargetG,
      kcalTolerancePct: t.kcalTolerancePct,
      proteinFloorPct: t.proteinFloorPct,
      weeklySessionsTarget: t.weeklySessionsTarget,
      dailyStepsTarget: t.dailyStepsTarget,
      weeklyCardioMinsTarget: t.weeklyCardioMinsTarget,
      targetWeeklyWeightDeltaKg: t.targetWeeklyWeightDeltaKg,
      weightDeltaToleranceKg: t.weightDeltaToleranceKg,
      muscleVolumeTargets: volParsed.success ? volParsed.data.targets : {},
      minSleepHours: t.minSleepHours,
      hrvFloorPctOfBaseline: t.hrvFloorPctOfBaseline,
      rhrMaxDeltaAboveBaseline: t.rhrMaxDeltaAboveBaseline,
    };
  });
  const activeTarget = mappedTargets.find((t) => t.version === activeTargetRow.version)!;

  const creditsByExerciseId = new Map<
    string,
    Array<{ muscleGroup: MuscleGroup; creditFactor: number }>
  >();
  const auditSets: AuditSetRow[] = [];
  const cardioSets: CardioSetIntervalInput[] = [];
  const sessionFinishedDates: string[] = [];
  let finishedSessionCount = 0;

  for (const s of sessions) {
    const sessionLocalDate = toLocalDateString(s.startedAt, user.timezone);
    const inWindow = sessionLocalDate >= windowStart && sessionLocalDate <= windowEnd;
    const inPhase = sessionLocalDate >= phaseStartStr && sessionLocalDate <= windowEnd;

    if (inWindow) {
      finishedSessionCount++;
      sessionFinishedDates.push(sessionLocalDate);
    }

    for (const set of s.sets) {
      if (set.exercise.muscleCredits.length > 0 && !creditsByExerciseId.has(set.exerciseId)) {
        creditsByExerciseId.set(
          set.exerciseId,
          set.exercise.muscleCredits.map((c) => ({
            muscleGroup: c.muscleGroup,
            creditFactor: c.creditFactor,
          })),
        );
      }
      if (inWindow && set.durationSec != null) {
        cardioSets.push({
          sessionId: s.id,
          sessionStartedAt: s.startedAt,
          sessionFinishedAt: s.finishedAt,
          durationSec: set.durationSec,
          completedAt: set.completedAt,
          isWarmup: set.isWarmup,
        });
      }
      if (inPhase || inWindow) {
        auditSets.push({
          id: set.id,
          sessionId: s.id,
          sessionStartedAt: s.startedAt,
          sessionFinishedAt: s.finishedAt,
          exerciseId: set.exerciseId,
          exerciseName: set.exercise.name,
          primaryMuscleGroup: set.exercise.muscleGroup,
          usesBodyweight: set.exercise.usesBodyweight,
          weight: set.weight,
          reps: set.reps,
          rir: set.rir,
          isWarmup: set.isWarmup,
          durationSec: set.durationSec,
          completedAt: set.completedAt,
        });
      }
    }
  }

  const exitParsed = exitCriteriaJsonSchema.safeParse(phase.exitCriteriaJson);
  const fallbackVolumeTargets: Partial<Record<MuscleGroup, { mev: number; mrv: number }>> = {};
  for (const vt of volumeTargets) {
    fallbackVolumeTargets[vt.muscleGroup] = { mev: vt.mev, mrv: vt.mrv };
  }

  const snapshot = computeInlineAuditSnapshot({
    generatedAt: now,
    timezone: user.timezone,
    userSex: user.sex,
    userHeightCm: user.heightCm,
    userBodyweightKg: user.bodyweight,
    windowStart,
    windowEnd,
    goal: { id: phase.goal.id, name: phase.goal.name, goalType: phase.goal.goalType },
    phase: {
      id: phase.id,
      name: phase.name,
      phaseType: phase.phaseType,
      startDate: phaseStartStr,
      plannedEndDate: utcDateToLocalDateString(phase.plannedEndDate),
      exitCriteria: exitParsed.success ? exitParsed.data.criteria : [],
    },
    targets: mappedTargets,
    activeTarget,
    policy,
    nutritionLogs: nutritionRows.map((n) => ({
      date: utcDateToLocalDateString(n.date),
      calories: n.calories,
      proteinG: n.proteinG,
      isCompleteDay: n.isCompleteDay,
    })),
    weightEntries: weightRows,
    biometrics: biometricRows.map((b) => ({
      date: utcDateToLocalDateString(b.date),
      sleepDurationMins: b.sleepDurationMins,
      hrvRmssdMs: b.hrvRmssdMs,
      restingHrBpm: b.restingHrBpm,
    })),
    subjective: subjectiveRows.map((sub) => ({
      date: utcDateToLocalDateString(sub.date),
      energyScore: sub.energyScore,
      sorenessScore: sub.sorenessScore,
      stressScore: sub.stressScore,
    })),
    activityLogs: activityRows.map((a) => {
      const dateStr = utcDateToLocalDateString(a.date);
      const parsed = wearableWorkoutsJsonSchema.safeParse(a.wearableWorkoutsJson);
      return {
        date: dateStr,
        steps: a.steps,
        wearableWorkouts: parsed.success
          ? parsed.data.workouts.map((w) => ({ date: dateStr, workout: w }))
          : [],
      };
    }),
    contextTags: tagRows.map((t) => ({
      date: utcDateToLocalDateString(t.date),
      tag: t.tag,
      excludeFromTdee: t.excludeFromTdee,
      excludeFromBaseline: t.excludeFromBaseline,
    })),
    sets: auditSets,
    cardioSets,
    sessionFinishedDates,
    finishedSessionCount,
    creditsByExerciseId,
    fallbackVolumeTargets,
    measurements: measurementRows.map((m) => ({
      localDate: m.localDate
        ? utcDateToLocalDateString(m.localDate)
        : toLocalDateString(m.measuredAt, user.timezone),
      site: m.site,
      valueCm: m.valueCm,
      measurementState: m.measurementState,
      waistKind: m.waistKind,
      measuredAt: m.measuredAt,
    })),
    recentAdjustments: adjustments.map((a) => ({
      id: a.id,
      date: toLocalDateString(a.createdAt, user.timezone),
      correlationId: a.correlationId,
      category: a.category,
      summary: a.summary,
    })),
  });

  let rollupId: string | null = null;
  if (options.persistRollup) {
    const cadence = options.cadence ?? RollupCadence.WEEKLY;
    const wStartDate = localDateToUtcDate(windowStart);
    const wEndDate = localDateToUtcDate(windowEnd);
    const flagsPayload = {
      schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
      flags: snapshot.diagnosis.flags,
    } as unknown as Prisma.InputJsonValue;
    const metricsPayload = {
      schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
      snapshot,
    } as unknown as Prisma.InputJsonValue;

    const rollup = await client.periodRollup.upsert({
      where: {
        userId_cadence_windowStart_windowEnd: {
          userId,
          cadence,
          windowStart: wStartDate,
          windowEnd: wEndDate,
        },
      },
      create: {
        userId,
        phaseId: phase.id,
        cadence,
        windowStart: wStartDate,
        windowEnd: wEndDate,
        inlineStatus: snapshot.diagnosis.overallStatus,
        phaseExitReady: snapshot.diagnosis.phaseExitReady,
        flagsJson: flagsPayload,
        metricsJson: metricsPayload,
        computedAt: now,
      },
      update: {
        phaseId: phase.id,
        inlineStatus: snapshot.diagnosis.overallStatus,
        phaseExitReady: snapshot.diagnosis.phaseExitReady,
        flagsJson: flagsPayload,
        metricsJson: metricsPayload,
        computedAt: now,
      },
      select: { id: true },
    });
    rollupId = rollup.id;
  }

  return {
    snapshot,
    policy,
    policyId: policyRow?.id ?? null,
    policyVersion: policyRow?.version ?? 0,
    rollupId,
  };
}
