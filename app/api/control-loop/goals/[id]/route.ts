import { NextResponse } from 'next/server';
import { z } from 'zod';
import { GoalStatus, MuscleGroup, Prisma } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { ApiError, handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { localDateToUtcDate, utcDateToLocalDateString } from '@/lib/control-loop/dates';
import { BODYWEIGHT_MAX_KG, BODYWEIGHT_MIN_KG } from '@/lib/schemas/bodyweight';
import {
  CONTROL_LOOP_SCHEMA_VERSION,
  localDateStringSchema,
  longNoteSchema,
} from '@/lib/schemas/control-loop';

const patchGoalSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: longNoteSchema.nullable().optional(),
    targetEndDate: localDateStringSchema.nullable().optional(),
    targetWeightKg: z.number().min(BODYWEIGHT_MIN_KG).max(BODYWEIGHT_MAX_KG).nullable().optional(),
    targetBfPct: z.number().min(2).max(65).nullable().optional(),
    priorityMuscles: z.array(z.nativeEnum(MuscleGroup)).max(16).optional(),
    status: z.nativeEnum(GoalStatus).optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'Provide at least one field to update.' });

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await requireApiUserId();
    const { id } = await context.params;
    const goal = await db.goal.findFirst({
      where: { id, userId },
      include: {
        phases: {
          orderBy: { sequenceOrder: 'asc' },
          include: {
            linkedProgram: { select: { id: true, name: true, phase: true, isActive: true } },
            targets: { where: { supersededAt: null }, orderBy: { version: 'asc' } },
          },
        },
      },
    });
    if (!goal) throw new ApiError(404, 'Goal not found.');
    return NextResponse.json({
      id: goal.id,
      name: goal.name,
      goalType: goal.goalType,
      description: goal.description,
      startDate: utcDateToLocalDateString(goal.startDate),
      targetEndDate: goal.targetEndDate ? utcDateToLocalDateString(goal.targetEndDate) : null,
      startWeightKg: goal.startWeightKg,
      targetWeightKg: goal.targetWeightKg,
      startBfPct: goal.startBfPct,
      targetBfPct: goal.targetBfPct,
      priorityMusclesJson: goal.priorityMusclesJson,
      status: goal.status,
      phases: goal.phases.map((p) => ({
        id: p.id,
        name: p.name,
        phaseType: p.phaseType,
        sequenceOrder: p.sequenceOrder,
        status: p.status,
        startDate: utcDateToLocalDateString(p.startDate),
        plannedEndDate: utcDateToLocalDateString(p.plannedEndDate),
        actualEndDate: p.actualEndDate ? utcDateToLocalDateString(p.actualEndDate) : null,
        linkedProgram: p.linkedProgram,
        exitCriteriaJson: p.exitCriteriaJson,
        notes: p.notes,
        targets: p.targets.map((t) => ({
          ...t,
          effectiveFrom: utcDateToLocalDateString(t.effectiveFrom),
          effectiveTo: t.effectiveTo ? utcDateToLocalDateString(t.effectiveTo) : null,
          supersededAt: t.supersededAt ? t.supersededAt.toISOString() : null,
        })),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await requireApiUserId();
    const { id } = await context.params;
    const data = await parseJsonBody(req, patchGoalSchema);

    const existing = await db.goal.findFirst({ where: { id, userId } });
    if (!existing) throw new ApiError(404, 'Goal not found.');

    const startStr = utcDateToLocalDateString(existing.startDate);
    if (data.targetEndDate && data.targetEndDate < startStr) {
      throw new ApiError(400, 'targetEndDate must be on or after startDate.');
    }

    const updated = await db.$transaction(async (tx) => {
      if (data.status === GoalStatus.ARCHIVED || data.status === GoalStatus.COMPLETED) {
        await tx.phase.updateMany({
          where: { goalId: existing.id, userId, status: 'ACTIVE' },
          data: { status: data.status === GoalStatus.COMPLETED ? 'COMPLETED' : 'ABORTED' },
        });
      }
      return tx.goal.update({
        where: { id: existing.id },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.description !== undefined ? { description: data.description } : {}),
          ...(data.targetEndDate !== undefined
            ? {
                targetEndDate: data.targetEndDate ? localDateToUtcDate(data.targetEndDate) : null,
              }
            : {}),
          ...(data.targetWeightKg !== undefined ? { targetWeightKg: data.targetWeightKg } : {}),
          ...(data.targetBfPct !== undefined ? { targetBfPct: data.targetBfPct } : {}),
          ...(data.priorityMuscles !== undefined
            ? {
                priorityMusclesJson: {
                  schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
                  muscles: data.priorityMuscles,
                } as unknown as Prisma.InputJsonValue,
              }
            : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
        },
      });
    });

    return NextResponse.json({
      id: updated.id,
      name: updated.name,
      goalType: updated.goalType,
      description: updated.description,
      startDate: utcDateToLocalDateString(updated.startDate),
      targetEndDate: updated.targetEndDate ? utcDateToLocalDateString(updated.targetEndDate) : null,
      startWeightKg: updated.startWeightKg,
      targetWeightKg: updated.targetWeightKg,
      startBfPct: updated.startBfPct,
      targetBfPct: updated.targetBfPct,
      priorityMusclesJson: updated.priorityMusclesJson,
      status: updated.status,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await requireApiUserId();
    const { id } = await context.params;
    const deleted = await db.goal.deleteMany({ where: { id, userId } });
    if (deleted.count === 0) throw new ApiError(404, 'Goal not found.');
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
