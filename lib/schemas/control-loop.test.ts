import { describe, expect, it } from 'vitest';
import {
  activityPayloadSchema,
  assertNotBeyondTomorrow,
  biometricsPayloadSchema,
  bodyCompEntryInputSchema,
  createLocalDateSchema,
  goalInputSchema,
  metaPolicyRulesSchema,
  muscleSizesEntryInputSchema,
  muscleVolumeTargetEntrySchema,
  nutritionEntryInputSchema,
  phaseTargetPatchSchema,
  STARTER_META_POLICY_RULES,
  subjectivePayloadSchema,
  wearableWorkoutsJsonSchema,
  weighInEntryInputSchema,
} from './control-loop';

describe('control-loop Zod schemas', () => {
  it('accepts the starter MetaRulePolicy with schemaVersion: 1', () => {
    expect(metaPolicyRulesSchema.parse(STARTER_META_POLICY_RULES)).toEqual(
      STARTER_META_POLICY_RULES,
    );
    expect(
      metaPolicyRulesSchema.safeParse({ ...STARTER_META_POLICY_RULES, schemaVersion: 2 }).success,
    ).toBe(false);
    expect(
      metaPolicyRulesSchema.safeParse({
        ...STARTER_META_POLICY_RULES,
        complianceWeights: {
          nutritionKcal: 0,
          nutritionProtein: 0,
          trainingSessions: 0,
          dailySteps: 0,
        },
      }).success,
    ).toBe(false);
  });

  it('enforces the future-date guard at userLocalToday + 1 day', () => {
    // 2026-12-29T19:00:00Z = 2026-12-30 00:30 IST, 2026-12-29 19:00 UTC
    const now = new Date('2026-12-29T19:00:00Z');
    const utcSchema = createLocalDateSchema('UTC', now);
    const istSchema = createLocalDateSchema('Asia/Kolkata', now);

    expect(utcSchema.safeParse('2026-12-30').success).toBe(true);
    expect(utcSchema.safeParse('2026-12-31').success).toBe(false);
    expect(istSchema.safeParse('2026-12-31').success).toBe(true);
    expect(istSchema.safeParse('2027-01-01').success).toBe(false);

    expect(() => assertNotBeyondTomorrow('2026-12-31', 'UTC', now)).toThrow(/future/);
  });

  it('enforces physiological bounds on nutrition, biometrics, activity, and measurements', () => {
    expect(
      nutritionEntryInputSchema.safeParse({
        date: '2026-12-29',
        calories: 2500,
        proteinG: 180,
        carbsG: 250,
        fatG: 80,
      }).success,
    ).toBe(true);
    expect(
      nutritionEntryInputSchema.safeParse({
        date: '2026-12-29',
        calories: 20000,
        proteinG: 180,
        carbsG: 250,
        fatG: 80,
      }).success,
    ).toBe(false);
    expect(
      nutritionEntryInputSchema.safeParse({
        date: '2026-12-29',
        calories: 2000,
        proteinG: 700,
        carbsG: 200,
        fatG: 50,
      }).success,
    ).toBe(false);

    expect(biometricsPayloadSchema.safeParse({ hrvRmssdMs: 0 }).success).toBe(false);
    expect(biometricsPayloadSchema.safeParse({ restingHrBpm: 20 }).success).toBe(false);
    expect(biometricsPayloadSchema.safeParse({ sleepDurationMins: 1441 }).success).toBe(false);
    expect(biometricsPayloadSchema.safeParse({ spo2Pct: 49 }).success).toBe(false);
    expect(biometricsPayloadSchema.safeParse({ skinTempDeltaC: 6 }).success).toBe(false);
    expect(biometricsPayloadSchema.safeParse({ hrvRmssdMs: 65, restingHrBpm: 52 }).success).toBe(
      true,
    );

    expect(activityPayloadSchema.safeParse({ steps: 150001 }).success).toBe(false);
    expect(activityPayloadSchema.safeParse({ distanceM: 1_000_001 }).success).toBe(false);
    expect(activityPayloadSchema.safeParse({ steps: 12000, activeCalories: 550 }).success).toBe(
      true,
    );

    expect(subjectivePayloadSchema.safeParse({ energyScore: 6 }).success).toBe(false);
    expect(subjectivePayloadSchema.safeParse({ sleepQuality: 0 }).success).toBe(false);
    expect(subjectivePayloadSchema.safeParse({ energyScore: 4, sleepQuality: 4 }).success).toBe(
      true,
    );

    expect(weighInEntryInputSchema.safeParse({ date: '2026-12-29', weightKg: 19 }).success).toBe(
      false,
    );
    expect(weighInEntryInputSchema.safeParse({ date: '2026-12-29', weightKg: 301 }).success).toBe(
      false,
    );
    expect(
      weighInEntryInputSchema.safeParse({
        date: '2026-12-29',
        weightKg: 78.4,
        scaleBodyFatPct: 14.2,
      }).success,
    ).toBe(true);

    expect(
      bodyCompEntryInputSchema.safeParse({ date: '2026-12-29', waistNavelCm: 34, neckCm: 38 })
        .success,
    ).toBe(false);
    expect(
      bodyCompEntryInputSchema.safeParse({ date: '2026-12-29', waistNavelCm: 82, neckCm: 38 })
        .success,
    ).toBe(true);

    expect(
      muscleSizesEntryInputSchema.safeParse({
        date: '2026-12-29',
        measurementState: 'COLD_RELAXED',
      }).success,
    ).toBe(false);
    expect(
      muscleSizesEntryInputSchema.safeParse({
        date: '2026-12-29',
        measurementState: 'COLD_RELAXED',
        leftArmCm: 38,
      }).success,
    ).toBe(true);
  });

  it('rejects invalid wearable workout intervals, volume bands, empty patches, and inverted goal dates', () => {
    expect(
      wearableWorkoutsJsonSchema.safeParse({
        schemaVersion: 1,
        workouts: [
          {
            externalId: 'w-1',
            type: 'run',
            startAt: '2026-12-29T08:00:00Z',
            endAt: '2026-12-29T07:30:00Z',
            durationMins: 30,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      muscleVolumeTargetEntrySchema.safeParse({ targetSets: 12, minMev: 14, maxMrv: 12 }).success,
    ).toBe(false);
    expect(phaseTargetPatchSchema.safeParse({}).success).toBe(false);
    expect(
      goalInputSchema.safeParse({
        name: 'Summer Cut',
        goalType: 'CUT',
        startDate: '2026-06-01',
        targetEndDate: '2026-05-01',
      }).success,
    ).toBe(false);
  });
});
