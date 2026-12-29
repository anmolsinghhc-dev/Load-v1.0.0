import { describe, expect, it } from 'vitest';
import { db } from '@/lib/db';
import { localDateToUtcDate } from '@/lib/control-loop/dates';

async function createUserAndGoal(email: string) {
  const user = await db.user.create({
    data: { email, passwordHash: 'hash', timezone: 'UTC' },
  });
  const goal = await db.goal.create({
    data: {
      userId: user.id,
      name: 'Lean Cut',
      goalType: 'CUT',
      startDate: localDateToUtcDate('2026-01-01'),
      status: 'ACTIVE',
    },
  });
  return { user, goal };
}

function baseTarget(userId: string, phaseId: string, version: number, from: string, to: string | null) {
  return {
    userId,
    phaseId,
    version,
    effectiveFrom: localDateToUtcDate(from),
    effectiveTo: to ? localDateToUtcDate(to) : null,
    dailyKcalTarget: 2200,
    proteinTargetG: 170,
    carbsTargetG: 220,
    fatTargetG: 70,
    weeklySessionsTarget: 4,
    muscleVolumeTargetsJson: { schemaVersion: 1, targets: {} },
    dailyStepsTarget: 10000,
    targetWeeklyWeightDeltaKg: -0.5,
  };
}

describe('control-loop Postgres schema constraints', () => {
  it('rejects duplicate ACTIVE goals for the same user', async () => {
    const { user } = await createUserAndGoal('cl-goal-dup@test.dev');
    await expect(
      db.goal.create({
        data: {
          userId: user.id,
          name: 'Second Active Goal',
          goalType: 'LEAN_BULK',
          startDate: localDateToUtcDate('2026-06-01'),
          status: 'ACTIVE',
        },
      }),
    ).rejects.toThrow();
  });

  it('rejects duplicate ACTIVE phases and overlapping ACTIVE/COMPLETED phase dates', async () => {
    const { user, goal } = await createUserAndGoal('cl-phase-constraints@test.dev');

    await db.phase.create({
      data: {
        userId: user.id,
        goalId: goal.id,
        name: 'Phase 1',
        phaseType: 'CUT',
        sequenceOrder: 1,
        startDate: localDateToUtcDate('2026-01-01'),
        plannedEndDate: localDateToUtcDate('2026-02-28'),
        exitCriteriaJson: { schemaVersion: 1, criteria: [] },
        status: 'COMPLETED',
        actualEndDate: localDateToUtcDate('2026-02-28'),
      },
    });

    // Overlapping with COMPLETED phase 1
    await expect(
      db.phase.create({
        data: {
          userId: user.id,
          goalId: goal.id,
          name: 'Overlapping Phase 2',
          phaseType: 'MAINTENANCE',
          sequenceOrder: 2,
          startDate: localDateToUtcDate('2026-02-20'),
          plannedEndDate: localDateToUtcDate('2026-03-31'),
          exitCriteriaJson: { schemaVersion: 1, criteria: [] },
          status: 'ACTIVE',
        },
      }),
    ).rejects.toThrow();

    // Non-overlapping ACTIVE phase 2 succeeds
    await db.phase.create({
      data: {
        userId: user.id,
        goalId: goal.id,
        name: 'Phase 2',
        phaseType: 'MAINTENANCE',
        sequenceOrder: 2,
        startDate: localDateToUtcDate('2026-03-01'),
        plannedEndDate: localDateToUtcDate('2026-03-31'),
        exitCriteriaJson: { schemaVersion: 1, criteria: [] },
        status: 'ACTIVE',
      },
    });

    // Second ACTIVE phase fails
    await expect(
      db.phase.create({
        data: {
          userId: user.id,
          goalId: goal.id,
          name: 'Second Active Phase',
          phaseType: 'LEAN_BULK',
          sequenceOrder: 3,
          startDate: localDateToUtcDate('2026-04-01'),
          plannedEndDate: localDateToUtcDate('2026-06-30'),
          exitCriteriaJson: { schemaVersion: 1, criteria: [] },
          status: 'ACTIVE',
        },
      }),
    ).rejects.toThrow();
  });

  it('rejects actualEndDate < startDate and plannedEndDate < startDate', async () => {
    const { user, goal } = await createUserAndGoal('cl-phase-dates@test.dev');

    await expect(
      db.phase.create({
        data: {
          userId: user.id,
          goalId: goal.id,
          name: 'Bad Actual End',
          phaseType: 'CUT',
          sequenceOrder: 1,
          startDate: localDateToUtcDate('2026-03-10'),
          plannedEndDate: localDateToUtcDate('2026-04-10'),
          actualEndDate: localDateToUtcDate('2026-03-05'),
          exitCriteriaJson: { schemaVersion: 1, criteria: [] },
          status: 'COMPLETED',
        },
      }),
    ).rejects.toThrow();

    await expect(
      db.phase.create({
        data: {
          userId: user.id,
          goalId: goal.id,
          name: 'Bad Planned End',
          phaseType: 'CUT',
          sequenceOrder: 2,
          startDate: localDateToUtcDate('2026-03-10'),
          plannedEndDate: localDateToUtcDate('2026-03-09'),
          exitCriteriaJson: { schemaVersion: 1, criteria: [] },
          status: 'PLANNED',
        },
      }),
    ).rejects.toThrow();
  });

  it('rejects PhaseTarget effectiveTo <= effectiveFrom and overlapping non-superseded intervals', async () => {
    const { user, goal } = await createUserAndGoal('cl-target-intervals@test.dev');
    const phase = await db.phase.create({
      data: {
        userId: user.id,
        goalId: goal.id,
        name: 'Cut',
        phaseType: 'CUT',
        sequenceOrder: 1,
        startDate: localDateToUtcDate('2026-01-01'),
        plannedEndDate: localDateToUtcDate('2026-03-31'),
        exitCriteriaJson: { schemaVersion: 1, criteria: [] },
        status: 'ACTIVE',
      },
    });

    // effectiveTo == effectiveFrom
    await expect(
      db.phaseTarget.create({
        data: baseTarget(user.id, phase.id, 1, '2026-01-01', '2026-01-01'),
      }),
    ).rejects.toThrow();

    // Valid target v1 [2026-01-01, 2026-02-01)
    await db.phaseTarget.create({
      data: baseTarget(user.id, phase.id, 1, '2026-01-01', '2026-02-01'),
    });

    // Overlapping v2 [2026-01-15, NULL)
    await expect(
      db.phaseTarget.create({
        data: baseTarget(user.id, phase.id, 2, '2026-01-15', null),
      }),
    ).rejects.toThrow();

    // Adjacent v2 [2026-02-01, NULL) succeeds
    await db.phaseTarget.create({
      data: baseTarget(user.id, phase.id, 2, '2026-02-01', null),
    });

    // Superseded same-day revision succeeds
    await db.phaseTarget.create({
      data: {
        ...baseTarget(user.id, phase.id, 3, '2026-02-01', null),
        supersededAt: new Date(),
      },
    });
  });

  it('rejects ExerciseMuscleCredit outside (0, 1.0]', async () => {
    const { user } = await createUserAndGoal('cl-credit-check@test.dev');
    const exercise = await db.exercise.create({
      data: {
        userId: user.id,
        name: 'Test Press',
        muscleGroup: 'CHEST',
        category: 'COMPOUND',
      },
    });

    await expect(
      db.exerciseMuscleCredit.create({
        data: { exerciseId: exercise.id, muscleGroup: 'CHEST', creditFactor: 0 },
      }),
    ).rejects.toThrow();

    await expect(
      db.exerciseMuscleCredit.create({
        data: { exerciseId: exercise.id, muscleGroup: 'CHEST', creditFactor: 1.5 },
      }),
    ).rejects.toThrow();
  });
});
