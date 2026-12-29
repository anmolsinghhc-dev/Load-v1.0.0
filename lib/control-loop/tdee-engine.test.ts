import { describe, expect, it } from 'vitest';
import { addLocalDays } from './dates';
import { STARTER_META_POLICY_RULES } from '@/lib/schemas/control-loop';
import { computeAdaptiveTdee, isWashoutActive } from './tdee-engine';

function makeDailyData(start: string, days: number, kcal: number, weightStart: number, dailySlopeKg: number) {
  const nutritionLogs = [];
  const weightEntries = [];
  for (let i = 0; i < days; i++) {
    const date = addLocalDays(start, i);
    nutritionLogs.push({ date, calories: kcal, isCompleteDay: true });
    weightEntries.push({
      id: `w-${i}`,
      weightKg: weightStart + i * dailySlopeKg,
      measuredAt: new Date(`${date}T07:00:00Z`),
    });
  }
  return { nutritionLogs, weightEntries };
}

describe('tdee-engine', () => {
  it('computes HIGH confidence adaptive TDEE with zero washout', () => {
    const start = '2026-11-01';
    const windowEnd = addLocalDays(start, 27);
    // Intake 2200 kcal, losing ~0.5 kg/week (-550 kcal/day) => TDEE ~2750 kcal
    const { nutritionLogs, weightEntries } = makeDailyData(start, 28, 2200, 82, -550 / 7700);
    const res = computeAdaptiveTdee({
      windowEnd,
      timezone: 'UTC',
      nutritionLogs,
      weightEntries,
      excludedDates: new Set(),
      washoutEvents: [{ date: '2026-10-01', kind: 'PHASE_START' }],
      policy: STARTER_META_POLICY_RULES,
    });

    expect(res.washoutActive).toBe(false);
    expect(res.tdeeConfidence).toBe('HIGH');
    expect(res.impliedAdaptiveTdee14d).toBeGreaterThan(2550);
    expect(res.impliedAdaptiveTdee14d).toBeLessThan(2900);
    expect(res.mnarBiasRisk14d).toBe(false);
  });

  it('suppresses 14d calibration TDEE during phaseTransitionWashoutDays or large kcal shift', () => {
    const start = '2026-11-01';
    const windowEnd = addLocalDays(start, 27);
    const { nutritionLogs, weightEntries } = makeDailyData(start, 28, 2200, 82, -0.05);
    const recentChange = addLocalDays(windowEnd, -5);

    expect(
      isWashoutActive(
        windowEnd,
        [{ date: recentChange, kind: 'KCAL_CHANGE', kcalDelta: -400 }],
        STARTER_META_POLICY_RULES,
      ),
    ).toBe(true);
    expect(
      isWashoutActive(
        windowEnd,
        [{ date: recentChange, kind: 'KCAL_CHANGE', kcalDelta: -200 }],
        STARTER_META_POLICY_RULES,
      ),
    ).toBe(false);

    const res = computeAdaptiveTdee({
      windowEnd,
      timezone: 'UTC',
      nutritionLogs,
      weightEntries,
      excludedDates: new Set(),
      washoutEvents: [{ date: recentChange, kind: 'PHASE_START' }],
      policy: STARTER_META_POLICY_RULES,
    });
    expect(res.washoutActive).toBe(true);
    expect(res.tdeeConfidence).toBe('LOW');
    expect(res.impliedAdaptiveTdee14d).toBeNull();
    expect(res.flags).toContain('TDEE_WASHOUT_ACTIVE');
  });

  it('emits INCOMPLETE_INTAKE_BIAS_RISK when >20% of non-excluded days are incomplete/unlogged', () => {
    const start = '2026-11-01';
    const windowEnd = addLocalDays(start, 27);
    const { nutritionLogs, weightEntries } = makeDailyData(start, 28, 2200, 82, -0.05);
    // Mark 4 of the last 14 days incomplete (~28.6%)
    for (let i = 24; i < 28; i++) {
      nutritionLogs[i]!.isCompleteDay = false;
    }
    const res = computeAdaptiveTdee({
      windowEnd,
      timezone: 'UTC',
      nutritionLogs,
      weightEntries,
      excludedDates: new Set(),
      washoutEvents: [],
      policy: STARTER_META_POLICY_RULES,
    });
    expect(res.mnarBiasRisk14d).toBe(true);
    expect(res.flags).toContain('INCOMPLETE_INTAKE_BIAS_RISK');
  });
});
