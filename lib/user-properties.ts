import { recordBodyweightEntry } from '@/lib/bodyweight-record';
import { db } from '@/lib/db';
import type { DbClient } from '@/lib/db-transaction';
import type {
  DistanceUnitPreference,
  EffortScale,
  Sex,
  WeightUnit,
} from '@/lib/prisma-client';

// User-specific profile properties writable by external agents.
export interface UserPropertiesUpdate {
  currentWeightKg?: number;
  timezone?: string;
  heightCm?: number;
  sex?: Sex;
  unit?: WeightUnit;
  effortScale?: EffortScale;
  distanceUnit?: DistanceUnitPreference | null;
}

export interface UpdatedUserProperty {
  currentWeightKg?: number;
  // User.bodyweight before this update (null when it was never set), so the
  // agent can report the change, like update_gym_free_weights does.
  previousWeightKg?: number | null;
  entry?: {
    id: string;
    weightKg: number;
    measuredAt: Date;
  };
  profile?: {
    timezone: string;
    heightCm: number | null;
    sex: Sex | null;
    unit: WeightUnit;
    effortScale: EffortScale;
    distanceUnit: DistanceUnitPreference | null;
  };
}

export async function updateUserProperties(
  userId: string,
  update: UserPropertiesUpdate,
  client: DbClient = db,
): Promise<UpdatedUserProperty> {
  const hasWeight = update.currentWeightKg !== undefined;
  const profileData: {
    timezone?: string;
    heightCm?: number;
    sex?: Sex;
    unit?: WeightUnit;
    effortScale?: EffortScale;
    distanceUnit?: DistanceUnitPreference | null;
  } = {};

  if (update.timezone !== undefined) profileData.timezone = update.timezone;
  if (update.heightCm !== undefined) profileData.heightCm = update.heightCm;
  if (update.sex !== undefined) profileData.sex = update.sex;
  if (update.unit !== undefined) profileData.unit = update.unit;
  if (update.effortScale !== undefined) profileData.effortScale = update.effortScale;
  if (update.distanceUnit !== undefined) profileData.distanceUnit = update.distanceUnit;

  const hasProfile = Object.keys(profileData).length > 0;
  if (!hasWeight && !hasProfile) {
    throw new Error(
      'Provide at least one property to update: currentWeightKg, timezone, heightCm, sex, unit, effortScale, or distanceUnit.',
    );
  }

  const out: UpdatedUserProperty = {};

  if (hasWeight) {
    const { entry, previousBodyweightKg } = await recordBodyweightEntry(
      userId,
      { weightKg: update.currentWeightKg! },
      client,
    );
    out.currentWeightKg = entry.weightKg;
    out.previousWeightKg = previousBodyweightKg;
    out.entry = {
      id: entry.id,
      weightKg: entry.weightKg,
      measuredAt: entry.measuredAt,
    };
  }

  if (hasProfile) {
    const updated = await client.user.update({
      where: { id: userId },
      data: profileData,
      select: {
        timezone: true,
        heightCm: true,
        sex: true,
        unit: true,
        effortScale: true,
        distanceUnit: true,
      },
    });
    out.profile = updated;
  }

  return out;
}
