import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DataSource } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import {
  createGoalWithPhasesTx,
  getActiveBlueprint,
} from '@/lib/mcp/control-loop-tools';
import {
  correlationIdSchema,
  goalInputSchema,
  phaseWithInitialTargetInputSchema,
} from '@/lib/schemas/control-loop';

const createBlueprintSchema = z.object({
  goal: goalInputSchema,
  phases: z.array(phaseWithInitialTargetInputSchema).min(1).max(20),
  activateFirstPhase: z.boolean().optional(),
  archiveExistingActiveGoal: z.boolean().optional(),
  correlationId: correlationIdSchema.optional(),
});

export async function GET(req: Request) {
  try {
    const userId = await requireApiUserId();
    const url = new URL(req.url);
    const includeCompletedPhases = url.searchParams.get('includeCompletedPhases') === 'true';
    const includeTargetHistory = url.searchParams.get('includeTargetHistory') === 'true';
    const blueprint = await getActiveBlueprint(userId, {
      includeCompletedPhases,
      includeTargetHistory,
    });
    return NextResponse.json(blueprint);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const userId = await requireApiUserId();
    const body = await parseJsonBody(req, createBlueprintSchema);
    const result = await db.$transaction((tx) =>
      createGoalWithPhasesTx(tx, userId, null, body, DataSource.MANUAL_UI),
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
