import { NextResponse } from 'next/server';
import { DataSource } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { ApiError, handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { tagDayContextTx } from '@/lib/mcp/control-loop-tools';
import {
  addLocalDays,
  localDateToUtcDate,
  userLocalToday,
  utcDateToLocalDateString,
} from '@/lib/control-loop/dates';
import { dayContextTagInputSchema, localDateStringSchema } from '@/lib/schemas/control-loop';

export async function GET(req: Request) {
  try {
    const userId = await requireApiUserId();
    const url = new URL(req.url);
    const daysParam = url.searchParams.get('days');
    const startParam = url.searchParams.get('start');
    const endParam = url.searchParams.get('end');

    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { timezone: true },
    });
    const today = userLocalToday(user.timezone);
    const days = daysParam ? Math.max(1, Math.min(365, Number(daysParam) || 28)) : 28;
    const endStr = endParam && localDateStringSchema.safeParse(endParam).success ? endParam : today;
    const startStr =
      startParam && localDateStringSchema.safeParse(startParam).success
        ? startParam
        : addLocalDays(endStr, -(days - 1));

    const tags = await db.dayContextTag.findMany({
      where: {
        userId,
        date: { gte: localDateToUtcDate(startStr), lte: localDateToUtcDate(endStr) },
      },
      orderBy: [{ date: 'desc' }, { tag: 'asc' }],
    });

    return NextResponse.json({
      timezone: user.timezone,
      windowStart: startStr,
      windowEnd: endStr,
      tags: tags.map((t) => ({
        id: t.id,
        date: utcDateToLocalDateString(t.date),
        tag: t.tag,
        excludeFromTdee: t.excludeFromTdee,
        excludeFromBaseline: t.excludeFromBaseline,
        notes: t.notes,
        source: t.source,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const userId = await requireApiUserId();
    const body = await parseJsonBody(req, dayContextTagInputSchema);
    const result = await db.$transaction((tx) =>
      tagDayContextTx(tx, userId, body, DataSource.MANUAL_UI),
    );
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof Error && /is in the future/i.test(err.message)) {
      return handleApiError(new ApiError(400, err.message));
    }
    return handleApiError(err);
  }
}
