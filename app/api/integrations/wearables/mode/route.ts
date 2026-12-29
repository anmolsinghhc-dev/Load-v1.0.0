import { NextResponse } from 'next/server';
import { z } from 'zod';
import { WearableIngestMode } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { ApiError, handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';

const patchModeSchema = z.object({
  mode: z.nativeEnum(WearableIngestMode),
});

export async function PATCH(req: Request) {
  try {
    const userId = await requireApiUserId();
    const { mode } = await parseJsonBody(req, patchModeSchema);
    if (mode === WearableIngestMode.DIRECT_PROVIDER_SYNC) {
      throw new ApiError(
        409,
        'DIRECT_PROVIDER_SYNC is provisioned but inactive in this build. Use MUSE_ORCHESTRATED.',
      );
    }
    const updated = await db.user.update({
      where: { id: userId },
      data: { wearableIngestMode: mode },
      select: { wearableIngestMode: true },
    });
    return NextResponse.json({
      wearableIngestMode: updated.wearableIngestMode,
      directSyncAvailable: false,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
