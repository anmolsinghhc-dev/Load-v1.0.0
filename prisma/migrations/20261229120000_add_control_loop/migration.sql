-- CreateEnum
CREATE TYPE "WearableIngestMode" AS ENUM ('MUSE_ORCHESTRATED', 'DIRECT_PROVIDER_SYNC');

-- CreateEnum
CREATE TYPE "DataSource" AS ENUM ('MUSE_MCP', 'DIRECT_GOOGLE_HEALTH', 'MANUAL_UI', 'IMPORT_FILE');

-- CreateEnum
CREATE TYPE "GoalType" AS ENUM ('CUT', 'LEAN_BULK', 'RECOMP', 'STRENGTH', 'HYBRID', 'MAINTENANCE');

-- CreateEnum
CREATE TYPE "GoalStatus" AS ENUM ('DRAFT', 'ACTIVE', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "PhaseType" AS ENUM ('CUT', 'MAINTENANCE', 'LEAN_BULK', 'RECOMP', 'DELOAD', 'PEAK', 'TRANSITION');

-- CreateEnum
CREATE TYPE "PhaseStatus" AS ENUM ('PLANNED', 'ACTIVE', 'COMPLETED', 'ABORTED');

-- CreateEnum
CREATE TYPE "DayContextType" AS ENUM ('ILLNESS', 'TRAVEL', 'DELOAD', 'INJURY', 'REFEED', 'ANOMALY');

-- CreateEnum
CREATE TYPE "MeasurementState" AS ENUM ('COLD_RELAXED', 'COLD_FLEXED', 'PUMPED_FLEXED');

-- CreateEnum
CREATE TYPE "WaistKind" AS ENUM ('NAVEL', 'NARROWEST');

-- CreateEnum
CREATE TYPE "RollupCadence" AS ENUM ('WEEKLY', 'BIWEEKLY', 'PHASE_SUMMARY');

-- CreateEnum
CREATE TYPE "InlineStatus" AS ENUM ('INSUFFICIENT_DATA', 'UNDER_RECOVERED', 'COMPLIANCE_GAP', 'OFF_TRACK', 'PHASE_STALLED', 'DRIFTING', 'ON_TRACK');

-- CreateEnum
CREATE TYPE "AdjustmentCategory" AS ENUM ('NUTRITION_TARGET', 'TRAINING_VOLUME', 'TRAINING_PROGRAM', 'CARDIO_STEPS', 'RECOVERY_INTERVENTION', 'DELOAD_TRIGGER', 'PHASE_TRANSITION', 'META_POLICY_UPDATE');

-- CreateEnum
CREATE TYPE "AdjustmentStatus" AS ENUM ('COMMITTED', 'REVERTED');

-- CreateEnum
CREATE TYPE "WearableProvider" AS ENUM ('GOOGLE_HEALTH_V4');

-- CreateEnum
CREATE TYPE "ConnectionStatus" AS ENUM ('DISCONNECTED', 'CONNECTED', 'TOKEN_EXPIRED', 'ERROR');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "timezone" TEXT NOT NULL DEFAULT 'UTC',
ADD COLUMN     "wearableIngestMode" "WearableIngestMode" NOT NULL DEFAULT 'MUSE_ORCHESTRATED';

-- AlterTable
ALTER TABLE "BodyweightEntry" ADD COLUMN     "fasted" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "localDate" DATE,
ADD COLUMN     "scaleBodyFatPct" DOUBLE PRECISION,
ADD COLUMN     "source" "DataSource" NOT NULL DEFAULT 'MANUAL_UI';

-- AlterTable
ALTER TABLE "BodyMeasurement" ADD COLUMN     "localDate" DATE,
ADD COLUMN     "measurementState" "MeasurementState",
ADD COLUMN     "source" "DataSource" NOT NULL DEFAULT 'MANUAL_UI',
ADD COLUMN     "waistKind" "WaistKind";

-- CreateTable
CREATE TABLE "ExerciseMuscleCredit" (
    "id" TEXT NOT NULL,
    "exerciseId" TEXT NOT NULL,
    "muscleGroup" "MuscleGroup" NOT NULL,
    "creditFactor" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExerciseMuscleCredit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Goal" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "goalType" "GoalType" NOT NULL,
    "description" TEXT,
    "startDate" DATE NOT NULL,
    "targetEndDate" DATE,
    "startWeightKg" DOUBLE PRECISION,
    "targetWeightKg" DOUBLE PRECISION,
    "startBfPct" DOUBLE PRECISION,
    "targetBfPct" DOUBLE PRECISION,
    "priorityMusclesJson" JSONB,
    "status" "GoalStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Goal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Phase" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phaseType" "PhaseType" NOT NULL,
    "sequenceOrder" INTEGER NOT NULL,
    "startDate" DATE NOT NULL,
    "plannedEndDate" DATE NOT NULL,
    "actualEndDate" DATE,
    "linkedProgramId" TEXT,
    "exitCriteriaJson" JSONB NOT NULL,
    "notes" TEXT,
    "status" "PhaseStatus" NOT NULL DEFAULT 'PLANNED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Phase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhaseTarget" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "phaseId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "supersededAt" TIMESTAMP(3),
    "dailyKcalTarget" INTEGER NOT NULL,
    "proteinTargetG" INTEGER NOT NULL,
    "carbsTargetG" INTEGER NOT NULL,
    "fatTargetG" INTEGER NOT NULL,
    "fiberTargetG" INTEGER,
    "kcalTolerancePct" DOUBLE PRECISION NOT NULL DEFAULT 5.0,
    "proteinFloorPct" DOUBLE PRECISION NOT NULL DEFAULT 92.0,
    "weeklyKcalBudget" INTEGER,
    "weeklySessionsTarget" INTEGER NOT NULL,
    "muscleVolumeTargetsJson" JSONB NOT NULL,
    "muscleFreqTargetsJson" JSONB,
    "dailyStepsTarget" INTEGER NOT NULL,
    "weeklyCardioMinsTarget" INTEGER NOT NULL DEFAULT 0,
    "minSleepHours" DOUBLE PRECISION,
    "targetSleepHours" DOUBLE PRECISION,
    "hrvFloorPctOfBaseline" DOUBLE PRECISION,
    "rhrMaxDeltaAboveBaseline" DOUBLE PRECISION,
    "targetWeeklyWeightDeltaKg" DOUBLE PRECISION NOT NULL,
    "weightDeltaToleranceKg" DOUBLE PRECISION NOT NULL DEFAULT 0.15,
    "targetWeeklyBfDeltaPct" DOUBLE PRECISION,
    "changeReason" TEXT,
    "createdBySource" "DataSource" NOT NULL DEFAULT 'MUSE_MCP',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhaseTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NutritionLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "calories" INTEGER NOT NULL,
    "proteinG" DOUBLE PRECISION NOT NULL,
    "carbsG" DOUBLE PRECISION NOT NULL,
    "fatG" DOUBLE PRECISION NOT NULL,
    "fiberG" DOUBLE PRECISION,
    "waterMl" INTEGER,
    "mealCount" INTEGER,
    "isCompleteDay" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "source" "DataSource" NOT NULL DEFAULT 'MUSE_MCP',
    "lastPayloadHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NutritionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BiometricRecoveryLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "sleepDurationMins" INTEGER,
    "timeInBedMins" INTEGER,
    "sleepEfficiencyPct" DOUBLE PRECISION,
    "deepSleepMins" INTEGER,
    "remSleepMins" INTEGER,
    "lightSleepMins" INTEGER,
    "awakeMins" INTEGER,
    "sleepStartAt" TIMESTAMP(3),
    "sleepEndAt" TIMESTAMP(3),
    "hrvRmssdMs" DOUBLE PRECISION,
    "restingHrBpm" DOUBLE PRECISION,
    "respiratoryRate" DOUBLE PRECISION,
    "spo2Pct" DOUBLE PRECISION,
    "skinTempDeltaC" DOUBLE PRECISION,
    "readinessScore" DOUBLE PRECISION,
    "manualLockedFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "source" "DataSource" NOT NULL DEFAULT 'MUSE_MCP',
    "lastPayloadHash" TEXT,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BiometricRecoveryLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubjectiveCheckIn" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "energyScore" INTEGER,
    "sorenessScore" INTEGER,
    "stressScore" INTEGER,
    "sleepQuality" INTEGER,
    "jointPainNotes" TEXT,
    "notes" TEXT,
    "source" "DataSource" NOT NULL DEFAULT 'MUSE_MCP',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubjectiveCheckIn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyActivityLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "steps" INTEGER,
    "distanceM" INTEGER,
    "activeCalories" INTEGER,
    "totalCaloriesBurned" INTEGER,
    "zone2Mins" INTEGER,
    "hiitMins" INTEGER,
    "moderateActiveMins" INTEGER,
    "vigorousActiveMins" INTEGER,
    "wearableWorkoutsJson" JSONB,
    "manualLockedFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "source" "DataSource" NOT NULL DEFAULT 'MUSE_MCP',
    "lastPayloadHash" TEXT,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DayContextTag" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "tag" "DayContextType" NOT NULL,
    "excludeFromTdee" BOOLEAN NOT NULL DEFAULT true,
    "excludeFromBaseline" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "source" "DataSource" NOT NULL DEFAULT 'MUSE_MCP',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DayContextTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PeriodRollup" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "phaseId" TEXT,
    "cadence" "RollupCadence" NOT NULL,
    "windowStart" DATE NOT NULL,
    "windowEnd" DATE NOT NULL,
    "inlineStatus" "InlineStatus" NOT NULL,
    "phaseExitReady" BOOLEAN NOT NULL DEFAULT false,
    "flagsJson" JSONB NOT NULL,
    "metricsJson" JSONB NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PeriodRollup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MetaRulePolicy" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "rulesJson" JSONB NOT NULL,
    "systemGuidance" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MetaRulePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdjustmentLedger" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "phaseId" TEXT,
    "correlationId" TEXT,
    "category" "AdjustmentCategory" NOT NULL,
    "status" "AdjustmentStatus" NOT NULL DEFAULT 'COMMITTED',
    "triggerAuditSnapshotId" TEXT,
    "summary" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "beforeStateJson" JSONB NOT NULL,
    "afterStateJson" JSONB NOT NULL,
    "diffJson" JSONB NOT NULL,
    "revertedById" TEXT,
    "createdBySource" "DataSource" NOT NULL DEFAULT 'MUSE_MCP',
    "mcpTokenId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdjustmentLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "McpCommitReceipt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "previewTokenHash" TEXT NOT NULL,
    "toolName" TEXT NOT NULL,
    "resultJson" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "McpCommitReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WearableConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "WearableProvider" NOT NULL,
    "status" "ConnectionStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "scopesJson" JSONB,
    "lastSyncedDate" DATE,
    "lastSyncAttemptAt" TIMESTAMP(3),
    "lastSyncSuccessAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WearableConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExerciseMuscleCredit_muscleGroup_idx" ON "ExerciseMuscleCredit"("muscleGroup");

-- CreateIndex
CREATE UNIQUE INDEX "ExerciseMuscleCredit_exerciseId_muscleGroup_key" ON "ExerciseMuscleCredit"("exerciseId", "muscleGroup");

-- CreateIndex
CREATE INDEX "Goal_userId_status_idx" ON "Goal"("userId", "status");

-- CreateIndex
CREATE INDEX "Phase_userId_status_idx" ON "Phase"("userId", "status");

-- CreateIndex
CREATE INDEX "Phase_userId_startDate_plannedEndDate_idx" ON "Phase"("userId", "startDate", "plannedEndDate");

-- CreateIndex
CREATE UNIQUE INDEX "Phase_goalId_sequenceOrder_key" ON "Phase"("goalId", "sequenceOrder");

-- CreateIndex
CREATE INDEX "PhaseTarget_userId_phaseId_effectiveFrom_effectiveTo_idx" ON "PhaseTarget"("userId", "phaseId", "effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE UNIQUE INDEX "PhaseTarget_phaseId_version_key" ON "PhaseTarget"("phaseId", "version");

-- CreateIndex
CREATE INDEX "NutritionLog_userId_date_idx" ON "NutritionLog"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "NutritionLog_userId_date_key" ON "NutritionLog"("userId", "date");

-- CreateIndex
CREATE INDEX "BiometricRecoveryLog_userId_date_idx" ON "BiometricRecoveryLog"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "BiometricRecoveryLog_userId_date_key" ON "BiometricRecoveryLog"("userId", "date");

-- CreateIndex
CREATE INDEX "SubjectiveCheckIn_userId_date_idx" ON "SubjectiveCheckIn"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "SubjectiveCheckIn_userId_date_key" ON "SubjectiveCheckIn"("userId", "date");

-- CreateIndex
CREATE INDEX "DailyActivityLog_userId_date_idx" ON "DailyActivityLog"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "DailyActivityLog_userId_date_key" ON "DailyActivityLog"("userId", "date");

-- CreateIndex
CREATE INDEX "DayContextTag_userId_date_idx" ON "DayContextTag"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "DayContextTag_userId_date_tag_key" ON "DayContextTag"("userId", "date", "tag");

-- CreateIndex
CREATE INDEX "PeriodRollup_userId_phaseId_windowEnd_idx" ON "PeriodRollup"("userId", "phaseId", "windowEnd");

-- CreateIndex
CREATE UNIQUE INDEX "PeriodRollup_userId_cadence_windowStart_windowEnd_key" ON "PeriodRollup"("userId", "cadence", "windowStart", "windowEnd");

-- CreateIndex
CREATE INDEX "MetaRulePolicy_userId_isActive_idx" ON "MetaRulePolicy"("userId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "MetaRulePolicy_userId_version_key" ON "MetaRulePolicy"("userId", "version");

-- CreateIndex
CREATE INDEX "AdjustmentLedger_userId_phaseId_createdAt_idx" ON "AdjustmentLedger"("userId", "phaseId", "createdAt");

-- CreateIndex
CREATE INDEX "AdjustmentLedger_userId_correlationId_idx" ON "AdjustmentLedger"("userId", "correlationId");

-- CreateIndex
CREATE INDEX "McpCommitReceipt_expiresAt_idx" ON "McpCommitReceipt"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "McpCommitReceipt_userId_previewTokenHash_key" ON "McpCommitReceipt"("userId", "previewTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "WearableConnection_userId_provider_key" ON "WearableConnection"("userId", "provider");

-- CreateIndex
CREATE INDEX "BodyweightEntry_userId_localDate_idx" ON "BodyweightEntry"("userId", "localDate");

-- CreateIndex
CREATE INDEX "BodyMeasurement_userId_localDate_measurementState_idx" ON "BodyMeasurement"("userId", "localDate", "measurementState");

-- AddForeignKey
ALTER TABLE "ExerciseMuscleCredit" ADD CONSTRAINT "ExerciseMuscleCredit_exerciseId_fkey" FOREIGN KEY ("exerciseId") REFERENCES "Exercise"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goal" ADD CONSTRAINT "Goal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Phase" ADD CONSTRAINT "Phase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Phase" ADD CONSTRAINT "Phase_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Phase" ADD CONSTRAINT "Phase_linkedProgramId_fkey" FOREIGN KEY ("linkedProgramId") REFERENCES "Program"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhaseTarget" ADD CONSTRAINT "PhaseTarget_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhaseTarget" ADD CONSTRAINT "PhaseTarget_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "Phase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NutritionLog" ADD CONSTRAINT "NutritionLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiometricRecoveryLog" ADD CONSTRAINT "BiometricRecoveryLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubjectiveCheckIn" ADD CONSTRAINT "SubjectiveCheckIn_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyActivityLog" ADD CONSTRAINT "DailyActivityLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DayContextTag" ADD CONSTRAINT "DayContextTag_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PeriodRollup" ADD CONSTRAINT "PeriodRollup_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PeriodRollup" ADD CONSTRAINT "PeriodRollup_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "Phase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MetaRulePolicy" ADD CONSTRAINT "MetaRulePolicy_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdjustmentLedger" ADD CONSTRAINT "AdjustmentLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdjustmentLedger" ADD CONSTRAINT "AdjustmentLedger_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "Phase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "McpCommitReceipt" ADD CONSTRAINT "McpCommitReceipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WearableConnection" ADD CONSTRAINT "WearableConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ===========================================================================
-- Mandatory raw SQL constraints (PRD section 4.3)
-- ===========================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1. Range validity CHECK constraints
ALTER TABLE "Phase"
  ADD CONSTRAINT "Phase_valid_planned_dates"
    CHECK ("plannedEndDate" >= "startDate"),
  ADD CONSTRAINT "Phase_valid_actual_dates"
    CHECK ("actualEndDate" IS NULL OR "actualEndDate" >= "startDate");

ALTER TABLE "PhaseTarget"
  ADD CONSTRAINT "PhaseTarget_valid_interval"
    CHECK ("effectiveTo" IS NULL OR "effectiveTo" > "effectiveFrom");

ALTER TABLE "ExerciseMuscleCredit"
  ADD CONSTRAINT "ExerciseMuscleCredit_valid_factor"
    CHECK ("creditFactor" > 0 AND "creditFactor" <= 1.0);

-- 2. At most one ACTIVE Goal and one ACTIVE Phase per user
CREATE UNIQUE INDEX "Goal_one_active_per_user"
  ON "Goal" ("userId")
  WHERE "status" = 'ACTIVE';

CREATE UNIQUE INDEX "Phase_one_active_per_user"
  ON "Phase" ("userId")
  WHERE "status" = 'ACTIVE';

-- 3. Non-overlapping date ranges for ACTIVE / COMPLETED phases per user
ALTER TABLE "Phase"
  ADD CONSTRAINT "Phase_no_overlapping_dates"
  EXCLUDE USING gist (
    "userId" WITH =,
    daterange("startDate", COALESCE("actualEndDate", "plannedEndDate") + 1, '[)') WITH &&
  )
  WHERE ("status" IN ('ACTIVE', 'COMPLETED'));

-- 4. Non-overlapping half-open intervals [effectiveFrom, effectiveTo) for non-superseded PhaseTargets
ALTER TABLE "PhaseTarget"
  ADD CONSTRAINT "PhaseTarget_no_overlapping_intervals"
  EXCLUDE USING gist (
    "phaseId" WITH =,
    daterange("effectiveFrom", "effectiveTo", '[)') WITH &&
  )
  WHERE ("supersededAt" IS NULL);

-- 5. Idempotent ExerciseMuscleCredit backfill for existing users' catalog exercises
INSERT INTO "ExerciseMuscleCredit" ("id", "exerciseId", "muscleGroup", "creditFactor")
SELECT
  'emc_' || md5(e."id" || ':' || v."muscleGroup"),
  e."id",
  v."muscleGroup"::"MuscleGroup",
  v."creditFactor"
FROM "Exercise" AS e
JOIN (
  VALUES
    ('Barbell bench press', 'CHEST', 1.0::double precision),
    ('Barbell bench press', 'SHOULDERS_FRONT', 0.5::double precision),
    ('Barbell bench press', 'TRICEPS', 0.5::double precision),
    ('Incline dumbbell press (30 deg)', 'CHEST', 1.0::double precision),
    ('Incline dumbbell press (30 deg)', 'SHOULDERS_FRONT', 0.5::double precision),
    ('Incline dumbbell press (30 deg)', 'TRICEPS', 0.5::double precision),
    ('Flat dumbbell bench press', 'CHEST', 1.0::double precision),
    ('Flat dumbbell bench press', 'SHOULDERS_FRONT', 0.5::double precision),
    ('Flat dumbbell bench press', 'TRICEPS', 0.5::double precision),
    ('Machine chest press', 'CHEST', 1.0::double precision),
    ('Machine chest press', 'SHOULDERS_FRONT', 0.5::double precision),
    ('Machine chest press', 'TRICEPS', 0.5::double precision),
    ('Close-grip bench press', 'TRICEPS', 1.0::double precision),
    ('Close-grip bench press', 'CHEST', 0.5::double precision),
    ('Close-grip bench press', 'SHOULDERS_FRONT', 0.5::double precision),
    ('Machine dips or parallel bars', 'TRICEPS', 1.0::double precision),
    ('Machine dips or parallel bars', 'CHEST', 0.5::double precision),
    ('Machine dips or parallel bars', 'SHOULDERS_FRONT', 0.5::double precision),
    ('Pronated pull-ups (weighted if possible)', 'BACK_WIDTH', 1.0::double precision),
    ('Pronated pull-ups (weighted if possible)', 'BICEPS', 0.5::double precision),
    ('Pronated pull-ups (weighted if possible)', 'SHOULDERS_REAR', 0.33::double precision),
    ('Lat pulldown (wide grip)', 'BACK_WIDTH', 1.0::double precision),
    ('Lat pulldown (wide grip)', 'BICEPS', 0.5::double precision),
    ('Neutral-grip lat pulldown', 'BACK_WIDTH', 1.0::double precision),
    ('Neutral-grip lat pulldown', 'BICEPS', 0.5::double precision),
    ('Bent-over barbell row', 'BACK_THICKNESS', 1.0::double precision),
    ('Bent-over barbell row', 'BACK_WIDTH', 0.5::double precision),
    ('Bent-over barbell row', 'BICEPS', 0.5::double precision),
    ('Bent-over barbell row', 'LOWER_BACK', 0.5::double precision),
    ('Seated cable row (close handles)', 'BACK_THICKNESS', 1.0::double precision),
    ('Seated cable row (close handles)', 'BACK_WIDTH', 0.5::double precision),
    ('Seated cable row (close handles)', 'BICEPS', 0.5::double precision),
    ('Chest-supported machine row', 'BACK_THICKNESS', 1.0::double precision),
    ('Chest-supported machine row', 'SHOULDERS_REAR', 0.5::double precision),
    ('Chest-supported machine row', 'BICEPS', 0.5::double precision),
    ('Single-arm dumbbell row', 'BACK_THICKNESS', 1.0::double precision),
    ('Single-arm dumbbell row', 'BACK_WIDTH', 0.5::double precision),
    ('Single-arm dumbbell row', 'BICEPS', 0.5::double precision),
    ('Seated dumbbell overhead press', 'SHOULDERS_FRONT', 1.0::double precision),
    ('Seated dumbbell overhead press', 'SHOULDERS_LATERAL', 0.5::double precision),
    ('Seated dumbbell overhead press', 'TRICEPS', 0.5::double precision),
    ('Standing barbell overhead press', 'SHOULDERS_FRONT', 1.0::double precision),
    ('Standing barbell overhead press', 'SHOULDERS_LATERAL', 0.5::double precision),
    ('Standing barbell overhead press', 'TRICEPS', 0.5::double precision),
    ('Machine squat (or Hack squat)', 'QUADS', 1.0::double precision),
    ('Machine squat (or Hack squat)', 'GLUTES', 0.5::double precision),
    ('Leg press (45 deg)', 'QUADS', 1.0::double precision),
    ('Leg press (45 deg)', 'GLUTES', 0.5::double precision),
    ('Goblet squat', 'QUADS', 1.0::double precision),
    ('Goblet squat', 'GLUTES', 0.5::double precision),
    ('Walking lunges with dumbbells', 'QUADS', 1.0::double precision),
    ('Walking lunges with dumbbells', 'GLUTES', 0.5::double precision),
    ('Walking lunges with dumbbells', 'HAMSTRINGS', 0.33::double precision),
    ('Bulgarian split squat', 'QUADS', 1.0::double precision),
    ('Bulgarian split squat', 'GLUTES', 0.5::double precision),
    ('Bulgarian split squat', 'HAMSTRINGS', 0.33::double precision),
    ('Dumbbell Romanian Deadlift', 'HAMSTRINGS', 1.0::double precision),
    ('Dumbbell Romanian Deadlift', 'GLUTES', 0.5::double precision),
    ('Dumbbell Romanian Deadlift', 'LOWER_BACK', 0.5::double precision),
    ('Barbell hip thrust (or machine)', 'GLUTES', 1.0::double precision),
    ('Barbell hip thrust (or machine)', 'HAMSTRINGS', 0.5::double precision),
    ('Barbell good morning', 'LOWER_BACK', 1.0::double precision),
    ('Barbell good morning', 'HAMSTRINGS', 0.5::double precision),
    ('Barbell good morning', 'GLUTES', 0.5::double precision)
) AS v("name", "muscleGroup", "creditFactor")
  ON e."name" = v."name"
ON CONFLICT ("exerciseId", "muscleGroup") DO NOTHING;
