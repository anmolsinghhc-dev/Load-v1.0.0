import { describe, expect, it } from 'vitest';
import { addLocalDays } from './dates';
import { STARTER_META_POLICY_RULES } from '@/lib/schemas/control-loop';
import { computeMedianAndIqr, computeRecoveryAudit } from './recovery-engine';

describe('recovery-engine', () => {
  it('computes robust median and IQR immune to single-night sensor artifacts', () => {
    const stats = computeMedianAndIqr([60, 62, 61, 59, 60, 250]); // 250 ms artifact
    expect(stats.median).toBeCloseTo(60.5, 2);
    expect(stats.iqr).toBeLessThan(5);
  });

  it('uses strictly non-overlapping 28d baseline and computes logged-only sleep debt', () => {
    const windowStart = '2026-12-01';
    const windowEnd = '2026-12-07';
    const biometrics = [];
    // 14 baseline nights strictly before 2026-12-01
    for (let i = 1; i <= 14; i++) {
      biometrics.push({
        date: addLocalDays(windowStart, -i),
        sleepDurationMins: 480,
        hrvRmssdMs: 70,
        restingHrBpm: 50,
      });
    }
    // Evaluation window: 2 logged suppressed nights, 5 missing nights (must NOT count as 0h!)
    biometrics.push(
      { date: '2026-12-01', sleepDurationMins: 330, hrvRmssdMs: 55, restingHrBpm: 56 }, // 5.5h => 1.5h debt
      { date: '2026-12-02', sleepDurationMins: 360, hrvRmssdMs: 54, restingHrBpm: 57 }, // 6.0h => 1.0h debt
    );

    const res = computeRecoveryAudit({
      windowStart,
      windowEnd,
      biometrics,
      subjective: [{ date: '2026-12-01', energyScore: 2, sorenessScore: 4, stressScore: 3 }],
      excludedBaselineDates: new Set(),
      policy: STARTER_META_POLICY_RULES,
    });

    expect(res.baseline28dHrvMedianMs).toBe(70);
    expect(res.baseline28dRhrMedianBpm).toBe(50);
    expect(res.avgDailySleepDebtHours).toBe(1.25); // (1.5 + 1.0) / 2 logged nights
    expect(res.sleepLoggingCompletenessPct).toBeCloseTo((2 / 7) * 100, 1);
    expect(res.recoveryStatus).toBe('UNDER_RECOVERED');
    expect(res.flags).toEqual(
      expect.arrayContaining([
        'SLEEP_DEBT_HIGH',
        'HRV_SUPPRESSED',
        'RHR_ELEVATED',
        'HIGH_SUBJECTIVE_FATIGUE',
      ]),
    );
  });

  it('flags LOW_RECOVERY_BASELINE_CONFIDENCE when baseline has fewer than 10 days', () => {
    const res = computeRecoveryAudit({
      windowStart: '2026-12-01',
      windowEnd: '2026-12-07',
      biometrics: [{ date: '2026-11-30', sleepDurationMins: 450, hrvRmssdMs: 60, restingHrBpm: 52 }],
      subjective: [],
      excludedBaselineDates: new Set(),
      policy: STARTER_META_POLICY_RULES,
    });
    expect(res.baseline28dHrvMedianMs).toBeNull();
    expect(res.flags).toContain('LOW_RECOVERY_BASELINE_CONFIDENCE');
    expect(res.recoveryStatus).toBe('INSUFFICIENT_DATA');
  });
});
