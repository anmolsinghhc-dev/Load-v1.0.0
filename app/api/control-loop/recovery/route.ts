import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DataSource } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { ApiError, handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { syncRecoveryAndActivityTx } from '@/lib/mcp/control-loop-tools';
import {
  addLocalDays,
  localDateToUtcDate,
  userLocalToday,
  utcDateToLocalDateString,
} from '@/lib/control-loop/dates';
import {
  anyLockableFieldSchema,
  CONTROL_LOOP_MAX_BATCH,
  localDateStringSchema,
  recoveryAndActivityEntrySchema,
} from '@/lib/schemas/control-loop';

const postRecoverySchema = z.object({
  entries: z.array(recoveryAndActivityEntrySchema).min(1).max(CONTROL_LOOP_MAX_BATCH),
  forceOverwrite: z.boolean().optional(),
  unlockFields: z.array(anyLockableFieldSchema).max(30).optional(),
  mirrorToReadiness: z.boolean().optional(),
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

    const range = { gte: localDateToUtcDate(startStr), lte: localDateToUtcDate(endStr) };
    const [biometrics, subjective, activity] = await Promise.all([
      db.biometricRecoveryLog.findMany({ where: { userId, date: range }, orderBy: { date: 'desc' } }),
      db.subjectiveCheckIn.findMany({ where: { userId, date: range }, orderBy: { date: 'desc' } }),
      db.dailyActivityLog.findMany({ where: { userId, date: range }, orderBy: { date: 'desc' } }),
    ]);

    return NextResponse.json({
      timezone: user.timezone,
      windowStart: startStr,
      windowEnd: endStr,
      biometrics: biometrics.map((b) => ({
        ...b,
        date: utcDateToLocalDateString(b.date),
        sleepStartAt: b.sleepStartAt ? b.sleepStartAt.toISOString() : null,
        sleepEndAt: b.sleepEndAt ? b.sleepEndAt.toISOString() : null,
        syncedAt: b.syncedAt.toISOString(),
      })),
      subjective: subjective.map((s) => ({
        ...s,
        date: utcDateToLocalDateString(s.date),
      })),
      activity: activity.map((a) => ({
        ...a,
        date: utcDateToLocalDateString(a.date),
        syncedAt: a.syncedAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const userId = await requireApiUserId();
    const body = await parseJsonBody(req, postRecoverySchema);
    const result = await db.$transaction((tx) =>
      syncRecoveryAndActivityTx(tx, userId, body, DataSource.MANUAL_UI),
    );
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof Error && /is in the future/i.test(err.message)) {
      return handleApiError(new ApiError(400, err.message));
    }
    return handleApiError(err);
  }
}
