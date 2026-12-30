import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DataSource } from '@/lib/prisma-client';
import { db } from '@/lib/db';
import { ApiError, handleApiError, parseJsonBody, requireApiUserId } from '@/lib/api';
import { logMeasurementsTx } from '@/lib/mcp/control-loop-tools';
import {
  addLocalDays,
  userLocalToday,
  utcDateToLocalDateString,
} from '@/lib/control-loop/dates';
import {
  computeNavyBodyFatPct,
  computeTissueMass,
  computeWeightTrend,
  resolveReferenceWeightForDate,
} from '@/lib/control-loop/body-math';
import {
  bodyCompEntryInputSchema,
  CONTROL_LOOP_MAX_BATCH,
  muscleSizesEntryInputSchema,
  weighInEntryInputSchema,
} from '@/lib/schemas/control-loop';

const postMeasurementsSchema = z
  .object({
    weighIns: z.array(weighInEntryInputSchema).max(CONTROL_LOOP_MAX_BATCH).optional(),
    bodyComp: z.array(bodyCompEntryInputSchema).max(CONTROL_LOOP_MAX_BATCH).optional(),
    muscleSizes: z.array(muscleSizesEntryInputSchema).max(CONTROL_LOOP_MAX_BATCH).optional(),
  })
  .refine(
    (d) =>
      (d.weighIns?.length ?? 0) > 0 ||
      (d.bodyComp?.length ?? 0) > 0 ||
      (d.muscleSizes?.length ?? 0) > 0,
    { message: 'Provide at least one weigh-in, body composition, or muscle size entry.' },
  );

export async function GET(req: Request) {
  try {
    const userId = await requireApiUserId();
    const url = new URL(req.url);
    const days = Math.max(7, Math.min(365, Number(url.searchParams.get('days')) || 90));

    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { timezone: true, sex: true, heightCm: true },
    });
    const today = userLocalToday(user.timezone);
    const windowStart = addLocalDays(today, -(days - 1));

    const [weightEntries, measurements] = await Promise.all([
      db.bodyweightEntry.findMany({
        where: { userId },
        orderBy: [{ measuredAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          weightKg: true,
          measuredAt: true,
          localDate: true,
          fasted: true,
          scaleBodyFatPct: true,
          source: true,
        },
      }),
      db.bodyMeasurement.findMany({
        where: { userId },
        orderBy: [{ measuredAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          site: true,
          valueCm: true,
          measuredAt: true,
          localDate: true,
          measurementState: true,
          waistKind: true,
          source: true,
        },
      }),
    ]);

    const trend = computeWeightTrend({
      entries: weightEntries,
      timezone: user.timezone,
      windowStart,
      windowEnd: today,
    });

    // Build Navy BF% and LBM/FM time series grouped by date.
    const byDate = new Map<string, { waistNavelCm?: number; neckCm?: number; hipCm?: number }>();
    for (const m of measurements) {
      const dateStr = m.localDate
        ? utcDateToLocalDateString(m.localDate)
        : m.measuredAt.toISOString().slice(0, 10);
      if (dateStr < windowStart || dateStr > today) continue;
      if (m.site === 'WAIST' && m.waistKind === 'NAVEL') {
        const cur = byDate.get(dateStr) ?? {};
        cur.waistNavelCm = m.valueCm;
        byDate.set(dateStr, cur);
      } else if (m.site === 'NECK') {
        const cur = byDate.get(dateStr) ?? {};
        cur.neckCm = m.valueCm;
        byDate.set(dateStr, cur);
      } else if (m.site === 'HIPS' && m.measurementState === null) {
        const cur = byDate.get(dateStr) ?? {};
        cur.hipCm = m.valueCm;
        byDate.set(dateStr, cur);
      }
    }

    const bodyCompSeries = Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .flatMap(([date, vals]) => {
        if (vals.waistNavelCm == null || vals.neckCm == null) return [];
        const navy = computeNavyBodyFatPct({
          sex: user.sex,
          heightCm: user.heightCm,
          waistNavelCm: vals.waistNavelCm,
          neckCm: vals.neckCm,
          hipCm: vals.hipCm,
        });
        const refWeight = resolveReferenceWeightForDate(trend.dailyWeights, date);
        const tissue = computeTissueMass(refWeight, navy.bfPct);
        return [
          {
            date,
            waistNavelCm: vals.waistNavelCm,
            neckCm: vals.neckCm,
            hipCm: vals.hipCm ?? null,
            navyBfPct: navy.bfPct,
            flag: navy.flag,
            lbmKg: tissue.lbmKg,
            fatMassKg: tissue.fatMassKg,
          },
        ];
      });

    const weighIns = weightEntries
      .map((e) => ({
        id: e.id,
        date: e.localDate
          ? utcDateToLocalDateString(e.localDate)
          : e.measuredAt.toISOString().slice(0, 10),
        weightKg: e.weightKg,
        fasted: e.fasted,
        scaleBodyFatPct: e.scaleBodyFatPct,
        source: e.source,
      }))
      .filter((e) => e.date >= windowStart && e.date <= today)
      .reverse();

    const rawMeasurements = measurements
      .map((m) => ({
        id: m.id,
        date: m.localDate
          ? utcDateToLocalDateString(m.localDate)
          : m.measuredAt.toISOString().slice(0, 10),
        site: m.site,
        valueCm: m.valueCm,
        measurementState: m.measurementState,
        waistKind: m.waistKind,
        source: m.source,
      }))
      .filter((m) => m.date >= windowStart && m.date <= today)
      .reverse();

    return NextResponse.json({
      timezone: user.timezone,
      windowStart,
      windowEnd: today,
      profile: { sex: user.sex, heightCm: user.heightCm },
      weightTrend: {
        latestWeightKg: trend.latestWeightKg,
        currentEwmaKg: trend.currentEwmaKg,
        observedWeeklyDeltaKg: trend.observedWeeklyDeltaKg,
        dailyWeights: trend.dailyWeights.filter((p) => p.date >= windowStart && p.date <= today),
        ewmaSeries: trend.ewmaSeries.filter((p) => p.date >= windowStart && p.date <= today),
      },
      bodyCompSeries,
      weighIns,
      rawMeasurements,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const userId = await requireApiUserId();
    const body = await parseJsonBody(req, postMeasurementsSchema);
    const result = await db.$transaction((tx) =>
      logMeasurementsTx(tx, userId, body, DataSource.MANUAL_UI),
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof Error && /is in the future/i.test(err.message)) {
      return handleApiError(new ApiError(400, err.message));
    }
    return handleApiError(err);
  }
}
