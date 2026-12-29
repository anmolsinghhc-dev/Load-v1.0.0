import { NextResponse } from 'next/server';
import { z } from 'zod';
import { PhaseStatus, Prisma } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { ApiError, handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { localDateToUtcDate, utcDateToLocalDateString } from '@/lib/control-loop/dates';
import {
  CONTROL_LOOP_SCHEMA_VERSION,
  exitCriterionSchema,
  localDateStringSchema,
  longNoteSchema,
} from '@/lib/schemas/control-loop';

const patchPhaseSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    plannedEndDate: localDateStringSchema.optional(),
    linkedProgramId: z.string().trim().min(1).max(64).nullable().optional(),
    exitCriteria: z.array(exitCriterionSchema).max(20).optional(),
    notes: longNoteSchema.nullable().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'Provide at least one field to update.' });

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await requireApiUserId();
    const { id } = await context.params;
    const phase = await db.phase.findFirst({
      where: { id, userId },
      include: {
        linkedProgram: { select: { id: true, name: true, phase: true, isActive: true } },
        targets: { orderBy: { version: 'asc' } },
      },
    });
    if (!phase) throw new ApiError(404, 'Phase not found.');
    return NextResponse.json({
      id: phase.id,
      goalId: phase.goalId,
      name: phase.name,
      phaseType: phase.phaseType,
      sequenceOrder: phase.sequenceOrder,
      startDate: utcDateToLocalDateString(phase.startDate),
      plannedEndDate: utcDateToLocalDateString(phase.plannedEndDate),
      actualEndDate: phase.actualEndDate ? utcDateToLocalDateString(phase.actualEndDate) : null,
      status: phase.status,
      linkedProgram: phase.linkedProgram,
      exitCriteriaJson: phase.exitCriteriaJson,
      notes: phase.notes,
      targets: phase.targets.map((t) => ({
        ...t,
        effectiveFrom: utcDateToLocalDateString(t.effectiveFrom),
        effectiveTo: t.effectiveTo ? utcDateToLocalDateString(t.effectiveTo) : null,
        supersededAt: t.supersededAt ? t.supersededAt.toISOString() : null,
        createdAt: t.createdAt.toISOString(),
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
    const data = await parseJsonBody(req, patchPhaseSchema);

    const existing = await db.phase.findFirst({ where: { id, userId } });
    if (!existing) throw new ApiError(404, 'Phase not found.');

    const startStr = utcDateToLocalDateString(existing.startDate);
    if (data.plannedEndDate && data.plannedEndDate < startStr) {
      throw new ApiError(400, 'plannedEndDate must be on or after startDate.');
    }

    if (data.linkedProgramId) {
      const prog = await db.program.findFirst({
        where: { id: data.linkedProgramId, userId },
        select: { id: true },
      });
      if (!prog) throw new ApiError(404, 'Program not found.');
    }

    const updated = await db.phase.update({
      where: { id: existing.id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.plannedEndDate !== undefined
          ? { plannedEndDate: localDateToUtcDate(data.plannedEndDate) }
          : {}),
        ...(data.linkedProgramId !== undefined
          ? { linkedProgramId: data.linkedProgramId }
          : {}),
        ...(data.exitCriteria !== undefined
          ? {
              exitCriteriaJson: {
                schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
                criteria: data.exitCriteria,
              } as unknown as Prisma.InputJsonValue,
            }
          : {}),
        ...(data.notes !== undefined ? { notes: data.notes } : {}),
      },
    });

    return NextResponse.json({
      id: updated.id,
      goalId: updated.goalId,
      name: updated.name,
      phaseType: updated.phaseType,
      sequenceOrder: updated.sequenceOrder,
      startDate: utcDateToLocalDateString(updated.startDate),
      plannedEndDate: utcDateToLocalDateString(updated.plannedEndDate),
      actualEndDate: updated.actualEndDate ? utcDateToLocalDateString(updated.actualEndDate) : null,
      status: updated.status,
      linkedProgramId: updated.linkedProgramId,
      exitCriteriaJson: updated.exitCriteriaJson,
      notes: updated.notes,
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
    const phase = await db.phase.findFirst({ where: { id, userId }, select: { id: true, status: true } });
    if (!phase) throw new ApiError(404, 'Phase not found.');
    if (phase.status === PhaseStatus.COMPLETED) {
      throw new ApiError(409, 'Completed phases cannot be deleted.');
    }
    await db.phase.delete({ where: { id: phase.id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
