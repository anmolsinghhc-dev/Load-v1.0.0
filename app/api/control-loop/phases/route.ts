import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DataSource, PhaseStatus, PhaseType, Prisma } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { ApiError, handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { endOfLocalDayUtc, localDateToUtcDate, utcDateToLocalDateString } from '@/lib/control-loop/dates';
import {
  CONTROL_LOOP_SCHEMA_VERSION,
  phaseWithInitialTargetInputSchema,
} from '@/lib/schemas/control-loop';

const createPhaseSchema = phaseWithInitialTargetInputSchema.and(
  z.object({
    goalId: z.string().trim().min(1).max(64),
    activateImmediately: z.boolean().optional(),
  }),
);

export async function GET(req: Request) {
  try {
    const userId = await requireApiUserId();
    const url = new URL(req.url);
    const goalId = url.searchParams.get('goalId');

    if (goalId) {
      const goal = await db.goal.findFirst({ where: { id: goalId, userId }, select: { id: true } });
      if (!goal) throw new ApiError(404, 'Goal not found.');
    }

    const phases = await db.phase.findMany({
      where: { userId, ...(goalId ? { goalId } : {}) },
      orderBy: [{ goalId: 'asc' }, { sequenceOrder: 'asc' }],
      include: {
        linkedProgram: { select: { id: true, name: true, phase: true, isActive: true } },
        targets: { where: { supersededAt: null }, orderBy: { version: 'desc' }, take: 1 },
      },
    });
    return NextResponse.json({
      phases: phases.map((p) => ({
        id: p.id,
        goalId: p.goalId,
        name: p.name,
        phaseType: p.phaseType,
        sequenceOrder: p.sequenceOrder,
        startDate: utcDateToLocalDateString(p.startDate),
        plannedEndDate: utcDateToLocalDateString(p.plannedEndDate),
        actualEndDate: p.actualEndDate ? utcDateToLocalDateString(p.actualEndDate) : null,
        status: p.status,
        linkedProgram: p.linkedProgram,
        exitCriteriaJson: p.exitCriteriaJson,
        notes: p.notes,
        activeTarget: p.targets[0]
          ? {
              ...p.targets[0],
              effectiveFrom: utcDateToLocalDateString(p.targets[0].effectiveFrom),
              effectiveTo: p.targets[0].effectiveTo
                ? utcDateToLocalDateString(p.targets[0].effectiveTo)
                : null,
              supersededAt: p.targets[0].supersededAt
                ? p.targets[0].supersededAt.toISOString()
                : null,
            }
          : null,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const userId = await requireApiUserId();
    const input = await parseJsonBody(req, createPhaseSchema);

    const created = await db.$transaction(async (tx) => {
      const [user, goal] = await Promise.all([
        tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
        tx.goal.findFirst({
          where: { id: input.goalId, userId },
          include: { phases: true },
        }),
      ]);
      if (!goal) throw new ApiError(404, 'Goal not found.');

      if (input.linkedProgramId) {
        const prog = await tx.program.findFirst({
          where: { id: input.linkedProgramId, userId },
          select: { id: true },
        });
        if (!prog) throw new ApiError(404, 'Program not found.');
      }

      if (goal.phases.some((p) => p.sequenceOrder === input.sequenceOrder)) {
        throw new ApiError(409, `Duplicate phase sequenceOrder: ${input.sequenceOrder}.`);
      }

      for (const p of goal.phases) {
        if (p.status === PhaseStatus.ABORTED) continue;
        const pStart = utcDateToLocalDateString(p.startDate);
        const pEnd = utcDateToLocalDateString(p.actualEndDate ?? p.plannedEndDate);
        if (input.startDate <= pEnd && input.plannedEndDate >= pStart) {
          throw new ApiError(409, `Phase dates overlap with "${p.name}".`);
        }
      }

      let status: PhaseStatus = PhaseStatus.PLANNED;
      if (input.activateImmediately) {
        const activePhase = await tx.phase.findFirst({
          where: { userId, status: PhaseStatus.ACTIVE },
          select: { id: true },
        });
        if (activePhase) {
          throw new ApiError(409, 'Another phase is already ACTIVE. Transition it first.');
        }
        status = PhaseStatus.ACTIVE;
      }

      const phase = await tx.phase.create({
        data: {
          userId,
          goalId: goal.id,
          name: input.name,
          phaseType: input.phaseType,
          sequenceOrder: input.sequenceOrder,
          startDate: localDateToUtcDate(input.startDate),
          plannedEndDate: localDateToUtcDate(input.plannedEndDate),
          linkedProgramId: input.linkedProgramId ?? null,
          exitCriteriaJson: {
            schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
            criteria: input.exitCriteria,
          } as unknown as Prisma.InputJsonValue,
          notes: input.notes ?? null,
          status,
        },
      });

      const t = input.initialTarget;
      const target = await tx.phaseTarget.create({
        data: {
          userId,
          phaseId: phase.id,
          version: 1,
          effectiveFrom: localDateToUtcDate(input.startDate),
          effectiveTo: null,
          dailyKcalTarget: t.dailyKcalTarget,
          proteinTargetG: t.proteinTargetG,
          carbsTargetG: t.carbsTargetG,
          fatTargetG: t.fatTargetG,
          fiberTargetG: t.fiberTargetG ?? null,
          kcalTolerancePct: t.kcalTolerancePct,
          proteinFloorPct: t.proteinFloorPct,
          weeklyKcalBudget: t.weeklyKcalBudget ?? null,
          weeklySessionsTarget: t.weeklySessionsTarget,
          muscleVolumeTargetsJson: {
            schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
            targets: t.muscleVolumeTargets,
          } as unknown as Prisma.InputJsonValue,
          muscleFreqTargetsJson:
            t.muscleFreqTargets === null || t.muscleFreqTargets === undefined
              ? Prisma.DbNull
              : ({
                  schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
                  targets: t.muscleFreqTargets,
                } as unknown as Prisma.InputJsonValue),
          dailyStepsTarget: t.dailyStepsTarget,
          weeklyCardioMinsTarget: t.weeklyCardioMinsTarget,
          minSleepHours: t.minSleepHours ?? null,
          targetSleepHours: t.targetSleepHours ?? null,
          hrvFloorPctOfBaseline: t.hrvFloorPctOfBaseline ?? null,
          rhrMaxDeltaAboveBaseline: t.rhrMaxDeltaAboveBaseline ?? null,
          targetWeeklyWeightDeltaKg: t.targetWeeklyWeightDeltaKg,
          weightDeltaToleranceKg: t.weightDeltaToleranceKg,
          targetWeeklyBfDeltaPct: t.targetWeeklyBfDeltaPct ?? null,
          changeReason: t.changeReason ?? null,
          createdBySource: DataSource.MANUAL_UI,
        },
      });

      if (status === PhaseStatus.ACTIVE && phase.phaseType === PhaseType.DELOAD) {
        await tx.user.update({
          where: { id: userId },
          data: { deloadUntil: endOfLocalDayUtc(input.plannedEndDate, user.timezone) },
        });
      }

      return { phase, target };
    });

    return NextResponse.json(
      {
        phase: {
          id: created.phase.id,
          goalId: created.phase.goalId,
          name: created.phase.name,
          phaseType: created.phase.phaseType,
          sequenceOrder: created.phase.sequenceOrder,
          startDate: utcDateToLocalDateString(created.phase.startDate),
          plannedEndDate: utcDateToLocalDateString(created.phase.plannedEndDate),
          status: created.phase.status,
          initialTargetId: created.target.id,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
