import { MuscleGroup, type Prisma } from '@/prisma/generated/client';

// Default primary + secondary muscle credit factors keyed by exact
// EXERCISE_CATALOG names (lib/exercise-catalog.ts).
// 1.0 = primary target, 0.33-0.5 = secondary synergist.
export const DEFAULT_COMPOUND_MUSCLE_CREDITS: Record<
  string,
  Partial<Record<MuscleGroup, number>>
> = {
  'Barbell bench press': {
    [MuscleGroup.CHEST]: 1.0,
    [MuscleGroup.SHOULDERS_FRONT]: 0.5,
    [MuscleGroup.TRICEPS]: 0.5,
  },
  'Incline dumbbell press (30 deg)': {
    [MuscleGroup.CHEST]: 1.0,
    [MuscleGroup.SHOULDERS_FRONT]: 0.5,
    [MuscleGroup.TRICEPS]: 0.5,
  },
  'Flat dumbbell bench press': {
    [MuscleGroup.CHEST]: 1.0,
    [MuscleGroup.SHOULDERS_FRONT]: 0.5,
    [MuscleGroup.TRICEPS]: 0.5,
  },
  'Machine chest press': {
    [MuscleGroup.CHEST]: 1.0,
    [MuscleGroup.SHOULDERS_FRONT]: 0.5,
    [MuscleGroup.TRICEPS]: 0.5,
  },
  'Close-grip bench press': {
    [MuscleGroup.TRICEPS]: 1.0,
    [MuscleGroup.CHEST]: 0.5,
    [MuscleGroup.SHOULDERS_FRONT]: 0.5,
  },
  'Machine dips or parallel bars': {
    [MuscleGroup.TRICEPS]: 1.0,
    [MuscleGroup.CHEST]: 0.5,
    [MuscleGroup.SHOULDERS_FRONT]: 0.5,
  },
  'Pronated pull-ups (weighted if possible)': {
    [MuscleGroup.BACK_WIDTH]: 1.0,
    [MuscleGroup.BICEPS]: 0.5,
    [MuscleGroup.SHOULDERS_REAR]: 0.33,
  },
  'Lat pulldown (wide grip)': {
    [MuscleGroup.BACK_WIDTH]: 1.0,
    [MuscleGroup.BICEPS]: 0.5,
  },
  'Neutral-grip lat pulldown': {
    [MuscleGroup.BACK_WIDTH]: 1.0,
    [MuscleGroup.BICEPS]: 0.5,
  },
  'Bent-over barbell row': {
    [MuscleGroup.BACK_THICKNESS]: 1.0,
    [MuscleGroup.BACK_WIDTH]: 0.5,
    [MuscleGroup.BICEPS]: 0.5,
    [MuscleGroup.LOWER_BACK]: 0.5,
  },
  'Seated cable row (close handles)': {
    [MuscleGroup.BACK_THICKNESS]: 1.0,
    [MuscleGroup.BACK_WIDTH]: 0.5,
    [MuscleGroup.BICEPS]: 0.5,
  },
  'Chest-supported machine row': {
    [MuscleGroup.BACK_THICKNESS]: 1.0,
    [MuscleGroup.SHOULDERS_REAR]: 0.5,
    [MuscleGroup.BICEPS]: 0.5,
  },
  'Single-arm dumbbell row': {
    [MuscleGroup.BACK_THICKNESS]: 1.0,
    [MuscleGroup.BACK_WIDTH]: 0.5,
    [MuscleGroup.BICEPS]: 0.5,
  },
  'Seated dumbbell overhead press': {
    [MuscleGroup.SHOULDERS_FRONT]: 1.0,
    [MuscleGroup.SHOULDERS_LATERAL]: 0.5,
    [MuscleGroup.TRICEPS]: 0.5,
  },
  'Standing barbell overhead press': {
    [MuscleGroup.SHOULDERS_FRONT]: 1.0,
    [MuscleGroup.SHOULDERS_LATERAL]: 0.5,
    [MuscleGroup.TRICEPS]: 0.5,
  },
  'Machine squat (or Hack squat)': {
    [MuscleGroup.QUADS]: 1.0,
    [MuscleGroup.GLUTES]: 0.5,
  },
  'Leg press (45 deg)': {
    [MuscleGroup.QUADS]: 1.0,
    [MuscleGroup.GLUTES]: 0.5,
  },
  'Goblet squat': {
    [MuscleGroup.QUADS]: 1.0,
    [MuscleGroup.GLUTES]: 0.5,
  },
  'Walking lunges with dumbbells': {
    [MuscleGroup.QUADS]: 1.0,
    [MuscleGroup.GLUTES]: 0.5,
    [MuscleGroup.HAMSTRINGS]: 0.33,
  },
  'Bulgarian split squat': {
    [MuscleGroup.QUADS]: 1.0,
    [MuscleGroup.GLUTES]: 0.5,
    [MuscleGroup.HAMSTRINGS]: 0.33,
  },
  'Dumbbell Romanian Deadlift': {
    [MuscleGroup.HAMSTRINGS]: 1.0,
    [MuscleGroup.GLUTES]: 0.5,
    [MuscleGroup.LOWER_BACK]: 0.5,
  },
  'Barbell hip thrust (or machine)': {
    [MuscleGroup.GLUTES]: 1.0,
    [MuscleGroup.HAMSTRINGS]: 0.5,
  },
  'Barbell good morning': {
    [MuscleGroup.LOWER_BACK]: 1.0,
    [MuscleGroup.HAMSTRINGS]: 0.5,
    [MuscleGroup.GLUTES]: 0.5,
  },
};

export interface MuscleCreditRowInput {
  exerciseId: string;
  muscleGroup: MuscleGroup;
  creditFactor: number;
}

// Pure builder for idempotent ExerciseMuscleCredit rows from a user's exercises.
export function buildDefaultMuscleCreditRows(
  exercises: readonly { id: string; name: string }[],
): MuscleCreditRowInput[] {
  const rows: MuscleCreditRowInput[] = [];
  for (const exercise of exercises) {
    const credits = DEFAULT_COMPOUND_MUSCLE_CREDITS[exercise.name];
    if (!credits) continue;
    for (const [muscleGroup, creditFactor] of Object.entries(credits)) {
      if (creditFactor === undefined) continue;
      rows.push({
        exerciseId: exercise.id,
        muscleGroup: muscleGroup as MuscleGroup,
        creditFactor,
      });
    }
  }
  return rows;
}

type MuscleCreditClient = Pick<Prisma.TransactionClient, 'exercise' | 'exerciseMuscleCredit'>;

// Idempotently inserts default compound ExerciseMuscleCredit rows for a user's
// catalog exercises. Never overwrites existing customized rows (skipDuplicates).
export async function seedDefaultMuscleCredits(
  client: MuscleCreditClient,
  userId: string,
): Promise<number> {
  const names = Object.keys(DEFAULT_COMPOUND_MUSCLE_CREDITS);
  const exercises = await client.exercise.findMany({
    where: { userId, name: { in: names } },
    select: { id: true, name: true },
  });
  const rows = buildDefaultMuscleCreditRows(exercises);
  if (rows.length === 0) return 0;
  const created = await client.exerciseMuscleCredit.createMany({
    data: rows,
    skipDuplicates: true,
  });
  return created.count;
}
