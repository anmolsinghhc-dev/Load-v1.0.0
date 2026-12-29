import { createHash } from 'node:crypto';
import { Prisma, type DataSource } from '@/prisma/generated/client';
import {
  assertValidLocalDateString,
  localDateToUtcDate,
} from '@/lib/control-loop/dates';
import {
  ACTIVITY_LOCKABLE_FIELDS,
  assertNotBeyondTomorrow,
  BIOMETRIC_LOCKABLE_FIELDS,
  type ActivityLockableField,
  type ActivityPayloadInput,
  type BiometricLockableField,
  type BiometricsPayloadInput,
  type NutritionEntryInput,
  type RecoveryAndActivityEntryInput,
  type SubjectivePayloadInput,
} from '@/lib/schemas/control-loop';

// Pure deterministic canonical JSON serializer (independent of lib/db).
export function stableJsonStringify(value: unknown): string {
  return JSON.stringify(value, (_key, current: unknown) => {
    if (current instanceof Date) return current.toISOString();
    if (current && typeof current === 'object' && !Array.isArray(current)) {
      return Object.fromEntries(
        Object.keys(current as Record<string, unknown>)
          .sort()
          .map((key) => [key, (current as Record<string, unknown>)[key]]),
      );
    }
    return current;
  });
}

export function computePayloadHash(payload: Record<string, unknown>): string {
  return createHash('sha256').update(stableJsonStringify(payload)).digest('hex');
}

function normalizeComparable(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  return value;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  return (
    stableJsonStringify(normalizeComparable(a)) ===
    stableJsonStringify(normalizeComparable(b))
  );
}

export interface MergeLockedRowInput<Field extends string> {
  existing: (Partial<Record<Field, unknown>> & { lastPayloadHash?: string | null }) | null;
  existingLockedFields: readonly string[];
  incoming: Partial<Record<Field, unknown>>;
  allowedFields: readonly Field[];
  source: DataSource;
  forceOverwrite?: boolean;
  unlockFields?: readonly string[];
  lockManual?: boolean;
}

export interface MergeLockedRowResult<Field extends string> {
  merged: Record<Field, unknown>;
  nextLockedFields: string[];
  changed: boolean;
  payloadHash: string;
  skippedLockedFields: Field[];
}

// Pure field-level partial merge respecting manualLockedFields allowlists.
// - undefined leaves existing column untouched
// - explicit null clears an unlocked column
// - automated syncs skip locked columns unless forceOverwrite or unlockFields is passed
// - MANUAL_UI writes add explicitly supplied fields to manualLockedFields when lockManual != false
export function mergeLockedRow<Field extends string>(
  input: MergeLockedRowInput<Field>,
): MergeLockedRowResult<Field> {
  const allowedSet = new Set<string>(input.allowedFields);
  const unlockSet = new Set<string>(
    (input.unlockFields ?? []).filter((f) => allowedSet.has(f)),
  );
  const lockedSet = new Set<string>(
    input.existingLockedFields.filter((f) => allowedSet.has(f) && !unlockSet.has(f)),
  );
  const shouldLockManual = input.source === 'MANUAL_UI' && input.lockManual !== false;

  const merged = {} as Record<Field, unknown>;
  const skippedLockedFields: Field[] = [];
  let fieldChanged = false;

  for (const field of input.allowedFields) {
    const prevValue = input.existing ? (input.existing[field] ?? null) : null;
    const hasIncoming = Object.prototype.hasOwnProperty.call(input.incoming, field);
    const rawNext = hasIncoming ? input.incoming[field] : undefined;

    if (rawNext === undefined) {
      merged[field] = prevValue;
      continue;
    }

    const isLocked = lockedSet.has(field);
    if (isLocked && input.source !== 'MANUAL_UI' && !input.forceOverwrite) {
      merged[field] = prevValue;
      skippedLockedFields.push(field);
      continue;
    }

    const normalizedNext = rawNext === undefined ? null : rawNext;
    merged[field] = normalizedNext;
    if (!valuesEqual(prevValue, normalizedNext)) {
      fieldChanged = true;
    }
    if (shouldLockManual) {
      lockedSet.add(field);
    }
  }

  const nextLockedFields = input.allowedFields.filter((f) => lockedSet.has(f));
  const prevLockedNormalized = input.allowedFields.filter((f) =>
    input.existingLockedFields.includes(f),
  );
  const locksChanged =
    nextLockedFields.length !== prevLockedNormalized.length ||
    nextLockedFields.some((f, i) => f !== prevLockedNormalized[i]);

  const payloadHash = computePayloadHash(merged);
  const hashChanged = input.existing === null || input.existing.lastPayloadHash !== payloadHash;
  const changed = input.existing === null || fieldChanged || locksChanged || hashChanged;

  return { merged, nextLockedFields, changed, payloadHash, skippedLockedFields };
}

export interface IngestOptions {
  source: DataSource;
  forceOverwrite?: boolean;
  unlockFields?: readonly string[];
  lockManual?: boolean;
  mirrorToReadiness?: boolean;
  now?: Date;
}

export interface RowIngestOutcome {
  table: 'biometrics' | 'subjective' | 'activity';
  date: string;
  status: 'upserted' | 'unchanged';
  skippedLockedFields?: string[];
  mirroredToReadiness?: boolean;
}

export interface BatchIngestSummary {
  upsertedCount: number;
  unchangedCount: number;
  skippedLocked: Array<{ date: string; table: 'biometrics' | 'activity'; fields: string[] }>;
  mirroredReadinessCount: number;
  results: RowIngestOutcome[];
}

type IngestTx = Pick<
  Prisma.TransactionClient,
  'biometricRecoveryLog' | 'subjectiveCheckIn' | 'dailyActivityLog' | 'readinessCheckin'
>;

function normalizeBiometricsForDb(
  input: BiometricsPayloadInput,
): Partial<Record<BiometricLockableField, unknown>> {
  const out: Partial<Record<BiometricLockableField, unknown>> = {};
  for (const field of BIOMETRIC_LOCKABLE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) continue;
    const val = input[field];
    if (val === undefined) continue;
    if ((field === 'sleepStartAt' || field === 'sleepEndAt') && typeof val === 'string') {
      out[field] = new Date(val);
    } else {
      out[field] = val;
    }
  }
  return out;
}

function normalizeActivityForDb(
  input: ActivityPayloadInput,
): Partial<Record<ActivityLockableField, unknown>> {
  const out: Partial<Record<ActivityLockableField, unknown>> = {};
  for (const field of ACTIVITY_LOCKABLE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) continue;
    const val = input[field];
    if (val === undefined) continue;
    out[field] = val;
  }
  return out;
}

function validateAndConvertDate(dateStr: string, timezone: string, now?: Date): Date {
  assertValidLocalDateString(dateStr);
  assertNotBeyondTomorrow(dateStr, timezone, now);
  return localDateToUtcDate(dateStr);
}

export async function ingestBiometricRecoveryRow(
  tx: IngestTx,
  userId: string,
  dateStr: string,
  timezone: string,
  biometrics: BiometricsPayloadInput,
  options: IngestOptions,
): Promise<RowIngestOutcome> {
  const date = validateAndConvertDate(dateStr, timezone, options.now);
  const existing = await tx.biometricRecoveryLog.findUnique({
    where: { userId_date: { userId, date } },
  });

  const mergedResult = mergeLockedRow<BiometricLockableField>({
    existing,
    existingLockedFields: existing?.manualLockedFields ?? [],
    incoming: normalizeBiometricsForDb(biometrics),
    allowedFields: BIOMETRIC_LOCKABLE_FIELDS,
    source: options.source,
    forceOverwrite: options.forceOverwrite,
    unlockFields: options.unlockFields,
    lockManual: options.lockManual,
  });

  if (!mergedResult.changed) {
    return {
      table: 'biometrics',
      date: dateStr,
      status: 'unchanged',
      ...(mergedResult.skippedLockedFields.length > 0
        ? { skippedLockedFields: mergedResult.skippedLockedFields }
        : {}),
    };
  }

  const data = {
    ...(mergedResult.merged as Omit<
      Prisma.BiometricRecoveryLogUncheckedCreateInput,
      'id' | 'userId' | 'date' | 'manualLockedFields' | 'source' | 'lastPayloadHash' | 'syncedAt' | 'createdAt' | 'updatedAt'
    >),
    manualLockedFields: mergedResult.nextLockedFields,
    source: options.source,
    lastPayloadHash: mergedResult.payloadHash,
    syncedAt: options.now ?? new Date(),
  };

  await tx.biometricRecoveryLog.upsert({
    where: { userId_date: { userId, date } },
    create: { userId, date, ...data },
    update: data,
  });

  return {
    table: 'biometrics',
    date: dateStr,
    status: 'upserted',
    ...(mergedResult.skippedLockedFields.length > 0
      ? { skippedLockedFields: mergedResult.skippedLockedFields }
      : {}),
  };
}

export async function ingestDailyActivityRow(
  tx: IngestTx,
  userId: string,
  dateStr: string,
  timezone: string,
  activity: ActivityPayloadInput,
  options: IngestOptions,
): Promise<RowIngestOutcome> {
  const date = validateAndConvertDate(dateStr, timezone, options.now);
  const existing = await tx.dailyActivityLog.findUnique({
    where: { userId_date: { userId, date } },
  });

  const mergedResult = mergeLockedRow<ActivityLockableField>({
    existing,
    existingLockedFields: existing?.manualLockedFields ?? [],
    incoming: normalizeActivityForDb(activity),
    allowedFields: ACTIVITY_LOCKABLE_FIELDS,
    source: options.source,
    forceOverwrite: options.forceOverwrite,
    unlockFields: options.unlockFields,
    lockManual: options.lockManual,
  });

  if (!mergedResult.changed) {
    return {
      table: 'activity',
      date: dateStr,
      status: 'unchanged',
      ...(mergedResult.skippedLockedFields.length > 0
        ? { skippedLockedFields: mergedResult.skippedLockedFields }
        : {}),
    };
  }

  const hasWearableWorkouts = Object.prototype.hasOwnProperty.call(
    activity,
    'wearableWorkoutsJson',
  );
  const rawWorkouts = mergedResult.merged.wearableWorkoutsJson;
  const wearableWorkoutsCreate:
    | Prisma.InputJsonValue
    | Prisma.NullableJsonNullValueInput
    | undefined = rawWorkouts === null || rawWorkouts === undefined
    ? undefined
    : (rawWorkouts as Prisma.InputJsonValue);
  const wearableWorkoutsUpdate:
    | Prisma.InputJsonValue
    | Prisma.NullableJsonNullValueInput
    | undefined =
    rawWorkouts === null
      ? hasWearableWorkouts && !mergedResult.skippedLockedFields.includes('wearableWorkoutsJson')
        ? Prisma.DbNull
        : undefined
      : (rawWorkouts as Prisma.InputJsonValue);

  const data = {
    steps: (mergedResult.merged.steps as number | null) ?? null,
    distanceM: (mergedResult.merged.distanceM as number | null) ?? null,
    activeCalories: (mergedResult.merged.activeCalories as number | null) ?? null,
    totalCaloriesBurned: (mergedResult.merged.totalCaloriesBurned as number | null) ?? null,
    zone2Mins: (mergedResult.merged.zone2Mins as number | null) ?? null,
    hiitMins: (mergedResult.merged.hiitMins as number | null) ?? null,
    moderateActiveMins: (mergedResult.merged.moderateActiveMins as number | null) ?? null,
    vigorousActiveMins: (mergedResult.merged.vigorousActiveMins as number | null) ?? null,
    manualLockedFields: mergedResult.nextLockedFields,
    source: options.source,
    lastPayloadHash: mergedResult.payloadHash,
    syncedAt: options.now ?? new Date(),
  };

  await tx.dailyActivityLog.upsert({
    where: { userId_date: { userId, date } },
    create: {
      userId,
      date,
      ...data,
      ...(wearableWorkoutsCreate !== undefined
        ? { wearableWorkoutsJson: wearableWorkoutsCreate }
        : {}),
    },
    update: {
      ...data,
      ...(wearableWorkoutsUpdate !== undefined
        ? { wearableWorkoutsJson: wearableWorkoutsUpdate }
        : {}),
    },
  });

  return {
    table: 'activity',
    date: dateStr,
    status: 'upserted',
    ...(mergedResult.skippedLockedFields.length > 0
      ? { skippedLockedFields: mergedResult.skippedLockedFields }
      : {}),
  };
}

export async function ingestSubjectiveCheckInRow(
  tx: IngestTx,
  userId: string,
  dateStr: string,
  timezone: string,
  subjective: SubjectivePayloadInput,
  options: IngestOptions,
): Promise<RowIngestOutcome> {
  const date = validateAndConvertDate(dateStr, timezone, options.now);
  const existing = await tx.subjectiveCheckIn.findUnique({
    where: { userId_date: { userId, date } },
  });

  const fields = [
    'energyScore',
    'sorenessScore',
    'stressScore',
    'sleepQuality',
    'jointPainNotes',
    'notes',
  ] as const;

  const merged: Record<(typeof fields)[number], unknown> = {
    energyScore: existing?.energyScore ?? null,
    sorenessScore: existing?.sorenessScore ?? null,
    stressScore: existing?.stressScore ?? null,
    sleepQuality: existing?.sleepQuality ?? null,
    jointPainNotes: existing?.jointPainNotes ?? null,
    notes: existing?.notes ?? null,
  };

  let changed = existing === null;
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(subjective, field)) continue;
    const next = subjective[field];
    if (next === undefined) continue;
    if (!valuesEqual(merged[field], next)) {
      changed = true;
    }
    merged[field] = next;
  }

  if (changed) {
    const data = {
      energyScore: merged.energyScore as number | null,
      sorenessScore: merged.sorenessScore as number | null,
      stressScore: merged.stressScore as number | null,
      sleepQuality: merged.sleepQuality as number | null,
      jointPainNotes: merged.jointPainNotes as string | null,
      notes: merged.notes as string | null,
      source: options.source,
    };
    await tx.subjectiveCheckIn.upsert({
      where: { userId_date: { userId, date } },
      create: { userId, date, ...data },
      update: data,
    });
  }

  // Mirror to ReadinessCheckin ONLY when both energyScore (1..5) and sleepQuality (1..5)
  // are present on the resulting check-in. Never fabricate sleepQuality.
  let mirroredToReadiness = false;
  const shouldMirror = options.mirrorToReadiness !== false;
  const readiness = merged.energyScore as number | null;
  const sleepQuality = merged.sleepQuality as number | null;
  if (
    shouldMirror &&
    changed &&
    readiness !== null &&
    readiness >= 1 &&
    readiness <= 5 &&
    sleepQuality !== null &&
    sleepQuality >= 1 &&
    sleepQuality <= 5
  ) {
    await tx.readinessCheckin.create({
      data: {
        userId,
        readiness,
        sleepQuality,
        note: (merged.notes as string | null) ?? null,
      },
    });
    mirroredToReadiness = true;
  }

  return {
    table: 'subjective',
    date: dateStr,
    status: changed ? 'upserted' : 'unchanged',
    mirroredToReadiness,
  };
}

export async function ingestRecoveryAndActivityBatch(
  tx: IngestTx,
  userId: string,
  timezone: string,
  entries: readonly RecoveryAndActivityEntryInput[],
  options: IngestOptions,
): Promise<BatchIngestSummary> {
  const results: RowIngestOutcome[] = [];
  const skippedLocked: Array<{
    date: string;
    table: 'biometrics' | 'activity';
    fields: string[];
  }> = [];
  let upsertedCount = 0;
  let unchangedCount = 0;
  let mirroredReadinessCount = 0;

  for (const entry of entries) {
    if (entry.biometrics) {
      const outcome = await ingestBiometricRecoveryRow(
        tx,
        userId,
        entry.date,
        timezone,
        entry.biometrics,
        options,
      );
      results.push(outcome);
      if (outcome.status === 'upserted') upsertedCount++;
      else unchangedCount++;
      if (outcome.skippedLockedFields && outcome.skippedLockedFields.length > 0) {
        skippedLocked.push({
          date: entry.date,
          table: 'biometrics',
          fields: outcome.skippedLockedFields,
        });
      }
    }

    if (entry.subjective) {
      const outcome = await ingestSubjectiveCheckInRow(
        tx,
        userId,
        entry.date,
        timezone,
        entry.subjective,
        options,
      );
      results.push(outcome);
      if (outcome.status === 'upserted') upsertedCount++;
      else unchangedCount++;
      if (outcome.mirroredToReadiness) mirroredReadinessCount++;
    }

    if (entry.activity) {
      const outcome = await ingestDailyActivityRow(
        tx,
        userId,
        entry.date,
        timezone,
        entry.activity,
        options,
      );
      results.push(outcome);
      if (outcome.status === 'upserted') upsertedCount++;
      else unchangedCount++;
      if (outcome.skippedLockedFields && outcome.skippedLockedFields.length > 0) {
        skippedLocked.push({
          date: entry.date,
          table: 'activity',
          fields: outcome.skippedLockedFields,
        });
      }
    }
  }

  return {
    upsertedCount,
    unchangedCount,
    skippedLocked,
    mirroredReadinessCount,
    results,
  };
}

export function computeNutritionPayloadHash(entry: NutritionEntryInput): string {
  return computePayloadHash({
    calories: entry.calories,
    proteinG: entry.proteinG,
    carbsG: entry.carbsG,
    fatG: entry.fatG,
    fiberG: entry.fiberG ?? null,
    waterMl: entry.waterMl ?? null,
    mealCount: entry.mealCount ?? null,
    isCompleteDay: entry.isCompleteDay ?? true,
    notes: entry.notes ?? null,
  });
}
