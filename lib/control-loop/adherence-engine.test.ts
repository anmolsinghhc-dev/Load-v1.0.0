import { describe, expect, it } from 'vitest';
import { STARTER_META_POLICY_RULES } from '@/lib/schemas/control-loop';
import {
  type BitemporalTargetSlice,
  classifyNutritionDay,
  computeAdherenceAudit,
  resolveTargetForDate,
} from './adherence-engine';

const v1: BitemporalTargetSlice = {
  version: 1,
  effectiveFrom: '2026-12-01',
  effectiveTo: '2026-12-04',
  supersededAt: null,
  dailyKcalTarget: 2000,
  proteinTargetG: 160,
  kcalTolerancePct: 5, // 1900..2100
  proteinFloorPct: 92, // >= 147.2g
  weeklySessionsTarget: 4,
  dailyStepsTarget: 10000,
  weeklyCardioMinsTarget: 60,
  targetWeeklyWeightDeltaKg: -0.5,
  weightDeltaToleranceKg: 0.15,
};

const v1Superseded: BitemporalTargetSlice = {
  ...v1,
  version: 1,
  effectiveTo: null,
  dailyKcalTarget: 9999,
  supersededAt: new Date('2026-12-01T12:00:00Z'),
};

const v2: BitemporalTargetSlice = {
  ...v1,
  version: 2,
  effectiveFrom: '2026-12-04',
  effectiveTo: null,
  dailyKcalTarget: 2200,
};

describe('adherence-engine', () => {
  it('resolves bitemporal half-open [effectiveFrom, effectiveTo) targets and ignores superseded rows', () => {
    const targets = [v1Superseded, v1, v2];
    expect(resolveTargetForDate(targets, '2026-12-03')?.dailyKcalTarget).toBe(2000);
    expect(resolveTargetForDate(targets, '2026-12-04')?.dailyKcalTarget).toBe(2200);
    expect(resolveTargetForDate(targets, '2026-11-30')).toBeNull();
  });

  it('classifies HIT, UNDER, OVER, PARTIAL, and UNLOGGED days', () => {
    expect(classifyNutritionDay(undefined, v1).status).toBe('UNLOGGED');
    expect(
      classifyNutritionDay(
        { date: '2026-12-01', calories: 2000, proteinG: 160, isCompleteDay: false },
        v1,
      ).status,
    ).toBe('PARTIAL');
    expect(
      classifyNutritionDay(
        { date: '2026-12-01', calories: 2050, proteinG: 155, isCompleteDay: true },
        v1,
      ).status,
    ).toBe('HIT');
    expect(
      classifyNutritionDay(
        { date: '2026-12-01', calories: 2000, proteinG: 120, isCompleteDay: true },
        v1,
      ).status,
    ).toBe('PARTIAL');
    expect(
      classifyNutritionDay(
        { date: '2026-12-01', calories: 1700, proteinG: 160, isCompleteDay: true },
        v1,
      ).status,
    ).toBe('UNDER');
    expect(
      classifyNutritionDay(
        { date: '2026-12-01', calories: 2400, proteinG: 160, isCompleteDay: true },
        v1,
      ).status,
    ).toBe('OVER');
  });

  it('computes signed nutritionMeanBiasKcal and re-normalizes complianceScorePct when steps unlogged', () => {
    const res = computeAdherenceAudit({
      windowStart: '2026-12-01',
      windowEnd: '2026-12-07',
      windowDays: 7,
      targets: [v1, v2],
      activeTarget: v2,
      nutritionLogs: [
        { date: '2026-12-01', calories: 1700, proteinG: 160, isCompleteDay: true }, // -300 vs 2000
        { date: '2026-12-02', calories: 1800, proteinG: 160, isCompleteDay: true }, // -200 vs 2000
        { date: '2026-12-04', calories: 1900, proteinG: 160, isCompleteDay: true }, // -300 vs 2200
      ],
      sessionsCompleted: 4,
      stepsByDate: new Map(),
      weeklyCardioMins: 60,
      policy: STARTER_META_POLICY_RULES,
    });

    expect(res.nutritionMeanBiasKcal).toBe(-267); // (-300 - 200 - 300) / 3
    expect(res.kcalAdherencePct).toBe(0);
    expect(res.proteinAdherencePct).toBe(100);
    expect(res.trainingAdherencePct).toBe(100);
    expect(res.stepsAdherencePct).toBeNull();
    // Re-normalized over (kcal 0.35, protein 0.25, training 0.25) = 0.85
    expect(res.complianceScorePct).toBeCloseTo(((0 * 0.35 + 100 * 0.25 + 100 * 0.25) / 0.85), 1);
    expect(res.isComplianceSufficient).toBe(false);
    expect(res.flags).toContain('NUTRITION_UNDER_EATING_BIAS');
  });
});
