import { NextResponse } from 'next/server';
import { z } from 'zod';
import { RollupCadence } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { ApiError, handleApiError, requireApiUserId } from '@/lib/api';
import {
  getActivePolicyOrDefault,
  getInlineAuditToolResult,
} from '@/lib/mcp/control-loop-tools';
import { auditCadenceSchema, auditPillarSchema } from '@/lib/schemas/control-loop';

const querySchema = z.object({
  windowDays: z.coerce.number().int().min(1).max(90).optional(),
  phaseId: z.string().trim().min(1).max(64).optional(),
  pillar: auditPillarSchema.optional(),
  persistRollup: z.enum(['true', 'false']).optional(),
  cadence: auditCadenceSchema.optional(),
});

export async function GET(req: Request) {
  try {
    const userId = await requireApiUserId();
    const url = new URL(req.url);
    const parsed = querySchema.safeParse({
      windowDays: url.searchParams.get('windowDays') ?? undefined,
      phaseId: url.searchParams.get('phaseId') ?? undefined,
      pillar: url.searchParams.get('pillar') ?? undefined,
      persistRollup: url.searchParams.get('persistRollup') ?? undefined,
      cadence: url.searchParams.get('cadence') ?? undefined,
    });
    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message ?? 'Invalid query parameters.');
    }

    const { windowDays, phaseId, pillar, persistRollup, cadence } = parsed.data;
    if (phaseId) {
      const owned = await db.phase.findFirst({
        where: { id: phaseId, userId },
        select: { id: true },
      });
      if (!owned) throw new ApiError(404, 'Phase not found.');
    } else {
      const activePhase = await db.phase.findFirst({
        where: { userId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!activePhase) {
        const policy = await getActivePolicyOrDefault(db, userId);
        return NextResponse.json({
          active: false,
          pillar: pillar ?? 'ALL',
          rollupId: null,
          snapshot: null,
          policy,
        });
      }
    }

    const result = await getInlineAuditToolResult(userId, {
      windowDays,
      phaseId,
      pillar,
      persistRollup: persistRollup === 'true',
      cadence: cadence as RollupCadence | undefined,
    });
    return NextResponse.json({ active: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
