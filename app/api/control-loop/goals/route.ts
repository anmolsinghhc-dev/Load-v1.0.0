import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DataSource, GoalStatus, Prisma } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { ApiError, handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { createGoalWithPhasesTx } from '@/lib/mcp/control-loop-tools';
import { localDateToUtcDate, utcDateToLocalDateString } from '@/lib/control-loop/dates';
import {
  CONTROL_LOOP_SCHEMA_VERSION,
  correlationIdSchema,
  goalInputSchema,
  phaseWithInitialTargetInputSchema,
} from '@/lib/schemas/control-loop';

const createGoalSchema = z.object({
  goal: goalInputSchema,
  phases: z.array(phaseWithInitialTargetInputSchema).max(20).optional(),
  activateFirstPhase: z.boolean().optional(),
  archiveExistingActiveGoal: z.boolean().optional(),
  correlationId: correlationIdSchema.optional(),
});

export async function GET() {
  try {
    const userId = await requireApiUserId();
    const goals = await db.goal.findMany({
      where: { userId },
      orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
      include: {
        phases: {
          orderBy: { sequenceOrder: 'asc' },
          select: {
            id: true,
            name: true,
            phaseType: true,
            sequenceOrder: true,
            status: true,
            startDate: true,
            plannedEndDate: true,
            actualEndDate: true,
          },
        },
      },
    });
    return NextResponse.json({
      goals: goals.map((g) => ({
        id: g.id,
        name: g.name,
        goalType: g.goalType,
        description: g.description,
        startDate: utcDateToLocalDateString(g.startDate),
        targetEndDate: g.targetEndDate ? utcDateToLocalDateString(g.targetEndDate) : null,
        startWeightKg: g.startWeightKg,
        targetWeightKg: g.targetWeightKg,
        startBfPct: g.startBfPct,
        targetBfPct: g.targetBfPct,
        priorityMusclesJson: g.priorityMusclesJson,
        status: g.status,
        phases: g.phases.map((p) => ({
          ...p,
          startDate: utcDateToLocalDateString(p.startDate),
          plannedEndDate: utcDateToLocalDateString(p.plannedEndDate),
          actualEndDate: p.actualEndDate ? utcDateToLocalDateString(p.actualEndDate) : null,
        })),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const userId = await requireApiUserId();
    const body = await parseJsonBody(req, createGoalSchema);

    if (body.phases && body.phases.length > 0) {
      const result = await db.$transaction((tx) =>
        createGoalWithPhasesTx(
          tx,
          userId,
          null,
          {
            goal: body.goal,
            phases: body.phases!,
            activateFirstPhase: body.activateFirstPhase,
            archiveExistingActiveGoal: body.archiveExistingActiveGoal,
            correlationId: body.correlationId,
          },
          DataSource.MANUAL_UI,
        ),
      );
      return NextResponse.json(result, { status: 201 });
    }

    const desiredStatus = body.goal.status ?? GoalStatus.ACTIVE;
    const created = await db.$transaction(async (tx) => {
      if (desiredStatus === GoalStatus.ACTIVE) {
        const existing = await tx.goal.findFirst({
          where: { userId, status: GoalStatus.ACTIVE },
          select: { id: true, name: true },
        });
        if (existing) {
          if (!body.archiveExistingActiveGoal) {
            throw new ApiError(
              409,
              `An active goal ("${existing.name}") already exists. Set archiveExistingActiveGoal: true to replace it.`,
            );
          }
          await tx.phase.updateMany({
            where: { userId, status: 'ACTIVE' },
            data: { status: 'ABORTED' },
          });
          await tx.goal.update({
            where: { id: existing.id },
            data: { status: GoalStatus.ARCHIVED },
          });
        }
      }

      const goal = await tx.goal.create({
        data: {
          userId,
          name: body.goal.name,
          goalType: body.goal.goalType,
          description: body.goal.description ?? null,
          startDate: localDateToUtcDate(body.goal.startDate),
          targetEndDate: body.goal.targetEndDate
            ? localDateToUtcDate(body.goal.targetEndDate)
            : null,
          startWeightKg: body.goal.startWeightKg ?? null,
          targetWeightKg: body.goal.targetWeightKg ?? null,
          startBfPct: body.goal.startBfPct ?? null,
          targetBfPct: body.goal.targetBfPct ?? null,
          priorityMusclesJson: body.goal.priorityMuscles
            ? ({
                schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
                muscles: body.goal.priorityMuscles,
              } as unknown as Prisma.InputJsonValue)
            : Prisma.DbNull,
          status: desiredStatus,
        },
      });

      if (
        desiredStatus === GoalStatus.ACTIVE &&
        body.goal.mirrorBodyweightGoal !== false &&
        body.goal.targetWeightKg != null
      ) {
        await tx.user.update({
          where: { id: userId },
          data: { bodyweightGoalKg: body.goal.targetWeightKg },
        });
      }
      return goal;
    });

    return NextResponse.json(
      {
        goal: {
          id: created.id,
          name: created.name,
          goalType: created.goalType,
          description: created.description,
          startDate: utcDateToLocalDateString(created.startDate),
          targetEndDate: created.targetEndDate
            ? utcDateToLocalDateString(created.targetEndDate)
            : null,
          startWeightKg: created.startWeightKg,
          targetWeightKg: created.targetWeightKg,
          startBfPct: created.startBfPct,
          targetBfPct: created.targetBfPct,
          priorityMusclesJson: created.priorityMusclesJson,
          status: created.status,
        },
        phases: [],
      },
      { status: 201 },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
