import { describe, expect, it } from 'vitest';
import {
  type AuditSetRow,
  computeFractionalMuscleVolume,
  computeOverloadSummary,
  deduplicateCardioWorkouts,
} from './hypertrophy-engine';

function makeSet(overrides: Partial<AuditSetRow> = {}): AuditSetRow {
  return {
    id: 's-1',
    sessionId: 'sess-1',
    sessionStartedAt: new Date('2026-12-01T10:00:00Z'),
    sessionFinishedAt: new Date('2026-12-01T11:00:00Z'),
    exerciseId: 'bench',
    exerciseName: 'Barbell bench press',
    primaryMuscleGroup: 'CHEST',
    usesBodyweight: false,
    weight: 100,
    reps: 8,
    rir: 2,
    isWarmup: false,
    durationSec: null,
    completedAt: new Date('2026-12-01T10:15:00Z'),
    ...overrides,
  };
}

describe('hypertrophy-engine', () => {
  it('computes fractional volume, keeps rir=null, excludes rir=5, warmups, cardio, and unfinished sessions', () => {
    const credits = new Map([
      [
        'bench',
        [
          { muscleGroup: 'CHEST' as const, creditFactor: 1.0 },
          { muscleGroup: 'TRICEPS' as const, creditFactor: 0.5 },
        ],
      ],
    ]);

    const sets: AuditSetRow[] = [
      makeSet({ id: 's1', rir: 2 }), // keep
      makeSet({ id: 's2', rir: null }), // keep!
      makeSet({ id: 's3', rir: 5 }), // exclude (junk volume)
      makeSet({ id: 's4', isWarmup: true }), // exclude
      makeSet({ id: 's5', durationSec: 600 }), // exclude (cardio)
      makeSet({ id: 's6', sessionFinishedAt: null }), // exclude (unfinished)
      makeSet({
        id: 's7',
        exerciseId: 'custom-fly',
        primaryMuscleGroup: 'CHEST',
        rir: 1,
      }), // fallback 1.0 primary
    ];

    const rows = computeFractionalMuscleVolume({
      sets,
      windowStart: '2026-12-01',
      windowEnd: '2026-12-07',
      windowDays: 7,
      timezone: 'UTC',
      maxEffectiveRir: 4,
      creditsByExerciseId: credits,
      phaseVolumeTargets: {
        CHEST: { targetSets: 4, minMev: 2, maxMrv: 6 },
      },
    });

    const chest = rows.find((r) => r.muscleGroup === 'CHEST');
    const triceps = rows.find((r) => r.muscleGroup === 'TRICEPS');
    expect(chest).toMatchObject({
      effectiveWeeklySets: 3, // 2 bench + 1 custom-fly
      frequencyPerWeek: 1,
      status: 'IN_RANGE',
    });
    expect(triceps).toMatchObject({
      effectiveWeeklySets: 1, // 2 * 0.5 = 1.0
      frequencyPerWeek: 1,
      status: 'UNDER_VOLUME',
    });
  });

  it('classifies phase-aware mutually exclusive progression with reps > 12 tonnage cap', () => {
    const makeSeries = (loads: Array<[number, number]>, exerciseId: string) =>
      loads.map(([weight, reps], i) =>
        makeSet({
          id: `${exerciseId}-${i}`,
          sessionId: `${exerciseId}-sess-${i}`,
          sessionStartedAt: new Date(Date.UTC(2026, 11, 1 + i * 3, 10)),
          sessionFinishedAt: new Date(Date.UTC(2026, 11, 1 + i * 3, 11)),
          exerciseId,
          exerciseName: exerciseId,
          weight,
          reps,
        }),
      );

    const sets = [
      ...makeSeries([[100, 5], [100, 5], [102.5, 5]], 'prog'),
      ...makeSeries([[100, 5], [100, 5], [100, 5]], 'flat'),
      ...makeSeries([[100, 5], [90, 5], [88, 5]], 'regr'),
      // High-rep (>12) uses tonnage/rep-PR mode
      ...makeSeries([[20, 15], [20, 15], [20, 18]], 'highrep'),
    ];

    const bulk = computeOverloadSummary({
      sets,
      userBodyweightKg: 80,
      phaseType: 'LEAN_BULK',
    });
    expect(bulk.entries.find((e) => e.exerciseId === 'prog')?.state).toBe('PROGRESSING');
    expect(bulk.entries.find((e) => e.exerciseId === 'flat')?.state).toBe('STALLED');
    expect(bulk.entries.find((e) => e.exerciseId === 'regr')?.state).toBe('REGRESSING');
    expect(bulk.entries.find((e) => e.exerciseId === 'highrep')).toMatchObject({
      state: 'PROGRESSING',
      metricKind: 'TONNAGE',
    });

    // During a CUT, holding flat classifies as MAINTAINING instead of STALLED
    const cut = computeOverloadSummary({
      sets,
      userBodyweightKg: 80,
      phaseType: 'CUT',
    });
    expect(cut.entries.find((e) => e.exerciseId === 'flat')?.state).toBe('MAINTAINING');
  });

  it('deduplicates overlapping cardio intervals on read and flags ambiguous date-only workouts', () => {
    const result = deduplicateCardioWorkouts({
      cardioSets: [
        {
          sessionId: 'gc-run',
          sessionStartedAt: new Date('2026-12-01T08:00:00Z'),
          sessionFinishedAt: new Date('2026-12-01T08:40:00Z'),
          durationSec: 2400, // 40 min
          completedAt: new Date('2026-12-01T08:40:00Z'),
          isWarmup: false,
        },
      ],
      wearableWorkouts: [
        {
          date: '2026-12-01',
          workout: {
            externalId: 'fit-dup',
            type: 'run',
            startAt: '2026-12-01T08:05:00Z',
            endAt: '2026-12-01T08:45:00Z',
            durationMins: 40,
          },
        },
        {
          date: '2026-12-01',
          workout: {
            externalId: 'fit-ambig',
            type: 'walk',
            durationMins: 38, // within +/-15% of 40m, no timestamps
          },
        },
        {
          date: '2026-12-02',
          workout: {
            externalId: 'fit-solo',
            type: 'bike',
            startAt: '2026-12-02T09:00:00Z',
            endAt: '2026-12-02T09:30:00Z',
            durationMins: 30,
          },
        },
      ],
      timezone: 'UTC',
      windowStart: '2026-12-01',
      windowEnd: '2026-12-07',
      windowDays: 7,
    });

    expect(result.weeklyCardioMins).toBe(70); // 40 gc + 30 solo
    expect(result.flags).toContain('CARDIO_DEDUP_AMBIGUOUS');
    expect(result.dedupedWearableWorkouts.find((w) => w.externalId === 'fit-dup')).toMatchObject({
      linkedSessionId: 'gc-run',
      counted: false,
    });
    expect(result.dedupedWearableWorkouts.find((w) => w.externalId === 'fit-solo')).toMatchObject({
      linkedSessionId: null,
      counted: true,
    });
  });
});
