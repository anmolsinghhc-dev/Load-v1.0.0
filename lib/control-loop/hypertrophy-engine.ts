import type { MuscleGroup, PhaseType } from '@/lib/prisma-client';
import { isCardioSet } from '@/lib/cardio';
import { toLocalDateString } from '@/lib/control-loop/dates';
import {
  effectiveWeight,
  estimate1RM,
  STALL_TOLERANCE,
  WEEKLY_SETS_MEV,
  WEEKLY_SETS_MRV,
} from '@/lib/stats';
import type { MuscleVolumeTargetEntry, WearableWorkoutInput } from '@/lib/schemas/control-loop';

export interface AuditSetRow {
  id: string;
  sessionId: string;
  sessionStartedAt: Date;
  sessionFinishedAt: Date | null;
  exerciseId: string;
  exerciseName: string;
  primaryMuscleGroup: MuscleGroup;
  usesBodyweight: boolean;
  weight: number;
  reps: number;
  rir: number | null;
  isWarmup: boolean;
  durationSec?: number | null;
  completedAt: Date;
}

export interface MuscleVolumeRow {
  muscleGroup: MuscleGroup;
  effectiveWeeklySets: number;
  targetWeeklySets: number | null;
  minMev: number | null;
  maxMrv: number | null;
  frequencyPerWeek: number;
  status: 'UNDER_VOLUME' | 'IN_RANGE' | 'OVER_VOLUME';
}

export type ExerciseProgressionState = 'REGRESSING' | 'PROGRESSING' | 'STALLED' | 'MAINTAINING';

export interface ExerciseProgressionEntry {
  exerciseId: string;
  name: string;
  state: ExerciseProgressionState;
  metricKind: 'E1RM' | 'TONNAGE';
  lastValue: number;
  consecutiveStallSessions: number;
  dropPct: number;
}

export interface OverloadSummary {
  trackedExercises: number;
  progressingCount: number;
  maintainingCount: number;
  stalledExercises: Array<{
    exerciseId: string;
    name: string;
    consecutiveStallSessions: number;
    metricKind: 'E1RM' | 'TONNAGE';
    lastValue: number;
  }>;
  regressingExercises: Array<{
    exerciseId: string;
    name: string;
    dropPct: number;
  }>;
}

export interface DedupedWearableWorkout {
  externalId: string;
  linkedSessionId: string | null;
  durationMins: number;
  counted: boolean;
}

export interface CardioDedupResult {
  weeklyCardioMins: number;
  dedupedWearableWorkouts: DedupedWearableWorkout[];
  flags: string[];
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

// Effective hypertrophy working-set filter (PRD section 5.2D):
// - Finished sessions only
// - Exclude warmups and CARDIO sets
// - Set.rir === null => KEEP and credit 1.0
// - Set.rir > maxEffectiveRir (default 4, i.e., rir === 5) => EXCLUDE
export function isEffectiveHypertrophySet(
  set: Pick<AuditSetRow, 'sessionFinishedAt' | 'isWarmup' | 'durationSec' | 'rir'>,
  maxEffectiveRir: number,
): boolean {
  if (set.sessionFinishedAt === null) return false;
  if (set.isWarmup || isCardioSet(set)) return false;
  if (set.rir !== null && set.rir > maxEffectiveRir) return false;
  return true;
}

export function computeFractionalMuscleVolume(input: {
  sets: readonly AuditSetRow[];
  windowStart: string;
  windowEnd: string;
  windowDays: number;
  timezone: string;
  maxEffectiveRir: number;
  creditsByExerciseId: ReadonlyMap<string, ReadonlyArray<{ muscleGroup: MuscleGroup; creditFactor: number }>>;
  phaseVolumeTargets?: Partial<Record<MuscleGroup, MuscleVolumeTargetEntry>>;
  fallbackVolumeTargets?: Readonly<Partial<Record<MuscleGroup, { mev: number; mrv: number }>>>;
}): MuscleVolumeRow[] {
  const weekScale = input.windowDays > 0 ? 7 / input.windowDays : 0;
  const effectiveSetsByMuscle = new Map<MuscleGroup, number>();
  // muscle -> localDate -> accumulated effective sets on that day
  const dailySetsByMuscle = new Map<MuscleGroup, Map<string, number>>();

  for (const set of input.sets) {
    if (!isEffectiveHypertrophySet(set, input.maxEffectiveRir)) continue;
    const localDate = toLocalDateString(set.sessionStartedAt, input.timezone);
    if (localDate < input.windowStart || localDate > input.windowEnd) continue;

    const credits = input.creditsByExerciseId.get(set.exerciseId);
    const resolvedCredits =
      credits && credits.length > 0
        ? credits
        : [{ muscleGroup: set.primaryMuscleGroup, creditFactor: 1.0 }];

    for (const { muscleGroup, creditFactor } of resolvedCredits) {
      effectiveSetsByMuscle.set(
        muscleGroup,
        (effectiveSetsByMuscle.get(muscleGroup) ?? 0) + creditFactor,
      );
      let byDay = dailySetsByMuscle.get(muscleGroup);
      if (!byDay) {
        byDay = new Map<string, number>();
        dailySetsByMuscle.set(muscleGroup, byDay);
      }
      byDay.set(localDate, (byDay.get(localDate) ?? 0) + creditFactor);
    }
  }

  const allMuscles = new Set<MuscleGroup>([
    ...effectiveSetsByMuscle.keys(),
    ...(Object.keys(input.phaseVolumeTargets ?? {}) as MuscleGroup[]),
  ]);

  const rows: MuscleVolumeRow[] = [];
  for (const muscleGroup of [...allMuscles].sort()) {
    const rawTotal = effectiveSetsByMuscle.get(muscleGroup) ?? 0;
    const effectiveWeeklySets = round(rawTotal * weekScale, 1);

    const byDay = dailySetsByMuscle.get(muscleGroup);
    let qualifyingDays = 0;
    if (byDay) {
      for (const dayTotal of byDay.values()) {
        if (dayTotal >= 1.0) qualifyingDays++;
      }
    }
    const frequencyPerWeek = round(qualifyingDays * weekScale, 1);

    const phaseTarget = input.phaseVolumeTargets?.[muscleGroup];
    const fallback = input.fallbackVolumeTargets?.[muscleGroup];
    const minMev =
      phaseTarget?.minMev ??
      (fallback && fallback.mev >= 1 && fallback.mrv > fallback.mev
        ? fallback.mev
        : WEEKLY_SETS_MEV);
    const maxMrv =
      phaseTarget?.maxMrv ??
      (fallback && fallback.mev >= 1 && fallback.mrv > fallback.mev
        ? fallback.mrv
        : WEEKLY_SETS_MRV);
    const targetWeeklySets = phaseTarget?.targetSets ?? null;

    let status: MuscleVolumeRow['status'] = 'IN_RANGE';
    if (effectiveWeeklySets < minMev) status = 'UNDER_VOLUME';
    else if (effectiveWeeklySets > maxMrv) status = 'OVER_VOLUME';

    rows.push({
      muscleGroup,
      effectiveWeeklySets,
      targetWeeklySets,
      minMev,
      maxMrv,
      frequencyPerWeek,
      status,
    });
  }

  return rows;
}

interface SessionMetricPoint {
  sessionId: string;
  startedAt: Date;
  e1rm: number;
  topWeight: number;
  topReps: number;
  tonnage: number;
  allHighRep: boolean;
}

// Strict mutually exclusive phase-aware progression (PRD section 5.2D):
// 1. REGRESSING: metric down > 5% vs trailing 3-session peak across >= 2 consecutive sessions
// 2. PROGRESSING: latest session beats prior trailing 3-session peak by > STALL_TOLERANCE (0.005)
// 3. STALLED: >= 3 consecutive sessions without beating prior peak AND phaseType not CUT/DELOAD
// 4. MAINTAINING: all other cases
export function computeOverloadSummary(input: {
  sets: readonly AuditSetRow[];
  userBodyweightKg: number | null;
  phaseType: PhaseType;
}): { summary: OverloadSummary; entries: ExerciseProgressionEntry[] } {
  const byExercise = new Map<
    string,
    { name: string; sessions: Map<string, { startedAt: Date; sets: AuditSetRow[] }> }
  >();

  for (const set of input.sets) {
    if (set.sessionFinishedAt === null || set.isWarmup || isCardioSet(set)) continue;
    let ex = byExercise.get(set.exerciseId);
    if (!ex) {
      ex = { name: set.exerciseName, sessions: new Map() };
      byExercise.set(set.exerciseId, ex);
    }
    let sessionBucket = ex.sessions.get(set.sessionId);
    if (!sessionBucket) {
      sessionBucket = { startedAt: set.sessionStartedAt, sets: [] };
      ex.sessions.set(set.sessionId, sessionBucket);
    }
    sessionBucket.sets.push(set);
  }

  const entries: ExerciseProgressionEntry[] = [];
  let progressingCount = 0;
  let maintainingCount = 0;
  const stalledExercises: OverloadSummary['stalledExercises'] = [];
  const regressingExercises: OverloadSummary['regressingExercises'] = [];

  for (const [exerciseId, ex] of byExercise.entries()) {
    const orderedSessions = [...ex.sessions.entries()]
      .sort((a, b) => a[1].startedAt.getTime() - b[1].startedAt.getTime())
      .map(([sessionId, { startedAt, sets: sSets }]): SessionMetricPoint => {
        const effSets = sSets.map((s) => ({
          weight: effectiveWeight(s.weight, s.usesBodyweight, input.userBodyweightKg),
          reps: s.reps,
        }));
        const allHighRep = effSets.every((s) => s.reps > 12);

        // Top working set by weight (then reps).
        let topWeight = 0;
        let topReps = 0;
        let bestE1rm = 0;
        let bestTonnage = 0;
        for (const s of effSets) {
          if (s.weight > topWeight || (s.weight === topWeight && s.reps > topReps)) {
            topWeight = s.weight;
            topReps = s.reps;
          }
          const e = estimate1RM(s.weight, s.reps);
          if (e > bestE1rm) bestE1rm = e;
          const t = s.weight * s.reps;
          if (t > bestTonnage) bestTonnage = t;
        }
        return {
          sessionId,
          startedAt,
          e1rm: bestE1rm,
          topWeight,
          topReps,
          tonnage: bestTonnage,
          allHighRep,
        };
      });

    if (orderedSessions.length < 2) continue;

    // Select E1RM when any top comparison set has reps <= 12; tonnage when all > 12.
    const metricKind: 'E1RM' | 'TONNAGE' = orderedSessions.every((s) => s.allHighRep)
      ? 'TONNAGE'
      : 'E1RM';
    const values = orderedSessions.map((s) => (metricKind === 'E1RM' ? s.e1rm : s.tonnage));
    const latest = orderedSessions[orderedSessions.length - 1]!;
    const latestVal = values[values.length - 1]!;

    // Helper: trailing 3-session peak strictly before index i.
    const trailingPeakBefore = (idx: number): number => {
      const start = Math.max(0, idx - 3);
      let peak = 0;
      for (let j = start; j < idx; j++) {
        if (values[j]! > peak) peak = values[j]!;
      }
      return peak;
    };

    // 1. REGRESSING: last >= 2 consecutive sessions down > 5% vs trailing 3-session peak before the drop run.
    let regressed = false;
    let dropPct = 0;
    if (orderedSessions.length >= 3) {
      const peakBeforeLastTwo = trailingPeakBefore(orderedSessions.length - 2);
      const prevVal = values[values.length - 2]!;
      if (
        peakBeforeLastTwo > 0 &&
        prevVal < peakBeforeLastTwo * 0.95 &&
        latestVal < peakBeforeLastTwo * 0.95
      ) {
        regressed = true;
        dropPct = round(((peakBeforeLastTwo - latestVal) / peakBeforeLastTwo) * 100, 1);
      }
    }

    // 2. PROGRESSING: latest beats trailing 3-session peak by > STALL_TOLERANCE (or rep-PR in tonnage mode).
    const priorPeak = trailingPeakBefore(orderedSessions.length - 1);
    const priorBestSession = orderedSessions
      .slice(Math.max(0, orderedSessions.length - 4), orderedSessions.length - 1)
      .reduce((best, s) =>
        s.topWeight > best.topWeight || (s.topWeight === best.topWeight && s.topReps > best.topReps)
          ? s
          : best,
      );
    const repPrHighRep =
      metricKind === 'TONNAGE' &&
      (latest.topWeight > priorBestSession.topWeight ||
        (latest.topWeight === priorBestSession.topWeight &&
          latest.topReps > priorBestSession.topReps));
    const progressing =
      (priorPeak > 0 && latestVal > priorPeak * (1 + STALL_TOLERANCE)) || repPrHighRep;

    // 3. Consecutive sessions without beating prior peak.
    let consecutiveStallSessions = 0;
    for (let i = orderedSessions.length - 1; i >= 1; i--) {
      const peak = trailingPeakBefore(i);
      if (peak > 0 && values[i]! > peak * (1 + STALL_TOLERANCE)) break;
      consecutiveStallSessions++;
    }
    // Count baseline session too when entire >= 3 series is flat.
    if (consecutiveStallSessions === orderedSessions.length - 1 && orderedSessions.length >= 3) {
      consecutiveStallSessions = orderedSessions.length;
    }

    let state: ExerciseProgressionState;
    if (regressed) {
      state = 'REGRESSING';
      regressingExercises.push({ exerciseId, name: ex.name, dropPct });
    } else if (progressing) {
      state = 'PROGRESSING';
      progressingCount++;
    } else if (
      consecutiveStallSessions >= 3 &&
      input.phaseType !== 'CUT' &&
      input.phaseType !== 'DELOAD'
    ) {
      state = 'STALLED';
      stalledExercises.push({
        exerciseId,
        name: ex.name,
        consecutiveStallSessions,
        metricKind,
        lastValue: round(latestVal, 1),
      });
    } else {
      state = 'MAINTAINING';
      maintainingCount++;
    }

    entries.push({
      exerciseId,
      name: ex.name,
      state,
      metricKind,
      lastValue: round(latestVal, 1),
      consecutiveStallSessions,
      dropPct,
    });
  }

  return {
    summary: {
      trackedExercises: entries.length,
      progressingCount,
      maintainingCount,
      stalledExercises,
      regressingExercises,
    },
    entries,
  };
}

// ---------------------------------------------------------------------------
// Read-Time Cardio Overlap Deduplication (PRD section 5.2D)
// Never mutates DailyActivityLog.wearableWorkoutsJson.
// ---------------------------------------------------------------------------

export interface CardioSetIntervalInput {
  sessionId: string;
  sessionStartedAt: Date;
  sessionFinishedAt: Date | null;
  durationSec: number;
  completedAt: Date;
  isWarmup: boolean;
}

export interface DatedWearableWorkout {
  date: string; // YYYY-MM-DD in User.timezone
  workout: WearableWorkoutInput;
}

const START_PROXIMITY_MS = 15 * 60_000;

function intervalOverlapMs(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

export function deduplicateCardioWorkouts(input: {
  cardioSets: readonly CardioSetIntervalInput[];
  wearableWorkouts: readonly DatedWearableWorkout[];
  timezone: string;
  windowStart: string;
  windowEnd: string;
  windowDays: number;
}): CardioDedupResult {
  const flags = new Set<string>();

  // Group GymCoach cardio sets into per-session intervals + daily total minutes.
  const sessionIntervals = new Map<
    string,
    { sessionId: string; startMs: number; endMs: number; durationMins: number; date: string }
  >();
  const gcMinsByDate = new Map<string, number>();
  let totalGcMins = 0;

  for (const s of input.cardioSets) {
    if (s.isWarmup || s.durationSec <= 0) continue;
    const date = toLocalDateString(s.sessionStartedAt, input.timezone);
    if (date < input.windowStart || date > input.windowEnd) continue;

    const mins = s.durationSec / 60;
    totalGcMins += mins;
    gcMinsByDate.set(date, (gcMinsByDate.get(date) ?? 0) + mins);

    const startMs =
      s.sessionFinishedAt && s.sessionFinishedAt.getTime() > s.sessionStartedAt.getTime()
        ? s.sessionStartedAt.getTime()
        : s.completedAt.getTime() - s.durationSec * 1000;
    const endMs =
      s.sessionFinishedAt && s.sessionFinishedAt.getTime() > s.sessionStartedAt.getTime()
        ? s.sessionFinishedAt.getTime()
        : s.completedAt.getTime();

    const existing = sessionIntervals.get(s.sessionId);
    if (!existing) {
      sessionIntervals.set(s.sessionId, {
        sessionId: s.sessionId,
        startMs,
        endMs,
        durationMins: mins,
        date,
      });
    } else {
      existing.startMs = Math.min(existing.startMs, startMs);
      existing.endMs = Math.max(existing.endMs, endMs);
      existing.durationMins += mins;
    }
  }

  const intervals = [...sessionIntervals.values()];
  const dedupedWearableWorkouts: DedupedWearableWorkout[] = [];
  let standaloneWearableMins = 0;

  for (const { date, workout } of input.wearableWorkouts) {
    if (date < input.windowStart || date > input.windowEnd) continue;

    const hasTimestamps = Boolean(workout.startAt);
    if (hasTimestamps) {
      const wStart = new Date(workout.startAt!).getTime();
      const wEnd = workout.endAt
        ? new Date(workout.endAt).getTime()
        : wStart + workout.durationMins * 60_000;
      const wDurMs = Math.max(1, wEnd - wStart);

      let matchedSessionId: string | null = null;
      for (const s of intervals) {
        const sDurMs = Math.max(1, s.endMs - s.startMs);
        const shorterMs = Math.min(wDurMs, sDurMs);
        const overlap = intervalOverlapMs(wStart, wEnd, s.startMs, s.endMs);
        const startClose = Math.abs(wStart - s.startMs) <= START_PROXIMITY_MS;
        if (overlap >= 0.5 * shorterMs || startClose) {
          matchedSessionId = s.sessionId;
          break;
        }
      }

      const counted = matchedSessionId === null;
      if (counted) standaloneWearableMins += workout.durationMins;
      dedupedWearableWorkouts.push({
        externalId: workout.externalId,
        linkedSessionId: matchedSessionId,
        durationMins: round(workout.durationMins, 1),
        counted,
      });
    } else {
      // Date-only fallback: do not auto-link; flag ambiguous and suppress double-count
      // only if total GymCoach cardio mins on that date are within +/- 15%.
      const gcDayMins = gcMinsByDate.get(date) ?? 0;
      const similarDuration =
        gcDayMins > 0 && Math.abs(gcDayMins - workout.durationMins) / workout.durationMins <= 0.15;
      if (gcDayMins > 0) {
        flags.add('CARDIO_DEDUP_AMBIGUOUS');
      }
      const counted = !similarDuration;
      if (counted) standaloneWearableMins += workout.durationMins;
      dedupedWearableWorkouts.push({
        externalId: workout.externalId,
        linkedSessionId: null,
        durationMins: round(workout.durationMins, 1),
        counted,
      });
    }
  }

  const weekScale = input.windowDays > 0 ? 7 / input.windowDays : 0;
  const weeklyCardioMins = round((totalGcMins + standaloneWearableMins) * weekScale, 1);

  return {
    weeklyCardioMins,
    dedupedWearableWorkouts,
    flags: [...flags],
  };
}
