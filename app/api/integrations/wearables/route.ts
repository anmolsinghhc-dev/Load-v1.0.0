import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError, handleApiError, requireApiUserId } from '@/lib/api';
import { getWearableSyncStatus } from '@/lib/mcp/control-loop-tools';

const querySchema = z.object({
  lookbackDays: z.coerce.number().int().min(1).max(90).optional(),
});

export async function GET(req: Request) {
  try {
    const userId = await requireApiUserId();
    const url = new URL(req.url);
    const parsed = querySchema.safeParse({
      lookbackDays: url.searchParams.get('lookbackDays') ?? undefined,
    });
    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message ?? 'Invalid query parameters.');
    }
    const status = await getWearableSyncStatus(userId, parsed.data);
    return NextResponse.json({
      ...status,
      directSyncAvailable: false,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
