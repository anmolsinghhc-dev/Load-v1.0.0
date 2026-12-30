import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { handleApiError, requireApiUserId } from '@/lib/api';

export async function GET(req: Request) {
  try {
    const userId = await requireApiUserId();
    const url = new URL(req.url);
    const limitParam = Number(url.searchParams.get('limit')) || 50;
    const limit = Math.max(1, Math.min(200, limitParam));

    const [mcpAudits, adjustments, tokens] = await Promise.all([
      db.mcpWriteAudit.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: {
          id: true,
          tokenId: true,
          tool: true,
          scope: true,
          outcome: true,
          errorCode: true,
          argsSummary: true,
          createdAt: true,
        },
      }),
      db.adjustmentLedger.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: {
          id: true,
          phaseId: true,
          correlationId: true,
          category: true,
          status: true,
          summary: true,
          rationale: true,
          diffJson: true,
          revertedById: true,
          createdBySource: true,
          mcpTokenId: true,
          createdAt: true,
        },
      }),
      db.mcpAccessToken.findMany({
        where: { userId },
        select: {
          id: true,
          name: true,
          tokenPrefix: true,
          revokedAt: true,
        },
      }),
    ]);

    const tokenMap = new Map(
      tokens.map((tok) => [
        tok.id,
        {
          name: tok.name,
          prefix: tok.tokenPrefix,
          revoked: tok.revokedAt !== null,
        },
      ]),
    );

    return NextResponse.json({
      mcpAudits: mcpAudits.map((row) => ({
        id: row.id,
        tool: row.tool,
        scope: row.scope,
        outcome: row.outcome,
        errorCode: row.errorCode,
        argsSummary: row.argsSummary,
        token: tokenMap.get(row.tokenId) ?? { name: 'Deleted token', prefix: row.tokenId.slice(0, 8), revoked: true },
        createdAt: row.createdAt.toISOString(),
      })),
      adjustments: adjustments.map((row) => ({
        id: row.id,
        phaseId: row.phaseId,
        correlationId: row.correlationId,
        category: row.category,
        status: row.status,
        summary: row.summary,
        rationale: row.rationale,
        diffJson: row.diffJson,
        revertedById: row.revertedById,
        source: row.createdBySource,
        token: row.mcpTokenId ? tokenMap.get(row.mcpTokenId) ?? null : null,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
