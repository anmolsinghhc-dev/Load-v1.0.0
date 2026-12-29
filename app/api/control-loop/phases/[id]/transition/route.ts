import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DataSource } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { transitionPhaseTx } from '@/lib/mcp/control-loop-tools';
import {
  correlationIdSchema,
  localDateStringSchema,
  rationaleSchema,
} from '@/lib/schemas/control-loop';

const transitionSchema = z.object({
  nextPhaseId: z.string().trim().min(1).max(64).optional(),
  actualEndDate: localDateStringSchema,
  rationale: rationaleSchema,
  correlationId: correlationIdSchema.optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const userId = await requireApiUserId();
    const { id } = await context.params;
    const body = await parseJsonBody(req, transitionSchema);
    const result = await db.$transaction((tx) =>
      transitionPhaseTx(
        tx,
        userId,
        null,
        {
          currentPhaseId: id,
          nextPhaseId: body.nextPhaseId,
          actualEndDate: body.actualEndDate,
          rationale: body.rationale,
          correlationId: body.correlationId,
        },
        DataSource.MANUAL_UI,
      ),
    );
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
