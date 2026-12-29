import { NextResponse } from 'next/server';
import { DataSource } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { getMetaGovernance, mutateMetaGovernanceTx } from '@/lib/mcp/control-loop-tools';
import { metaGovernanceUpsertPolicySchema } from '@/lib/schemas/control-loop';

const upsertPolicyBodySchema = metaGovernanceUpsertPolicySchema.omit({ action: true });

export async function GET() {
  try {
    const userId = await requireApiUserId();
    const result = await getMetaGovernance(userId, { resource: 'policy' });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const userId = await requireApiUserId();
    const body = await parseJsonBody(req, upsertPolicyBodySchema);
    const result = await db.$transaction((tx) =>
      mutateMetaGovernanceTx(
        tx,
        userId,
        null,
        { action: 'upsert_policy', ...body },
        DataSource.MANUAL_UI,
      ),
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
