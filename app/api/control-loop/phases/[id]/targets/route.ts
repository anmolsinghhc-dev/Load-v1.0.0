import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DataSource } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { ApiError, handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { proposeOrCommitTargetAdjustmentTx } from '@/lib/mcp/control-loop-tools';
import { utcDateToLocalDateString } from '@/lib/control-loop/dates';
import {
  correlationIdSchema,
  localDateStringSchema,
  phaseTargetPatchSchema,
  rationaleSchema,
} from '@/lib/schemas/control-loop';

const postTargetSchema = z.object({
  effectiveFrom: localDateStringSchema,
  patch: phaseTargetPatchSchema,
  rationale: rationaleSchema,
  triggerAuditSnapshotId: z.string().trim().min(1).max(64).optional(),
  mirrorToVolumeTargets: z.boolean().optional(),
  correlationId: correlationIdSchema.optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await requireApiUserId();
    const { id } = await context.params;
    const phase = await db.phase.findFirst({
      where: { id, userId },
      select: {
        id: true,
        targets: { orderBy: { version: 'desc' } },
      },
    });
    if (!phase) throw new ApiError(404, 'Phase not found.');
    return NextResponse.json({
      phaseId: phase.id,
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

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await requireApiUserId();
    const { id } = await context.params;
    const body = await parseJsonBody(req, postTargetSchema);
    const result = await db.$transaction((tx) =>
      proposeOrCommitTargetAdjustmentTx(
        tx,
        userId,
        null,
        {
          phaseId: id,
          effectiveFrom: body.effectiveFrom,
          patch: body.patch,
          rationale: body.rationale,
          triggerAuditSnapshotId: body.triggerAuditSnapshotId,
          mirrorToVolumeTargets: body.mirrorToVolumeTargets,
          correlationId: body.correlationId,
        },
        DataSource.MANUAL_UI,
      ),
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
