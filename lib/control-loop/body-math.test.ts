import { describe, expect, it } from 'vitest';
import { addLocalDays } from './dates';
import {
  collapseDailyWeights,
  computeAsymmetryAlerts,
  computeHypertrophyToWaistRatio,
  computeNavyBodyFatPct,
  computeOlsSlope,
  computeRolling7dMean,
  computeTissueMass,
  computeWarmEwmaSeries,
  computeWeightTrend,
  resolveReferenceWeightForDate,
} from './body-math';

describe('body-math', () => {
  it('collapses multiple weigh-ins per localDate to the latest entry', () => {
    const collapsed = collapseDailyWeights(
      [
        { id: 'a', weightKg: 80.5, measuredAt: new Date('2026-12-01T02:00:00Z') },
        { id: 'b', weightKg: 80.1, measuredAt: new Date('2026-12-01T03:00:00Z') },
        // 2026-12-01T19:00:00Z is 2026-12-02 in Asia/Kolkata
        { id: 'c', weightKg: 79.8, measuredAt: new Date('2026-12-01T19:00:00Z') },
      ],
      'Asia/Kolkata',
    );
    expect(collapsed.map((p) => [p.date, p.weightKg])).toEqual([
      ['2026-12-01', 80.1],
      ['2026-12-02', 79.8],
    ]);
  });

  it('computes warmed-up continuous-time EWMA and carries forward unchanged across excluded days', () => {
    const weights = [
      { date: '2026-11-10', weightKg: 80.0, measuredAt: new Date('2026-11-10T07:00:00Z') },
      { date: '2026-12-01', weightKg: 80.0, measuredAt: new Date('2026-12-01T07:00:00Z') },
      // Excluded refeed spike should NOT bleed into EWMA
      { date: '2026-12-02', weightKg: 85.0, measuredAt: new Date('2026-12-02T07:00:00Z') },
      { date: '2026-12-03', weightKg: 80.0, measuredAt: new Date('2026-12-03T07:00:00Z') },
    ];
    const series = computeWarmEwmaSeries(
      weights,
      '2026-12-01',
      '2026-12-03',
      new Set(['2026-12-02']),
    );
    expect(series.find((p) => p.date === '2026-12-02')?.excluded).toBe(true);
    expect(series.find((p) => p.date === '2026-12-02')?.ewmaKg).toBeCloseTo(80.0, 5);
    expect(series.find((p) => p.date === '2026-12-03')?.ewmaKg).toBeCloseTo(80.0, 5);

    // Gap handling with tau = 7d: alpha(7) = 1 - exp(-1)
    const gapSeries = computeWarmEwmaSeries(
      [
        { date: '2026-12-01', weightKg: 80.0, measuredAt: new Date('2026-12-01T07:00:00Z') },
        { date: '2026-12-08', weightKg: 79.0, measuredAt: new Date('2026-12-08T07:00:00Z') },
      ],
      '2026-12-01',
      '2026-12-08',
    );
    const expectedAlpha = 1 - Math.exp(-1);
    expect(gapSeries[1]!.ewmaKg).toBeCloseTo(expectedAlpha * 79 + (1 - expectedAlpha) * 80, 5);
  });

  it('computes OLS weekly velocity and gates low weight confidence', () => {
    const warmupStart = '2026-11-03';
    const start = '2026-12-01';
    const dailySlope = -0.5 / 7;
    const allEntries = Array.from({ length: 42 }, (_, i) => {
      const date = addLocalDays(warmupStart, i);
      return {
        id: `w-${i}`,
        weightKg: 82 + i * dailySlope, // -0.5 kg/week linear cut with 28d warmup
        measuredAt: new Date(`${date}T07:00:00Z`),
      };
    });
    const trend = computeWeightTrend({
      entries: allEntries,
      timezone: 'UTC',
      windowStart: start,
      windowEnd: addLocalDays(start, 13),
    });
    expect(trend.flags).toEqual([]);
    expect(trend.observedWeeklyDeltaKg).toBeCloseTo(-0.5, 1);
    expect(computeOlsSlope([{ x: 0, y: 1 }, { x: 0, y: 2 }])).toBeNull();

    const sparse = computeWeightTrend({
      entries: allEntries.slice(28, 33),
      timezone: 'UTC',
      windowStart: start,
      windowEnd: addLocalDays(start, 13),
    });
    expect(sparse.observedWeeklyDeltaKg).toBeNull();
    expect(sparse.flags).toContain('LOW_WEIGHT_CONFIDENCE');
  });

  it('computes U.S. Navy BF% for MALE, FEMALE, and handles OTHER/null safely', () => {
    const male = computeNavyBodyFatPct({
      sex: 'MALE',
      heightCm: 178,
      waistNavelCm: 84,
      neckCm: 39,
    });
    expect(male.flag).toBeNull();
    expect(male.bfPct).toBeGreaterThan(12);
    expect(male.bfPct).toBeLessThan(20);

    const female = computeNavyBodyFatPct({
      sex: 'FEMALE',
      heightCm: 165,
      waistNavelCm: 72,
      neckCm: 33,
      hipCm: 98,
    });
    expect(female.flag).toBeNull();
    expect(female.bfPct).toBeGreaterThan(20);
    expect(female.bfPct).toBeLessThan(35);

    expect(
      computeNavyBodyFatPct({ sex: 'OTHER', heightCm: 175, waistNavelCm: 80, neckCm: 37 }),
    ).toEqual({ bfPct: null, flag: 'MISSING_OR_UNSUPPORTED_SEX_FOR_NAVY' });
    expect(
      computeNavyBodyFatPct({ sex: null, heightCm: 175, waistNavelCm: 80, neckCm: 37 }),
    ).toEqual({ bfPct: null, flag: 'MISSING_OR_UNSUPPORTED_SEX_FOR_NAVY' });
    expect(
      computeNavyBodyFatPct({ sex: 'MALE', heightCm: 178, waistNavelCm: 38, neckCm: 39 }),
    ).toEqual({ bfPct: null, flag: 'INVALID_NAVY_GEOMETRY' });
  });

  it('derives tissue mass from 7d rolling weight with +/- 3d fallback', () => {
    const weights = [
      { date: '2026-12-03', weightKg: 80.0, measuredAt: new Date('2026-12-03T07:00:00Z') },
    ];
    expect(computeRolling7dMean(weights, '2026-12-03')).toBe(80.0);
    expect(resolveReferenceWeightForDate(weights, '2026-12-01')).toBe(80.0); // 2d away fallback
    expect(resolveReferenceWeightForDate(weights, '2026-11-28')).toBeNull(); // 5d away
    expect(computeTissueMass(80, 15)).toEqual({ fatMassKg: 12, lbmKg: 68 });
  });

  it('computes hypertrophy-to-waist ratio only for matching MeasurementState and positive waist delta', () => {
    const baseline = {
      date: '2026-12-01',
      measurementState: 'COLD_RELAXED' as const,
      shouldersCm: 120,
      chestCm: 100,
      leftArmCm: 36,
      rightArmCm: 36,
      waistNavelCm: 80,
    };
    const latest = {
      date: '2026-12-29',
      measurementState: 'COLD_RELAXED' as const,
      shouldersCm: 121,
      chestCm: 101,
      leftArmCm: 37,
      rightArmCm: 37,
      waistNavelCm: 80.5,
    };
    expect(computeHypertrophyToWaistRatio(baseline, latest)).toEqual({
      ratio: 2,
      avgMuscleDeltaCm: 1,
      waistDeltaCm: 0.5,
    });
    expect(
      computeHypertrophyToWaistRatio(baseline, { ...latest, measurementState: 'PUMPED_FLEXED' }),
    ).toEqual({ ratio: null, avgMuscleDeltaCm: null, waistDeltaCm: null });
    expect(computeHypertrophyToWaistRatio(baseline, { ...latest, waistNavelCm: 79.5 }).ratio).toBeNull();
  });

  it('flags bilateral asymmetries >= 3.0%', () => {
    const alerts = computeAsymmetryAlerts({
      date: '2026-12-29',
      measurementState: 'COLD_FLEXED',
      leftArmCm: 35.0,
      rightArmCm: 36.2, // 3.4%
      leftThighCm: 58.0,
      rightThighCm: 58.5, // 0.9%
    });
    expect(alerts).toEqual([{ site: 'ARM', leftCm: 35, rightCm: 36.2, diffPct: 3.4 }]);
  });
});
