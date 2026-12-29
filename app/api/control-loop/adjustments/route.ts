import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError, handleApiError, requireApiUserId } from '@/lib/api';
import { getMetaGovernance } from '@/lib/mcp/control-loop-tools';
import { metaGovernanceCategorySchema } from '@/lib/schemas/control-loop';

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().trim().min(1).max(64).optional(),
  category: metaGovernanceCategorySchema.optional(),
});

export async function GET(req: Request) {
  try {
    const userId = await requireApiUserId();
    const url = new URL(req.url);
    const parsed = querySchema.safeParse({
      limit: url.searchParams.get('limit') ?? undefined,
      cursor: url.searchParams.get('cursor') ?? undefined,
      category: url.searchParams.get('category') ?? undefined,
    });
    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message ?? 'Invalid query parameters.');
    }
    const result = await getMetaGovernance(userId, {
      resource: 'adjustments',
      ...parsed.data,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof Error && /Unknown cursor/i.test(err.message)) {
      return handleApiError(new ApiError(400, err.message));
    }
    return handleApiError(err);
  }
}
