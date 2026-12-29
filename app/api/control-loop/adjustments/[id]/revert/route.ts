import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DataSource } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { mutateMetaGovernanceTx } from '@/lib/mcp/control-loop-tools';
import { correlationIdSchema, rationaleSchema } from '@/lib/schemas/control-loop';

const revertBodySchema = z.object({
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
    const body = await parseJsonBody(req, revertBodySchema);
    const result = await db.$transaction((tx) =>
      mutateMetaGovernanceTx(
        tx,
        userId,
        null,
        {
          action: 'revert_adjustment',
          adjustmentId: id,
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
