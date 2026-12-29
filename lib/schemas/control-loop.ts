import { z } from 'zod';
import {
  AdjustmentCategory,
  DayContextType,
  GoalStatus,
  GoalType,
  MeasurementState,
  MuscleGroup,
  PhaseType,
  RollupCadence,
} from '@/lib/prisma-client';
import { BODYWEIGHT_MAX_KG, BODYWEIGHT_MIN_KG } from '@/lib/schemas/bodyweight';
import { MAX_DISTANCE_M } from '@/lib/cardio';
import {
  addLocalDays,
  isValidLocalDateString,
  isValidTimeZone,
  userLocalToday,
} from '@/lib/control-loop/dates';

export const CONTROL_LOOP_SCHEMA_VERSION = 1 as const;
export const CONTROL_LOOP_MAX_BATCH = 31;

// ---------------------------------------------------------------------------
// Dates & Timezones
// ---------------------------------------------------------------------------

export const ianaTimeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(isValidTimeZone, { message: 'Invalid IANA timezone identifier.' });

export const localDateStringSchema = z
  .string()
  .trim()
  .refine(isValidLocalDateString, {
    message: 'Expected a valid calendar date in YYYY-MM-DD format.',
  });

// Rejects dates strictly beyond userLocalToday(timezone) + 1 day.
export function assertNotBeyondTomorrow(
  dateStr: string,
  timezone: string,
  now: Date = new Date(),
): void {
  const maxAllowed = addLocalDays(userLocalToday(timezone, now), 1);
  if (dateStr > maxAllowed) {
    throw new Error(
      `Date ${dateStr} is in the future (maximum allowed for timezone ${timezone} is ${maxAllowed}).`,
    );
  }
}

export function isNotBeyondTomorrow(
  dateStr: string,
  timezone: string,
  now: Date = new Date(),
): boolean {
  const maxAllowed = addLocalDays(userLocalToday(timezone, now), 1);
  return dateStr <= maxAllowed;
}

export function createLocalDateSchema(timezone: string, now: Date = new Date()) {
  return localDateStringSchema.refine((dateStr) => isNotBeyondTomorrow(dateStr, timezone, now), {
    message: `Date cannot be more than 1 day ahead of today in ${timezone}.`,
  });
}

// ---------------------------------------------------------------------------
// Manual Override Allowlists (PRD sections 3.1 & 8.1)
// ---------------------------------------------------------------------------

export const BIOMETRIC_LOCKABLE_FIELDS = [
  'sleepDurationMins',
  'timeInBedMins',
  'sleepEfficiencyPct',
  'deepSleepMins',
  'remSleepMins',
  'lightSleepMins',
  'awakeMins',
  'sleepStartAt',
  'sleepEndAt',
  'hrvRmssdMs',
  'restingHrBpm',
  'respiratoryRate',
  'spo2Pct',
  'skinTempDeltaC',
  'readinessScore',
] as const;

export type BiometricLockableField = (typeof BIOMETRIC_LOCKABLE_FIELDS)[number];
export const biometricLockableFieldSchema = z.enum(BIOMETRIC_LOCKABLE_FIELDS);

export const ACTIVITY_LOCKABLE_FIELDS = [
  'steps',
  'distanceM',
  'activeCalories',
  'totalCaloriesBurned',
  'zone2Mins',
  'hiitMins',
  'moderateActiveMins',
  'vigorousActiveMins',
  'wearableWorkoutsJson',
] as const;

export type ActivityLockableField = (typeof ACTIVITY_LOCKABLE_FIELDS)[number];
export const activityLockableFieldSchema = z.enum(ACTIVITY_LOCKABLE_FIELDS);

export const anyLockableFieldSchema = z.enum([
  ...BIOMETRIC_LOCKABLE_FIELDS,
  ...ACTIVITY_LOCKABLE_FIELDS,
]);

// ---------------------------------------------------------------------------
// Versioned JSON Column Schemas ({ schemaVersion: 1, ... })
// ---------------------------------------------------------------------------

const muscleGroupSchema = z.nativeEnum(MuscleGroup);

export const priorityMusclesJsonSchema = z.object({
  schemaVersion: z.literal(CONTROL_LOOP_SCHEMA_VERSION),
  muscles: z.array(muscleGroupSchema).max(16),
});

export const exitCriterionTypeSchema = z.enum([
  'TARGET_WEIGHT_KG',
  'TARGET_BF_PCT',
  'TARGET_WAIST_CM',
  'MIN_WEEKS',
  'MAX_WEEKS',
  'CUSTOM',
]);

export const exitCriterionSchema = z.object({
  criterion: exitCriterionTypeSchema,
  required: z.boolean().default(true),
  target: z.union([z.number().finite(), z.string().trim().min(1).max(120)]),
  direction: z.enum(['AT_OR_BELOW', 'AT_OR_ABOVE', 'EQUALS']).optional(),
  label: z.string().trim().max(160).optional(),
});
export type ExitCriterion = z.infer<typeof exitCriterionSchema>;

export const exitCriteriaJsonSchema = z.object({
  schemaVersion: z.literal(CONTROL_LOOP_SCHEMA_VERSION),
  criteria: z.array(exitCriterionSchema).max(20),
});

export const muscleVolumeTargetEntrySchema = z
  .object({
    targetSets: z.number().finite().min(0).max(60),
    minMev: z.number().int().min(1).max(50).optional(),
    maxMrv: z.number().int().min(2).max(60).optional(),
  })
  .refine(
    (entry) =>
      entry.minMev === undefined || entry.maxMrv === undefined || entry.maxMrv > entry.minMev,
    { message: 'maxMrv must be greater than minMev.' },
  );
export type MuscleVolumeTargetEntry = z.infer<typeof muscleVolumeTargetEntrySchema>;

export const muscleVolumeTargetsJsonSchema = z.object({
  schemaVersion: z.literal(CONTROL_LOOP_SCHEMA_VERSION),
  targets: z.record(muscleGroupSchema, muscleVolumeTargetEntrySchema),
});

export const muscleFreqTargetsJsonSchema = z.object({
  schemaVersion: z.literal(CONTROL_LOOP_SCHEMA_VERSION),
  targets: z.record(muscleGroupSchema, z.number().int().min(0).max(7)),
});

export const wearableWorkoutSchema = z
  .object({
    externalId: z.string().trim().min(1).max(120),
    type: z.string().trim().min(1).max(80),
    startAt: z.string().datetime({ offset: true }).optional(),
    endAt: z.string().datetime({ offset: true }).optional(),
    durationMins: z.number().finite().min(1).max(1440),
  })
  .refine(
    (w) =>
      !w.startAt || !w.endAt || new Date(w.endAt).getTime() >= new Date(w.startAt).getTime(),
    { message: 'wearable workout endAt must be on or after startAt.' },
  );
export type WearableWorkoutInput = z.infer<typeof wearableWorkoutSchema>;

export const wearableWorkoutsJsonSchema = z.object({
  schemaVersion: z.literal(CONTROL_LOOP_SCHEMA_VERSION),
  workouts: z.array(wearableWorkoutSchema).max(50),
});

export const periodRollupFlagsJsonSchema = z.object({
  schemaVersion: z.literal(CONTROL_LOOP_SCHEMA_VERSION),
  flags: z.array(z.string().trim().min(1).max(100)).max(100),
});

export const wearableScopesJsonSchema = z.object({
  schemaVersion: z.literal(CONTROL_LOOP_SCHEMA_VERSION),
  scopes: z.array(z.string().trim().min(1).max(200)).max(50),
});

export const complianceWeightsSchema = z
  .object({
    nutritionKcal: z.number().min(0).max(1),
    nutritionProtein: z.number().min(0).max(1),
    trainingSessions: z.number().min(0).max(1),
    dailySteps: z.number().min(0).max(1),
  })
  .refine(
    (w) => w.nutritionKcal + w.nutritionProtein + w.trainingSessions + w.dailySteps > 0,
    { message: 'At least one compliance weight must be greater than 0.' },
  );

export const metaPolicyRulesSchema = z.object({
  schemaVersion: z.literal(CONTROL_LOOP_SCHEMA_VERSION),
  minEvaluationWindowDays: z.number().int().min(3).max(90),
  minAdherenceForRecalibrationPct: z.number().min(0).max(100),
  minTrainingAdherencePct: z.number().min(0).max(100),
  minWeighInCompletenessPct: z.number().min(0).max(100),
  minNutritionCompletenessPct: z.number().min(0).max(100),
  phaseTransitionWashoutDays: z.number().int().min(0).max(42),
  washoutKcalThreshold: z.number().int().min(50).max(2000),
  mnarIncompleteDayWarnPct: z.number().min(0).max(100),
  minDaysBetweenKcalAdjustments: z.number().int().min(1).max(90),
  maxSingleKcalStep: z.number().int().min(25).max(1500),
  minProteinGPerKg: z.number().min(0.5).max(4.0),
  minSleepHours: z.number().min(3).max(12),
  hrvFloorPctOfBaseline: z.number().min(40).max(120),
  rhrMaxDeltaAboveBaseline: z.number().min(0.5).max(30),
  maxAvgDailySleepDebtHours: z.number().min(0).max(6),
  maxEffectiveRir: z.number().int().min(0).max(5),
  phaseStallMaxDeltaKgPerWeek: z.number().min(0).max(1.0),
  offTrackToleranceMultiplier: z.number().min(1.0).max(10.0),
  complianceWeights: complianceWeightsSchema,
  requireDryRunBeforeCommit: z.boolean(),
});
export type MetaPolicyRules = z.infer<typeof metaPolicyRulesSchema>;

// Exact starter policy from PRD section 6.1.
export const STARTER_META_POLICY_RULES: MetaPolicyRules = {
  schemaVersion: 1,
  minEvaluationWindowDays: 10,
  minAdherenceForRecalibrationPct: 80,
  minTrainingAdherencePct: 75,
  minWeighInCompletenessPct: 50,
  minNutritionCompletenessPct: 70,
  phaseTransitionWashoutDays: 10,
  washoutKcalThreshold: 300,
  mnarIncompleteDayWarnPct: 20,
  minDaysBetweenKcalAdjustments: 14,
  maxSingleKcalStep: 250,
  minProteinGPerKg: 1.6,
  minSleepHours: 7.0,
  hrvFloorPctOfBaseline: 85.0,
  rhrMaxDeltaAboveBaseline: 4.0,
  maxAvgDailySleepDebtHours: 1.0,
  maxEffectiveRir: 4,
  phaseStallMaxDeltaKgPerWeek: 0.05,
  offTrackToleranceMultiplier: 2.0,
  complianceWeights: {
    nutritionKcal: 0.35,
    nutritionProtein: 0.25,
    trainingSessions: 0.25,
    dailySteps: 0.15,
  },
  requireDryRunBeforeCommit: true,
};

export const ledgerStateEnvelopeSchema = z.object({
  schemaVersion: z.literal(CONTROL_LOOP_SCHEMA_VERSION),
  state: z.unknown(),
});

export const ledgerDiffEnvelopeSchema = z.object({
  schemaVersion: z.literal(CONTROL_LOOP_SCHEMA_VERSION),
  diff: z.unknown(),
});

// ---------------------------------------------------------------------------
// Layer A: Goal, Phase & PhaseTarget Input Schemas
// ---------------------------------------------------------------------------

export const correlationIdSchema = z.string().trim().min(1).max(64);
export const rationaleSchema = z.string().trim().min(1).max(2000);
export const shortNoteSchema = z.string().trim().max(500);
export const longNoteSchema = z.string().trim().max(2000);

export const goalInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    goalType: z.nativeEnum(GoalType),
    description: longNoteSchema.nullable().optional(),
    startDate: localDateStringSchema,
    targetEndDate: localDateStringSchema.nullable().optional(),
    startWeightKg: z.number().min(BODYWEIGHT_MIN_KG).max(BODYWEIGHT_MAX_KG).nullable().optional(),
    targetWeightKg: z.number().min(BODYWEIGHT_MIN_KG).max(BODYWEIGHT_MAX_KG).nullable().optional(),
    startBfPct: z.number().min(2).max(65).nullable().optional(),
    targetBfPct: z.number().min(2).max(65).nullable().optional(),
    priorityMuscles: z.array(muscleGroupSchema).max(16).optional(),
    status: z.nativeEnum(GoalStatus).optional(),
    mirrorBodyweightGoal: z.boolean().optional(),
  })
  .refine((g) => !g.targetEndDate || g.targetEndDate >= g.startDate, {
    message: 'targetEndDate must be on or after startDate.',
  });

export const phaseTargetFieldsSchema = z.object({
  dailyKcalTarget: z.number().int().min(500).max(10000),
  proteinTargetG: z.number().int().min(20).max(500),
  carbsTargetG: z.number().int().min(0).max(1500),
  fatTargetG: z.number().int().min(10).max(400),
  fiberTargetG: z.number().int().min(0).max(150).nullable().optional(),
  kcalTolerancePct: z.number().min(0.5).max(30).default(5.0),
  proteinFloorPct: z.number().min(50).max(100).default(92.0),
  weeklyKcalBudget: z.number().int().min(3500).max(70000).nullable().optional(),
  weeklySessionsTarget: z.number().int().min(0).max(21),
  muscleVolumeTargets: z.record(muscleGroupSchema, muscleVolumeTargetEntrySchema),
  muscleFreqTargets: z.record(muscleGroupSchema, z.number().int().min(0).max(7)).nullable().optional(),
  dailyStepsTarget: z.number().int().min(0).max(100000),
  weeklyCardioMinsTarget: z.number().int().min(0).max(3000).default(0),
  minSleepHours: z.number().min(3).max(12).nullable().optional(),
  targetSleepHours: z.number().min(3).max(14).nullable().optional(),
  hrvFloorPctOfBaseline: z.number().min(40).max(120).nullable().optional(),
  rhrMaxDeltaAboveBaseline: z.number().min(0.5).max(30).nullable().optional(),
  targetWeeklyWeightDeltaKg: z.number().min(-3).max(3),
  weightDeltaToleranceKg: z.number().min(0.01).max(2).default(0.15),
  targetWeeklyBfDeltaPct: z.number().min(-2).max(2).nullable().optional(),
  changeReason: shortNoteSchema.nullable().optional(),
});
export type PhaseTargetInput = z.infer<typeof phaseTargetFieldsSchema>;

export const phaseTargetPatchSchema = phaseTargetFieldsSchema.partial().refine(
  (patch) => Object.keys(patch).some((k) => patch[k as keyof typeof patch] !== undefined),
  { message: 'Provide at least one target field to update.' },
);
export type PhaseTargetPatchInput = z.infer<typeof phaseTargetPatchSchema>;

export const phaseWithInitialTargetInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    phaseType: z.nativeEnum(PhaseType),
    sequenceOrder: z.number().int().min(1).max(100),
    startDate: localDateStringSchema,
    plannedEndDate: localDateStringSchema,
    linkedProgramId: z.string().trim().min(1).max(64).nullable().optional(),
    exitCriteria: z.array(exitCriterionSchema).max(20).default([]),
    notes: longNoteSchema.nullable().optional(),
    initialTarget: phaseTargetFieldsSchema,
  })
  .refine((p) => p.plannedEndDate >= p.startDate, {
    message: 'plannedEndDate must be on or after startDate.',
  });
export type PhaseWithInitialTargetInput = z.infer<typeof phaseWithInitialTargetInputSchema>;

// ---------------------------------------------------------------------------
// Layer B: Physiological Fact Table Schemas (PRD section 8.1)
// ---------------------------------------------------------------------------

export const nutritionEntryInputSchema = z.object({
  date: localDateStringSchema,
  calories: z.number().int().min(0).max(15000),
  proteinG: z.number().min(0).max(600),
  carbsG: z.number().min(0).max(2000),
  fatG: z.number().min(0).max(600),
  fiberG: z.number().min(0).max(200).nullable().optional(),
  waterMl: z.number().int().min(0).max(20000).nullable().optional(),
  mealCount: z.number().int().min(0).max(30).nullable().optional(),
  isCompleteDay: z.boolean().optional(),
  notes: shortNoteSchema.nullable().optional(),
});
export type NutritionEntryInput = z.infer<typeof nutritionEntryInputSchema>;

export const biometricsPayloadSchema = z.object({
  sleepDurationMins: z.number().int().min(0).max(1440).nullable().optional(),
  timeInBedMins: z.number().int().min(0).max(1440).nullable().optional(),
  sleepEfficiencyPct: z.number().min(0).max(100).nullable().optional(),
  deepSleepMins: z.number().int().min(0).max(1440).nullable().optional(),
  remSleepMins: z.number().int().min(0).max(1440).nullable().optional(),
  lightSleepMins: z.number().int().min(0).max(1440).nullable().optional(),
  awakeMins: z.number().int().min(0).max(1440).nullable().optional(),
  sleepStartAt: z.string().datetime({ offset: true }).nullable().optional(),
  sleepEndAt: z.string().datetime({ offset: true }).nullable().optional(),
  hrvRmssdMs: z.number().min(1).max(300).nullable().optional(),
  restingHrBpm: z.number().min(25).max(220).nullable().optional(),
  respiratoryRate: z.number().min(4).max(60).nullable().optional(),
  spo2Pct: z.number().min(50).max(100).nullable().optional(),
  skinTempDeltaC: z.number().min(-5).max(5).nullable().optional(),
  readinessScore: z.number().min(0).max(100).nullable().optional(),
});
export type BiometricsPayloadInput = z.infer<typeof biometricsPayloadSchema>;

export const subjectivePayloadSchema = z.object({
  energyScore: z.number().int().min(1).max(5).nullable().optional(),
  sorenessScore: z.number().int().min(1).max(5).nullable().optional(),
  stressScore: z.number().int().min(1).max(5).nullable().optional(),
  sleepQuality: z.number().int().min(1).max(5).nullable().optional(),
  jointPainNotes: shortNoteSchema.nullable().optional(),
  notes: shortNoteSchema.nullable().optional(),
});
export type SubjectivePayloadInput = z.infer<typeof subjectivePayloadSchema>;

export const activityPayloadSchema = z.object({
  steps: z.number().int().min(0).max(150000).nullable().optional(),
  distanceM: z.number().int().min(0).max(MAX_DISTANCE_M).nullable().optional(),
  activeCalories: z.number().int().min(0).max(20000).nullable().optional(),
  totalCaloriesBurned: z.number().int().min(0).max(20000).nullable().optional(),
  zone2Mins: z.number().int().min(0).max(1440).nullable().optional(),
  hiitMins: z.number().int().min(0).max(1440).nullable().optional(),
  moderateActiveMins: z.number().int().min(0).max(1440).nullable().optional(),
  vigorousActiveMins: z.number().int().min(0).max(1440).nullable().optional(),
  wearableWorkoutsJson: wearableWorkoutsJsonSchema.nullable().optional(),
});
export type ActivityPayloadInput = z.infer<typeof activityPayloadSchema>;

export const recoveryAndActivityEntrySchema = z
  .object({
    date: localDateStringSchema,
    biometrics: biometricsPayloadSchema.optional(),
    subjective: subjectivePayloadSchema.optional(),
    activity: activityPayloadSchema.optional(),
  })
  .refine(
    (e) => e.biometrics !== undefined || e.subjective !== undefined || e.activity !== undefined,
    { message: 'Provide at least one of biometrics, subjective, or activity.' },
  );
export type RecoveryAndActivityEntryInput = z.infer<typeof recoveryAndActivityEntrySchema>;

export const weighInEntryInputSchema = z.object({
  date: localDateStringSchema,
  weightKg: z.number().min(BODYWEIGHT_MIN_KG).max(BODYWEIGHT_MAX_KG),
  measuredAt: z.string().datetime({ offset: true }).optional(),
  fasted: z.boolean().default(true),
  scaleBodyFatPct: z.number().min(2).max(65).nullable().optional(),
  notes: shortNoteSchema.nullable().optional(),
});
export type WeighInEntryInput = z.infer<typeof weighInEntryInputSchema>;

export const bodyCompEntryInputSchema = z.object({
  date: localDateStringSchema,
  waistNavelCm: z.number().min(35).max(220),
  neckCm: z.number().min(20).max(80),
  hipCm: z.number().min(50).max(220).nullable().optional(),
  waistNarrowestCm: z.number().min(35).max(220).nullable().optional(),
  notes: shortNoteSchema.nullable().optional(),
});
export type BodyCompEntryInput = z.infer<typeof bodyCompEntryInputSchema>;

export const muscleSizesEntryInputSchema = z
  .object({
    date: localDateStringSchema,
    measurementState: z.nativeEnum(MeasurementState),
    shouldersCm: z.number().min(10).max(220).nullable().optional(),
    chestCm: z.number().min(10).max(220).nullable().optional(),
    leftArmCm: z.number().min(10).max(220).nullable().optional(),
    rightArmCm: z.number().min(10).max(220).nullable().optional(),
    leftForearmCm: z.number().min(10).max(220).nullable().optional(),
    rightForearmCm: z.number().min(10).max(220).nullable().optional(),
    glutesCm: z.number().min(50).max(220).nullable().optional(),
    leftThighCm: z.number().min(10).max(220).nullable().optional(),
    rightThighCm: z.number().min(10).max(220).nullable().optional(),
    leftCalfCm: z.number().min(10).max(220).nullable().optional(),
    rightCalfCm: z.number().min(10).max(220).nullable().optional(),
    notes: shortNoteSchema.nullable().optional(),
  })
  .refine(
    (entry) =>
      entry.shouldersCm != null ||
      entry.chestCm != null ||
      entry.leftArmCm != null ||
      entry.rightArmCm != null ||
      entry.leftForearmCm != null ||
      entry.rightForearmCm != null ||
      entry.glutesCm != null ||
      entry.leftThighCm != null ||
      entry.rightThighCm != null ||
      entry.leftCalfCm != null ||
      entry.rightCalfCm != null,
    { message: 'Provide at least one muscle circumference measurement.' },
  );
export type MuscleSizesEntryInput = z.infer<typeof muscleSizesEntryInputSchema>;

export const dayContextTagInputSchema = z.object({
  action: z.enum(['upsert', 'remove']),
  date: localDateStringSchema,
  tag: z.nativeEnum(DayContextType),
  excludeFromTdee: z.boolean().default(true),
  excludeFromBaseline: z.boolean().default(true),
  notes: shortNoteSchema.nullable().optional(),
});
export type DayContextTagInput = z.infer<typeof dayContextTagInputSchema>;

export const auditPillarSchema = z.enum([
  'ALL',
  'NUTRITION',
  'TRAINING',
  'RECOVERY',
  'OUTCOMES',
  'HYPERTROPHY',
]);
export type AuditPillar = z.infer<typeof auditPillarSchema>;

export const auditCadenceSchema = z.enum([RollupCadence.WEEKLY, RollupCadence.BIWEEKLY]);

export const metaGovernanceReadResourceSchema = z.enum(['policy', 'adjustments', 'both']);
export const metaGovernanceCategorySchema = z.nativeEnum(AdjustmentCategory);

export const metaGovernanceUpsertPolicySchema = z.object({
  action: z.literal('upsert_policy'),
  name: z.string().trim().min(1).max(120),
  rules: metaPolicyRulesSchema,
  systemGuidance: longNoteSchema.nullable().optional(),
  rationale: rationaleSchema,
  correlationId: correlationIdSchema.optional(),
});

export const metaGovernanceRevertAdjustmentSchema = z.object({
  action: z.literal('revert_adjustment'),
  adjustmentId: z.string().trim().min(1).max(64),
  rationale: rationaleSchema,
  correlationId: correlationIdSchema.optional(),
});

export const metaGovernanceMutationSchema = z.discriminatedUnion('action', [
  metaGovernanceUpsertPolicySchema,
  metaGovernanceRevertAdjustmentSchema,
]);
export type MetaGovernanceMutationInput = z.infer<typeof metaGovernanceMutationSchema>;
