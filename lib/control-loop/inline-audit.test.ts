import { describe, expect, it } from 'vitest';
import { addLocalDays } from './dates';
import { STARTER_META_POLICY_RULES } from '@/lib/schemas/control-loop';
import {
  computeInlineAuditSnapshot,
  evaluateInlineStatusWaterfall,
  evaluatePhaseExitCriteria,
  sliceAuditByPillar,
} from './inline-audit';

describe('inline-audit waterfall & exit criteria', () => {
  it('evaluates phaseExitReady orthogonally from InlineStatus', () => {
    const exit = evaluatePhaseExitCriteria({
      criteria: [
        { criterion: 'TARGET_WEIGHT_KG', required: true, target: 76, direction: 'AT_OR_BELOW' },
        { criterion: 'MIN_WEEKS', required: true, target: 4 },
        { criterion: 'TARGET_WAIST_CM', required: false, target: 78, direction: 'AT_OR_BELOW' },
      ],
      phaseDayNumber: 35, // 5 weeks
      currentWeightKg: 75.5,
      latestBfPct: 14,
      latestWaistCm: 80, // optional, not met
    });
    expect(exit.phaseExitReady).toBe(true);
    expect(exit.exitCriteria).toHaveLength(3);
  });

  it('follows the exact parameterized InlineStatus waterfall precedence', () => {
    const base = {
      nonExcludedDays: 14,
      windowDays: 14,
      weighInCompletenessPct: 90,
      nutritionCompletenessPct: 90,
      recoveryStatus: 'OPTIMAL' as const,
      isComplianceSufficient: true,
      washoutActive: false,
      observedWeeklyDeltaKg: -0.5,
      targetWeeklyDeltaKg: -0.5,
      weightDeltaToleranceKg: 0.15,
      policy: STARTER_META_POLICY_RULES,
    };

    expect(evaluateInlineStatusWaterfall({ ...base, nonExcludedDays: 8 })).toBe(
      'INSUFFICIENT_DATA',
    );
    expect(evaluateInlineStatusWaterfall({ ...base, recoveryStatus: 'UNDER_RECOVERED' })).toBe(
      'UNDER_RECOVERED',
    );
    expect(evaluateInlineStatusWaterfall({ ...base, isComplianceSufficient: false })).toBe(
      'COMPLIANCE_GAP',
    );
    expect(
      evaluateInlineStatusWaterfall({ ...base, observedWeeklyDeltaKg: -0.02 }),
    ).toBe('PHASE_STALLED');
    expect(
      evaluateInlineStatusWaterfall({ ...base, observedWeeklyDeltaKg: -0.1 }),
    ).toBe('OFF_TRACK'); // |err| = 0.4 > 0.15 * 2 = 0.30
    expect(
      evaluateInlineStatusWaterfall({ ...base, observedWeeklyDeltaKg: -0.25 }),
    ).toBe('DRIFTING'); // |err| = 0.25 > 0.15
    expect(
      evaluateInlineStatusWaterfall({
        ...base,
        observedWeeklyDeltaKg: -0.02,
        washoutActive: true,
      }),
    ).toBe('ON_TRACK');
    expect(evaluateInlineStatusWaterfall(base)).toBe('ON_TRACK');
  });

  it('assembles a complete InlineAuditSnapshot with orthogonal phaseExitReady even during COMPLIANCE_GAP', () => {
    const start = '2026-11-01';
    const windowEnd = '2026-12-05';
    const windowStart = addLocalDays(windowEnd, -13);

    const nutritionLogs = [];
    const weightEntries = [];
    for (let i = 0; i < 14; i++) {
      const date = addLocalDays(windowStart, i);
      // Deliberately under-target to force COMPLIANCE_GAP
      nutritionLogs.push({ date, calories: 1600, proteinG: 170, isCompleteDay: true });
      weightEntries.push({
        id: `w-${i}`,
        weightKg: 75.0,
        measuredAt: new Date(`${date}T07:00:00Z`),
      });
    }

    const activeTarget = {
      version: 1,
      effectiveFrom: start,
      effectiveTo: null,
      supersededAt: null,
      dailyKcalTarget: 2200,
      proteinTargetG: 160,
      kcalTolerancePct: 5,
      proteinFloorPct: 92,
      weeklySessionsTarget: 4,
      dailyStepsTarget: 10000,
      weeklyCardioMinsTarget: 0,
      targetWeeklyWeightDeltaKg: -0.5,
      weightDeltaToleranceKg: 0.15,
      muscleVolumeTargets: {},
    };

    const snapshot = computeInlineAuditSnapshot({
      generatedAt: new Date('2026-12-05T12:00:00Z'),
      timezone: 'UTC',
      userSex: 'MALE',
      userHeightCm: 178,
      userBodyweightKg: 75,
      windowStart,
      windowEnd,
      goal: { id: 'g-1', name: 'Cut', goalType: 'CUT' },
      phase: {
        id: 'p-1',
        name: 'Cut Phase',
        phaseType: 'CUT',
        startDate: start,
        plannedEndDate: '2026-12-20',
        exitCriteria: [
          { criterion: 'TARGET_WEIGHT_KG', required: true, target: 76, direction: 'AT_OR_BELOW' },
        ],
      },
      targets: [activeTarget],
      activeTarget,
      policy: STARTER_META_POLICY_RULES,
      nutritionLogs,
      weightEntries,
      biometrics: [],
      subjective: [],
      activityLogs: [],
      contextTags: [],
      sets: [],
      cardioSets: [],
      sessionFinishedDates: [],
      finishedSessionCount: 8,
      creditsByExerciseId: new Map(),
      fallbackVolumeTargets: {},
      measurements: [],
      recentAdjustments: [],
    });

    expect(snapshot.schemaVersion).toBe(1);
    expect(snapshot.diagnosis.overallStatus).toBe('COMPLIANCE_GAP');
    expect(snapshot.diagnosis.phaseExitReady).toBe(true);
    expect(snapshot.execution.nutrition.nutritionMeanBiasKcal).toBe(-600);

    const outcomesOnly = sliceAuditByPillar(snapshot, 'OUTCOMES');
    expect(outcomesOnly.outcomes).toBeDefined();
    expect(outcomesOnly.execution).toBeUndefined();
  });
});
