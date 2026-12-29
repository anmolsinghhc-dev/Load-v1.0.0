import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DataSource } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { ApiError, handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { syncNutritionLogsTx } from '@/lib/mcp/control-loop-tools';
import {
  addLocalDays,
  localDateToUtcDate,
  userLocalToday,
  utcDateToLocalDateString,
} from '@/lib/control-loop/dates';
import {
  CONTROL_LOOP_MAX_BATCH,
  localDateStringSchema,
  nutritionEntryInputSchema,
} from '@/lib/schemas/control-loop';

const postNutritionSchema = z.object({
  entries: z.array(nutritionEntryInputSchema).min(1).max(CONTROL_LOOP_MAX_BATCH),
});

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
    const days = daysParam ? Math.max(1, Math.min(365, Number(daysParam) || 14)) : 14;
    const endStr = endParam && localDateStringSchema.safeParse(endParam).success ? endParam : today;
    const startStr =
      startParam && localDateStringSchema.safeParse(startParam).success
        ? startParam
        : addLocalDays(endStr, -(days - 1));

    const rows = await db.nutritionLog.findMany({
      where: {
        userId,
        date: { gte: localDateToUtcDate(startStr), lte: localDateToUtcDate(endStr) },
      },
      orderBy: { date: 'desc' },
    });

    return NextResponse.json({
      timezone: user.timezone,
      windowStart: startStr,
      windowEnd: endStr,
      entries: rows.map((r) => ({
        id: r.id,
        date: utcDateToLocalDateString(r.date),
        calories: r.calories,
        proteinG: r.proteinG,
        carbsG: r.carbsG,
        fatG: r.fatG,
        fiberG: r.fiberG,
        waterMl: r.waterMl,
        mealCount: r.mealCount,
        isCompleteDay: r.isCompleteDay,
        notes: r.notes,
        source: r.source,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const userId = await requireApiUserId();
    const body = await parseJsonBody(req, postNutritionSchema);
    const result = await db.$transaction((tx) =>
      syncNutritionLogsTx(tx, userId, body.entries, DataSource.MANUAL_UI),
    );
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof Error && /is in the future/i.test(err.message)) {
      return handleApiError(new ApiError(400, err.message));
    }
    return handleApiError(err);
  }
}
