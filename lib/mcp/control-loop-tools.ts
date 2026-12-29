import { createHash } from 'node:crypto';
import {
  AdjustmentCategory,
  AdjustmentStatus,
  BodyMeasurementSite,
  DataSource,
  GoalStatus,
  MeasurementState,
  type MuscleGroup,
  PhaseStatus,
  PhaseType,
  Prisma,
  RollupCadence,
  WaistKind,
} from '@/lib/prisma-client';
import { ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { mutateBodyweightHistory } from '@/lib/bodyweight-record';
import {
  addLocalDays,
  endOfLocalDayUtc,
  enumerateLocalDates,
  localDateDiffDays,
  localDateToUtcDate,
  toLocalDateString,
  userLocalToday,
  utcDateToLocalDateString,
} from '@/lib/control-loop/dates';
import {
  computeAsymmetryAlerts,
  computeNavyBodyFatPct,
  computeTissueMass,
  computeWeightTrend,
  resolveReferenceWeightForDate,
} from '@/lib/control-loop/body-math';
import {
  parsePolicyRulesOrDefault,
  runInlineAudit,
  sliceAuditByPillar,
} from '@/lib/control-loop/inline-audit';
import {
  computeNutritionPayloadHash,
  ingestRecoveryAndActivityBatch,
} from '@/lib/wearables/ingest';
import {
  assertNotBeyondTomorrow,
  type AuditPillar,
  type BodyCompEntryInput,
  CONTROL_LOOP_SCHEMA_VERSION,
  type DayContextTagInput,
  type MetaGovernanceMutationInput,
  type MetaPolicyRules,
  muscleVolumeTargetsJsonSchema,
  type MuscleSizesEntryInput,
  type NutritionEntryInput,
  type PhaseTargetInput,
  type PhaseTargetPatchInput,
  type PhaseWithInitialTargetInput,
  type RecoveryAndActivityEntryInput,
  STARTER_META_POLICY_RULES,
  type WeighInEntryInput,
} from '@/lib/schemas/control-loop';
import { addPreviewRows, type PreviewSnapshot } from '@/lib/mcp/write-preview';

export const MCP_COMMIT_RECEIPT_TTL_MS = 24 * 60 * 60_000;
export const MCP_COMMIT_RECEIPT_SWEEP_INTERVAL_MS = 60 * 60_000;

let lastReceiptSweptAt: number | undefined;

export function hashPreviewToken(previewToken: string): string {
  return createHash('sha256').update(previewToken).digest('hex');
}

export async function sweepExpiredMcpCommitReceipts(
  now: Date = new Date(),
): Promise<{ deleted: number }> {
  const { count } = await db.mcpCommitReceipt.deleteMany({
    where: { expiresAt: { lt: now } },
  });
  return { deleted: count };
}

export async function maybeSweepExpiredCommitReceipts(nowMs: number = Date.now()): Promise<void> {
  if (
    lastReceiptSweptAt !== undefined &&
    nowMs - lastReceiptSweptAt < MCP_COMMIT_RECEIPT_SWEEP_INTERVAL_MS
  ) {
    return;
  }
  lastReceiptSweptAt = nowMs;
  try {
    await sweepExpiredMcpCommitReceipts(new Date(nowMs));
  } catch (err) {
    console.error(
      '[mcp] commit receipt sweep failed:',
      err instanceof Error ? err.name : 'unknown',
    );
  }
}

export function resetCommitReceiptSweepThrottle(): void {
  lastReceiptSweptAt = undefined;
}

export async function getActivePolicyOrDefault(
  tx: Pick<Prisma.TransactionClient, 'metaRulePolicy'>,
  userId: string,
): Promise<{
  id: string | null;
  version: number;
  name: string;
  systemGuidance: string | null;
  rules: MetaPolicyRules;
}> {
  const row = await tx.metaRulePolicy.findFirst({
    where: { userId, isActive: true },
    orderBy: { version: 'desc' },
  });
  if (!row) {
    return {
      id: null,
      version: 0,
      name: 'Starter Control-Loop Policy',
      systemGuidance: null,
      rules: STARTER_META_POLICY_RULES,
    };
  }
  return {
    id: row.id,
    version: row.version,
    name: row.name,
    systemGuidance: row.systemGuidance,
    rules: parsePolicyRulesOrDefault(row.rulesJson),
  };
}

function envelopeState(state: unknown): Prisma.InputJsonValue {
  return { schemaVersion: CONTROL_LOOP_SCHEMA_VERSION, state } as Prisma.InputJsonValue;
}

function envelopeDiff(diff: unknown): Prisma.InputJsonValue {
  return { schemaVersion: CONTROL_LOOP_SCHEMA_VERSION, diff } as Prisma.InputJsonValue;
}

function toTargetCreateData(
  userId: string,
  phaseId: string,
  version: number,
  effectiveFromStr: string,
  input: PhaseTargetInput,
  source: DataSource = DataSource.MUSE_MCP,
): Prisma.PhaseTargetUncheckedCreateInput {
  return {
    userId,
    phaseId,
    version,
    effectiveFrom: localDateToUtcDate(effectiveFromStr),
    effectiveTo: null,
    dailyKcalTarget: input.dailyKcalTarget,
    proteinTargetG: input.proteinTargetG,
    carbsTargetG: input.carbsTargetG,
    fatTargetG: input.fatTargetG,
    fiberTargetG: input.fiberTargetG ?? null,
    kcalTolerancePct: input.kcalTolerancePct,
    proteinFloorPct: input.proteinFloorPct,
    weeklyKcalBudget: input.weeklyKcalBudget ?? null,
    weeklySessionsTarget: input.weeklySessionsTarget,
    muscleVolumeTargetsJson: {
      schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
      targets: input.muscleVolumeTargets,
    } as unknown as Prisma.InputJsonValue,
    muscleFreqTargetsJson:
      input.muscleFreqTargets === null || input.muscleFreqTargets === undefined
        ? Prisma.DbNull
        : ({
            schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
            targets: input.muscleFreqTargets,
          } as unknown as Prisma.InputJsonValue),
    dailyStepsTarget: input.dailyStepsTarget,
    weeklyCardioMinsTarget: input.weeklyCardioMinsTarget,
    minSleepHours: input.minSleepHours ?? null,
    targetSleepHours: input.targetSleepHours ?? null,
    hrvFloorPctOfBaseline: input.hrvFloorPctOfBaseline ?? null,
    rhrMaxDeltaAboveBaseline: input.rhrMaxDeltaAboveBaseline ?? null,
    targetWeeklyWeightDeltaKg: input.targetWeeklyWeightDeltaKg,
    weightDeltaToleranceKg: input.weightDeltaToleranceKg,
    targetWeeklyBfDeltaPct: input.targetWeeklyBfDeltaPct ?? null,
    changeReason: input.changeReason ?? null,
    createdBySource: source,
  };
}

function serializeTargetRow(row: {
  id: string;
  phaseId: string;
  version: number;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  supersededAt: Date | null;
  dailyKcalTarget: number;
  proteinTargetG: number;
  carbsTargetG: number;
  fatTargetG: number;
  fiberTargetG: number | null;
  kcalTolerancePct: number;
  proteinFloorPct: number;
  weeklyKcalBudget: number | null;
  weeklySessionsTarget: number;
  muscleVolumeTargetsJson: unknown;
  muscleFreqTargetsJson: unknown;
  dailyStepsTarget: number;
  weeklyCardioMinsTarget: number;
  minSleepHours: number | null;
  targetSleepHours: number | null;
  hrvFloorPctOfBaseline: number | null;
  rhrMaxDeltaAboveBaseline: number | null;
  targetWeeklyWeightDeltaKg: number;
  weightDeltaToleranceKg: number;
  targetWeeklyBfDeltaPct: number | null;
  changeReason: string | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    phaseId: row.phaseId,
    version: row.version,
    effectiveFrom: utcDateToLocalDateString(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? utcDateToLocalDateString(row.effectiveTo) : null,
    supersededAt: row.supersededAt ? row.supersededAt.toISOString() : null,
    dailyKcalTarget: row.dailyKcalTarget,
    proteinTargetG: row.proteinTargetG,
    carbsTargetG: row.carbsTargetG,
    fatTargetG: row.fatTargetG,
    fiberTargetG: row.fiberTargetG,
    kcalTolerancePct: row.kcalTolerancePct,
    proteinFloorPct: row.proteinFloorPct,
    weeklyKcalBudget: row.weeklyKcalBudget,
    weeklySessionsTarget: row.weeklySessionsTarget,
    muscleVolumeTargetsJson: row.muscleVolumeTargetsJson,
    muscleFreqTargetsJson: row.muscleFreqTargetsJson,
    dailyStepsTarget: row.dailyStepsTarget,
    weeklyCardioMinsTarget: row.weeklyCardioMinsTarget,
    minSleepHours: row.minSleepHours,
    targetSleepHours: row.targetSleepHours,
    hrvFloorPctOfBaseline: row.hrvFloorPctOfBaseline,
    rhrMaxDeltaAboveBaseline: row.rhrMaxDeltaAboveBaseline,
    targetWeeklyWeightDeltaKg: row.targetWeeklyWeightDeltaKg,
    weightDeltaToleranceKg: row.weightDeltaToleranceKg,
    targetWeeklyBfDeltaPct: row.targetWeeklyBfDeltaPct,
    changeReason: row.changeReason,
    createdAt: row.createdAt.toISOString(),
  };
}

function classifyAdjustmentCategory(patch: PhaseTargetPatchInput): AdjustmentCategory {
  if (
    patch.dailyKcalTarget !== undefined ||
    patch.proteinTargetG !== undefined ||
    patch.carbsTargetG !== undefined ||
    patch.fatTargetG !== undefined ||
    patch.fiberTargetG !== undefined ||
    patch.kcalTolerancePct !== undefined ||
    patch.proteinFloorPct !== undefined ||
    patch.weeklyKcalBudget !== undefined
  ) {
    return AdjustmentCategory.NUTRITION_TARGET;
  }
  if (
    patch.muscleVolumeTargets !== undefined ||
    patch.muscleFreqTargets !== undefined ||
    patch.weeklySessionsTarget !== undefined
  ) {
    return AdjustmentCategory.TRAINING_VOLUME;
  }
  if (patch.dailyStepsTarget !== undefined || patch.weeklyCardioMinsTarget !== undefined) {
    return AdjustmentCategory.CARDIO_STEPS;
  }
  return AdjustmentCategory.RECOVERY_INTERVENTION;
}

// ---------------------------------------------------------------------------
// Deterministic Preview Captures (always include version/updatedAt/ledgerId
// so reverting and re-applying the same change yields a fresh previewToken)
// ---------------------------------------------------------------------------

export async function captureBlueprintState(
  tx: Prisma.TransactionClient,
  userId: string,
  snapshot: PreviewSnapshot = {},
): Promise<PreviewSnapshot> {
  const [goals, phases, targets, policies, latestLedger] = await Promise.all([
    tx.goal.findMany({
      where: { userId },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        name: true,
        goalType: true,
        status: true,
        targetWeightKg: true,
        updatedAt: true,
      },
    }),
    tx.phase.findMany({
      where: { userId },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        goalId: true,
        name: true,
        phaseType: true,
        sequenceOrder: true,
        startDate: true,
        plannedEndDate: true,
        actualEndDate: true,
        status: true,
        updatedAt: true,
      },
    }),
    tx.phaseTarget.findMany({
      where: { userId },
      orderBy: [{ phaseId: 'asc' }, { version: 'asc' }],
      select: {
        id: true,
        phaseId: true,
        version: true,
        effectiveFrom: true,
        effectiveTo: true,
        supersededAt: true,
        dailyKcalTarget: true,
        proteinTargetG: true,
        carbsTargetG: true,
        fatTargetG: true,
        weeklySessionsTarget: true,
        dailyStepsTarget: true,
        weeklyCardioMinsTarget: true,
        targetWeeklyWeightDeltaKg: true,
        weightDeltaToleranceKg: true,
      },
    }),
    tx.metaRulePolicy.findMany({
      where: { userId },
      orderBy: { version: 'asc' },
      select: { id: true, version: true, isActive: true, updatedAt: true },
    }),
    tx.adjustmentLedger.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 1,
      select: { id: true, status: true, revertedById: true, createdAt: true },
    }),
  ]);

  addPreviewRows(snapshot, 'goal', goals);
  addPreviewRows(snapshot, 'phase', phases);
  addPreviewRows(snapshot, 'phaseTarget', targets);
  addPreviewRows(snapshot, 'metaRulePolicy', policies);
  addPreviewRows(snapshot, 'latestAdjustment', latestLedger);
  return snapshot;
}

// ---------------------------------------------------------------------------
// Read Tools (#1, #9, #10, #11)
// ---------------------------------------------------------------------------

export async function getActiveBlueprint(
  userId: string,
  options: { includeCompletedPhases?: boolean; includeTargetHistory?: boolean } = {},
) {
  await maybeSweepExpiredCommitReceipts();
  const [user, goal, policy] = await Promise.all([
    db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { timezone: true, bodyweight: true, bodyweightGoalKg: true, deloadUntil: true },
    }),
    db.goal.findFirst({
      where: { userId, status: GoalStatus.ACTIVE },
      include: {
        phases: {
          orderBy: { sequenceOrder: 'asc' },
          where: options.includeCompletedPhases
            ? undefined
            : { status: { in: [PhaseStatus.PLANNED, PhaseStatus.ACTIVE] } },
          include: {
            linkedProgram: { select: { id: true, name: true, phase: true, isActive: true } },
            targets: {
              orderBy: { version: 'asc' },
              ...(options.includeTargetHistory ? {} : { where: { supersededAt: null } }),
            },
          },
        },
      },
    }),
    getActivePolicyOrDefault(db, userId),
  ]);

  if (!goal) {
    return {
      timezone: user.timezone,
      goal: null,
      phases: [],
      activePhase: null,
      activeTarget: null,
      policy,
    };
  }

  const phases = goal.phases.map((p) => {
    const activeTarget =
      p.targets.find((t) => t.supersededAt === null && t.effectiveTo === null) ??
      p.targets.filter((t) => t.supersededAt === null).slice(-1)[0] ??
      null;
    return {
      id: p.id,
      goalId: p.goalId,
      name: p.name,
      phaseType: p.phaseType,
      sequenceOrder: p.sequenceOrder,
      startDate: utcDateToLocalDateString(p.startDate),
      plannedEndDate: utcDateToLocalDateString(p.plannedEndDate),
      actualEndDate: p.actualEndDate ? utcDateToLocalDateString(p.actualEndDate) : null,
      status: p.status,
      linkedProgram: p.linkedProgram,
      exitCriteriaJson: p.exitCriteriaJson,
      notes: p.notes,
      activeTarget: activeTarget ? serializeTargetRow(activeTarget) : null,
      ...(options.includeTargetHistory
        ? { targetHistory: p.targets.map(serializeTargetRow) }
        : {}),
    };
  });

  const activePhase = phases.find((p) => p.status === PhaseStatus.ACTIVE) ?? null;

  return {
    timezone: user.timezone,
    bodyweightKg: user.bodyweight,
    bodyweightGoalKg: user.bodyweightGoalKg,
    deloadUntil: user.deloadUntil ? user.deloadUntil.toISOString() : null,
    goal: {
      id: goal.id,
      name: goal.name,
      goalType: goal.goalType,
      description: goal.description,
      startDate: utcDateToLocalDateString(goal.startDate),
      targetEndDate: goal.targetEndDate ? utcDateToLocalDateString(goal.targetEndDate) : null,
      startWeightKg: goal.startWeightKg,
      targetWeightKg: goal.targetWeightKg,
      startBfPct: goal.startBfPct,
      targetBfPct: goal.targetBfPct,
      priorityMusclesJson: goal.priorityMusclesJson,
      status: goal.status,
    },
    phases,
    activePhase,
    activeTarget: activePhase?.activeTarget ?? null,
    policy,
  };
}

export async function getWearableSyncStatus(
  userId: string,
  options: { lookbackDays?: number; now?: Date } = {},
) {
  const now = options.now ?? new Date();
  const lookbackDays = Math.max(1, Math.min(90, options.lookbackDays ?? 14));
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timezone: true, wearableIngestMode: true },
  });

  const endDateStr = userLocalToday(user.timezone, now);
  const startDateStr = addLocalDays(endDateStr, -(lookbackDays - 1));
  const startDate = localDateToUtcDate(startDateStr);
  const endDate = localDateToUtcDate(endDateStr);
  const expectedDates = enumerateLocalDates(startDateStr, endDateStr);

  const [biometrics, activity, connections] = await Promise.all([
    db.biometricRecoveryLog.findMany({
      where: { userId, date: { gte: startDate, lte: endDate } },
      select: { date: true, syncedAt: true, manualLockedFields: true },
      orderBy: { date: 'asc' },
    }),
    db.dailyActivityLog.findMany({
      where: { userId, date: { gte: startDate, lte: endDate } },
      select: { date: true, syncedAt: true, manualLockedFields: true },
      orderBy: { date: 'asc' },
    }),
    db.wearableConnection.findMany({
      where: { userId },
      select: {
        provider: true,
        status: true,
        lastSyncedDate: true,
        lastSyncAttemptAt: true,
        lastSyncSuccessAt: true,
        lastError: true,
      },
    }),
  ]);

  const bioDates = new Set(biometrics.map((b) => utcDateToLocalDateString(b.date)));
  const actDates = new Set(activity.map((a) => utcDateToLocalDateString(a.date)));

  const lastBioSync = biometrics.reduce<Date | null>(
    (acc, r) => (!acc || r.syncedAt > acc ? r.syncedAt : acc),
    null,
  );
  const lastActSync = activity.reduce<Date | null>(
    (acc, r) => (!acc || r.syncedAt > acc ? r.syncedAt : acc),
    null,
  );

  return {
    timezone: user.timezone,
    wearableIngestMode: user.wearableIngestMode,
    windowStart: startDateStr,
    windowEnd: endDateStr,
    lookbackDays,
    biometrics: {
      presentDays: bioDates.size,
      missingDates: expectedDates.filter((d) => !bioDates.has(d)),
      lastSyncedAt: lastBioSync ? lastBioSync.toISOString() : null,
      lockedDates: biometrics
        .filter((b) => b.manualLockedFields.length > 0)
        .map((b) => ({
          date: utcDateToLocalDateString(b.date),
          fields: b.manualLockedFields,
        })),
    },
    activity: {
      presentDays: actDates.size,
      missingDates: expectedDates.filter((d) => !actDates.has(d)),
      lastSyncedAt: lastActSync ? lastActSync.toISOString() : null,
      lockedDates: activity
        .filter((a) => a.manualLockedFields.length > 0)
        .map((a) => ({
          date: utcDateToLocalDateString(a.date),
          fields: a.manualLockedFields,
        })),
    },
    connections: connections.map((c) => ({
      provider: c.provider,
      status: c.status,
      lastSyncedDate: c.lastSyncedDate ? utcDateToLocalDateString(c.lastSyncedDate) : null,
      lastSyncAttemptAt: c.lastSyncAttemptAt ? c.lastSyncAttemptAt.toISOString() : null,
      lastSyncSuccessAt: c.lastSyncSuccessAt ? c.lastSyncSuccessAt.toISOString() : null,
      lastError: c.lastError,
    })),
  };
}

export async function getInlineAuditToolResult(
  userId: string,
  options: {
    windowDays?: number;
    phaseId?: string;
    pillar?: AuditPillar;
    persistRollup?: boolean;
    cadence?: RollupCadence;
  } = {},
) {
  await maybeSweepExpiredCommitReceipts();
  const audit = await runInlineAudit(userId, {
    windowDays: options.windowDays,
    phaseId: options.phaseId,
    persistRollup: options.persistRollup,
    cadence: options.cadence,
  });
  const pillar = options.pillar ?? 'ALL';
  return {
    pillar,
    rollupId: audit.rollupId,
    snapshot: sliceAuditByPillar(audit.snapshot, pillar),
    policy: {
      id: audit.policyId,
      version: audit.policyVersion,
      rules: audit.policy,
    },
  };
}

export async function getMetaGovernance(
  userId: string,
  options: {
    resource: 'policy' | 'adjustments' | 'both';
    limit?: number;
    cursor?: string;
    category?: AdjustmentCategory;
  },
) {
  await maybeSweepExpiredCommitReceipts();
  const includePolicy = options.resource === 'policy' || options.resource === 'both';
  const includeAdjustments = options.resource === 'adjustments' || options.resource === 'both';

  const result: Record<string, unknown> = {};

  if (includePolicy) {
    const [active, history] = await Promise.all([
      getActivePolicyOrDefault(db, userId),
      db.metaRulePolicy.findMany({
        where: { userId },
        orderBy: { version: 'desc' },
        take: 20,
        select: {
          id: true,
          version: true,
          name: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    ]);
    result.policy = {
      active,
      history: history.map((h) => ({
        ...h,
        createdAt: h.createdAt.toISOString(),
        updatedAt: h.updatedAt.toISOString(),
      })),
    };
  }

  if (includeAdjustments) {
    const limit = Math.max(1, Math.min(100, options.limit ?? 20));
    const where: Prisma.AdjustmentLedgerWhereInput = {
      userId,
      ...(options.category ? { category: options.category } : {}),
    };
    if (options.cursor) {
      const anchor = await db.adjustmentLedger.findFirst({
        where: { ...where, id: options.cursor },
        select: { id: true },
      });
      if (!anchor) {
        throw new Error(
          'Unknown cursor for this filter. Call get_meta_governance again without a cursor.',
        );
      }
    }
    const rows = await db.adjustmentLedger.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, limit);
    result.adjustments = {
      entries: page.map((r) => ({
        id: r.id,
        phaseId: r.phaseId,
        correlationId: r.correlationId,
        category: r.category,
        status: r.status,
        triggerAuditSnapshotId: r.triggerAuditSnapshotId,
        summary: r.summary,
        rationale: r.rationale,
        beforeStateJson: r.beforeStateJson,
        afterStateJson: r.afterStateJson,
        diffJson: r.diffJson,
        revertedById: r.revertedById,
        createdBySource: r.createdBySource,
        createdAt: r.createdAt.toISOString(),
      })),
      nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
    };
  }

  return result;
}

// ---------------------------------------------------------------------------
// Write Tool Services (#2, #3, #4, #5, #6, #7, #8, #12)
// ---------------------------------------------------------------------------

export async function createGoalWithPhasesTx(
  tx: Prisma.TransactionClient,
  userId: string,
  tokenId: string | null,
  input: {
    goal: {
      name: string;
      goalType: Prisma.GoalUncheckedCreateInput['goalType'];
      description?: string | null;
      startDate: string;
      targetEndDate?: string | null;
      startWeightKg?: number | null;
      targetWeightKg?: number | null;
      startBfPct?: number | null;
      targetBfPct?: number | null;
      priorityMuscles?: MuscleGroup[];
      status?: GoalStatus;
      mirrorBodyweightGoal?: boolean;
    };
    phases: PhaseWithInitialTargetInput[];
    activateFirstPhase?: boolean;
    archiveExistingActiveGoal?: boolean;
    correlationId?: string;
  },
  source: DataSource = DataSource.MUSE_MCP,
) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timezone: true, bodyweightGoalKg: true, deloadUntil: true },
  });

  // Check unique sequenceOrders and non-overlapping phase dates.
  const ordered = [...input.phases].sort((a, b) => a.sequenceOrder - b.sequenceOrder);
  const seqSet = new Set<number>();
  for (const p of ordered) {
    if (seqSet.has(p.sequenceOrder)) {
      throw new ApiError(400, `Duplicate phase sequenceOrder: ${p.sequenceOrder}.`);
    }
    seqSet.add(p.sequenceOrder);
    if (p.linkedProgramId) {
      const prog = await tx.program.findFirst({
        where: { id: p.linkedProgramId, userId },
        select: { id: true },
      });
      if (!prog) throw new ApiError(404, 'Program not found.');
    }
  }
  const byStart = [...ordered].sort((a, b) => a.startDate.localeCompare(b.startDate));
  for (let i = 1; i < byStart.length; i++) {
    if (byStart[i]!.startDate <= byStart[i - 1]!.plannedEndDate) {
      throw new ApiError(
        400,
        `Phases "${byStart[i - 1]!.name}" and "${byStart[i]!.name}" overlap in date range.`,
      );
    }
  }

  const desiredGoalStatus = input.goal.status ?? GoalStatus.ACTIVE;
  const existingActiveGoal = await tx.goal.findFirst({
    where: { userId, status: GoalStatus.ACTIVE },
    select: { id: true, name: true },
  });
  const existingActivePhase = await tx.phase.findFirst({
    where: { userId, status: PhaseStatus.ACTIVE },
    select: { id: true, name: true },
  });

  if (desiredGoalStatus === GoalStatus.ACTIVE && existingActiveGoal) {
    if (!input.archiveExistingActiveGoal) {
      throw new ApiError(
        409,
        `An active goal ("${existingActiveGoal.name}") already exists. Set archiveExistingActiveGoal: true to replace it.`,
      );
    }
    if (existingActivePhase) {
      await tx.phase.update({
        where: { id: existingActivePhase.id },
        data: { status: PhaseStatus.ABORTED },
      });
    }
    await tx.goal.update({
      where: { id: existingActiveGoal.id },
      data: { status: GoalStatus.ARCHIVED },
    });
  }

  const activateFirst =
    (input.activateFirstPhase ?? true) && desiredGoalStatus === GoalStatus.ACTIVE;

  const createdGoal = await tx.goal.create({
    data: {
      userId,
      name: input.goal.name,
      goalType: input.goal.goalType,
      description: input.goal.description ?? null,
      startDate: localDateToUtcDate(input.goal.startDate),
      targetEndDate: input.goal.targetEndDate
        ? localDateToUtcDate(input.goal.targetEndDate)
        : null,
      startWeightKg: input.goal.startWeightKg ?? null,
      targetWeightKg: input.goal.targetWeightKg ?? null,
      startBfPct: input.goal.startBfPct ?? null,
      targetBfPct: input.goal.targetBfPct ?? null,
      priorityMusclesJson: input.goal.priorityMuscles
        ? ({
            schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
            muscles: input.goal.priorityMuscles,
          } as unknown as Prisma.InputJsonValue)
        : Prisma.DbNull,
      status: desiredGoalStatus,
    },
  });

  const createdPhases = [];
  for (let i = 0; i < ordered.length; i++) {
    const p = ordered[i]!;
    const status = activateFirst && i === 0 ? PhaseStatus.ACTIVE : PhaseStatus.PLANNED;
    const phase = await tx.phase.create({
      data: {
        userId,
        goalId: createdGoal.id,
        name: p.name,
        phaseType: p.phaseType,
        sequenceOrder: p.sequenceOrder,
        startDate: localDateToUtcDate(p.startDate),
        plannedEndDate: localDateToUtcDate(p.plannedEndDate),
        linkedProgramId: p.linkedProgramId ?? null,
        exitCriteriaJson: {
          schemaVersion: CONTROL_LOOP_SCHEMA_VERSION,
          criteria: p.exitCriteria,
        } as unknown as Prisma.InputJsonValue,
        notes: p.notes ?? null,
        status,
      },
    });
    const target = await tx.phaseTarget.create({
      data: toTargetCreateData(userId, phase.id, 1, p.startDate, p.initialTarget, source),
    });
    createdPhases.push({
      id: phase.id,
      name: phase.name,
      phaseType: phase.phaseType,
      status: phase.status,
      sequenceOrder: phase.sequenceOrder,
      startDate: p.startDate,
      plannedEndDate: p.plannedEndDate,
      initialTargetId: target.id,
    });
  }

  // Optional one-way mirrors to User.bodyweightGoalKg and User.deloadUntil.
  const userUpdates: Prisma.UserUpdateInput = {};
  if (
    desiredGoalStatus === GoalStatus.ACTIVE &&
    input.goal.mirrorBodyweightGoal !== false &&
    input.goal.targetWeightKg != null
  ) {
    userUpdates.bodyweightGoalKg = input.goal.targetWeightKg;
  }
  const activeCreatedPhase = createdPhases.find((p) => p.status === PhaseStatus.ACTIVE);
  if (activeCreatedPhase && activeCreatedPhase.phaseType === PhaseType.DELOAD) {
    userUpdates.deloadUntil = endOfLocalDayUtc(activeCreatedPhase.plannedEndDate, user.timezone);
  }
  if (Object.keys(userUpdates).length > 0) {
    await tx.user.update({ where: { id: userId }, data: userUpdates });
  }

  const ledger = await tx.adjustmentLedger.create({
    data: {
      userId,
      phaseId: activeCreatedPhase?.id ?? createdPhases[0]?.id ?? null,
      correlationId: input.correlationId ?? null,
      category: AdjustmentCategory.PHASE_TRANSITION,
      status: AdjustmentStatus.COMMITTED,
      summary: `Created goal "${createdGoal.name}" with ${createdPhases.length} phase(s).`,
      rationale: `Initialized goal (${createdGoal.goalType}) and phase roadmap via create_goal_with_phases.`,
      beforeStateJson: envelopeState({
        archivedGoalId: existingActiveGoal?.id ?? null,
        abortedPhaseId: existingActivePhase?.id ?? null,
      }),
      afterStateJson: envelopeState({
        goalId: createdGoal.id,
        status: createdGoal.status,
        phases: createdPhases,
      }),
      diffJson: envelopeDiff({ action: 'create_goal_with_phases', phaseCount: createdPhases.length }),
      createdBySource: source,
      mcpTokenId: tokenId,
    },
  });

  return {
    goal: {
      id: createdGoal.id,
      name: createdGoal.name,
      goalType: createdGoal.goalType,
      status: createdGoal.status,
      startDate: input.goal.startDate,
    },
    phases: createdPhases,
    archivedGoalId: existingActiveGoal && input.archiveExistingActiveGoal ? existingActiveGoal.id : null,
    adjustmentLedgerId: ledger.id,
  };
}

export async function proposeOrCommitTargetAdjustmentTx(
  tx: Prisma.TransactionClient,
  userId: string,
  tokenId: string | null,
  input: {
    phaseId: string;
    effectiveFrom: string;
    patch: PhaseTargetPatchInput;
    rationale: string;
    triggerAuditSnapshotId?: string;
    mirrorToVolumeTargets?: boolean;
    correlationId?: string;
  },
  source: DataSource = DataSource.MUSE_MCP,
) {
  const [user, phase, policy] = await Promise.all([
    tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { timezone: true, bodyweight: true },
    }),
    tx.phase.findFirst({
      where: { id: input.phaseId, userId },
      include: { targets: { orderBy: { version: 'asc' } } },
    }),
    getActivePolicyOrDefault(tx, userId),
  ]);

  if (!phase) throw new ApiError(404, 'Phase not found.');
  if (phase.status === PhaseStatus.COMPLETED || phase.status === PhaseStatus.ABORTED) {
    throw new ApiError(409, `Cannot adjust targets on a ${phase.status} phase.`);
  }

  const nonSuperseded = phase.targets.filter((t) => t.supersededAt === null);
  const current =
    nonSuperseded.find((t) => t.effectiveTo === null) ??
    nonSuperseded[nonSuperseded.length - 1];
  if (!current) throw new ApiError(409, 'Phase has no active target version to adjust.');

  const currentFromStr = utcDateToLocalDateString(current.effectiveFrom);
  if (input.effectiveFrom < currentFromStr) {
    throw new ApiError(
      409,
      "Cannot backdate target before current active version's effectiveFrom.",
    );
  }

  // Merge patch onto current target row.
  const currentVolParsed = muscleVolumeTargetsJsonSchema.safeParse(current.muscleVolumeTargetsJson);
  const currentVol = currentVolParsed.success ? currentVolParsed.data.targets : {};
  const mergedInput: PhaseTargetInput = {
    dailyKcalTarget: input.patch.dailyKcalTarget ?? current.dailyKcalTarget,
    proteinTargetG: input.patch.proteinTargetG ?? current.proteinTargetG,
    carbsTargetG: input.patch.carbsTargetG ?? current.carbsTargetG,
    fatTargetG: input.patch.fatTargetG ?? current.fatTargetG,
    fiberTargetG:
      input.patch.fiberTargetG !== undefined ? input.patch.fiberTargetG : current.fiberTargetG,
    kcalTolerancePct: input.patch.kcalTolerancePct ?? current.kcalTolerancePct,
    proteinFloorPct: input.patch.proteinFloorPct ?? current.proteinFloorPct,
    weeklyKcalBudget:
      input.patch.weeklyKcalBudget !== undefined
        ? input.patch.weeklyKcalBudget
        : current.weeklyKcalBudget,
    weeklySessionsTarget: input.patch.weeklySessionsTarget ?? current.weeklySessionsTarget,
    muscleVolumeTargets: input.patch.muscleVolumeTargets ?? currentVol,
    muscleFreqTargets:
      input.patch.muscleFreqTargets !== undefined
        ? input.patch.muscleFreqTargets
        : (current.muscleFreqTargetsJson as { targets?: Record<string, number> } | null)?.targets ??
          null,
    dailyStepsTarget: input.patch.dailyStepsTarget ?? current.dailyStepsTarget,
    weeklyCardioMinsTarget: input.patch.weeklyCardioMinsTarget ?? current.weeklyCardioMinsTarget,
    minSleepHours:
      input.patch.minSleepHours !== undefined ? input.patch.minSleepHours : current.minSleepHours,
    targetSleepHours:
      input.patch.targetSleepHours !== undefined
        ? input.patch.targetSleepHours
        : current.targetSleepHours,
    hrvFloorPctOfBaseline:
      input.patch.hrvFloorPctOfBaseline !== undefined
        ? input.patch.hrvFloorPctOfBaseline
        : current.hrvFloorPctOfBaseline,
    rhrMaxDeltaAboveBaseline:
      input.patch.rhrMaxDeltaAboveBaseline !== undefined
        ? input.patch.rhrMaxDeltaAboveBaseline
        : current.rhrMaxDeltaAboveBaseline,
    targetWeeklyWeightDeltaKg:
      input.patch.targetWeeklyWeightDeltaKg ?? current.targetWeeklyWeightDeltaKg,
    weightDeltaToleranceKg: input.patch.weightDeltaToleranceKg ?? current.weightDeltaToleranceKg,
    targetWeeklyBfDeltaPct:
      input.patch.targetWeeklyBfDeltaPct !== undefined
        ? input.patch.targetWeeklyBfDeltaPct
        : current.targetWeeklyBfDeltaPct,
    changeReason: input.patch.changeReason ?? input.rationale.slice(0, 500),
  };

  // Policy guardrail checks (non-blocking warnings returned to caller and preview).
  const policyWarnings: string[] = [];
  const kcalDelta = mergedInput.dailyKcalTarget - current.dailyKcalTarget;
  if (Math.abs(kcalDelta) > policy.rules.maxSingleKcalStep) {
    policyWarnings.push(
      `MAX_SINGLE_KCAL_STEP_EXCEEDED: delta ${kcalDelta} kcal exceeds limit ${policy.rules.maxSingleKcalStep} kcal.`,
    );
  }
  if (kcalDelta !== 0) {
    const lastKcalAdj = await tx.adjustmentLedger.findFirst({
      where: {
        userId,
        phaseId: phase.id,
        category: AdjustmentCategory.NUTRITION_TARGET,
        status: AdjustmentStatus.COMMITTED,
      },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (lastKcalAdj) {
      const daysSince = localDateDiffDays(
        toLocalDateString(lastKcalAdj.createdAt, user.timezone),
        input.effectiveFrom,
      );
      if (daysSince >= 0 && daysSince < policy.rules.minDaysBetweenKcalAdjustments) {
        policyWarnings.push(
          `KCAL_COOLDOWN_ACTIVE: only ${daysSince} day(s) since last nutrition adjustment (min ${policy.rules.minDaysBetweenKcalAdjustments}).`,
        );
      }
    }
  }
  if (user.bodyweight && user.bodyweight > 0) {
    const proteinPerKg = mergedInput.proteinTargetG / user.bodyweight;
    if (proteinPerKg < policy.rules.minProteinGPerKg) {
      policyWarnings.push(
        `PROTEIN_BELOW_MIN_G_PER_KG: ${proteinPerKg.toFixed(2)} g/kg is below floor ${policy.rules.minProteinGPerKg} g/kg.`,
      );
    }
  }

  // Bitemporal update: forward split OR same-day supersede.
  const sameDay = input.effectiveFrom === currentFromStr;
  if (sameDay) {
    await tx.phaseTarget.update({
      where: { id: current.id },
      data: { supersededAt: new Date() },
    });
  } else {
    await tx.phaseTarget.update({
      where: { id: current.id },
      data: { effectiveTo: localDateToUtcDate(input.effectiveFrom) },
    });
  }

  const maxVersion = Math.max(...phase.targets.map((t) => t.version));
  const created = await tx.phaseTarget.create({
    data: toTargetCreateData(
      userId,
      phase.id,
      maxVersion + 1,
      input.effectiveFrom,
      mergedInput,
      source,
    ),
  });

  // Optional VolumeTarget bridge for /progress muscle map alignment.
  let mirroredVolumeCount = 0;
  if (input.mirrorToVolumeTargets !== false && input.patch.muscleVolumeTargets) {
    for (const [muscle, entry] of Object.entries(input.patch.muscleVolumeTargets)) {
      if (entry && entry.minMev !== undefined && entry.maxMrv !== undefined) {
        await tx.volumeTarget.upsert({
          where: { userId_muscleGroup: { userId, muscleGroup: muscle as MuscleGroup } },
          create: {
            userId,
            muscleGroup: muscle as MuscleGroup,
            mev: entry.minMev,
            mrv: entry.maxMrv,
          },
          update: { mev: entry.minMev, mrv: entry.maxMrv },
        });
        mirroredVolumeCount++;
      }
    }
  }

  const beforeState = serializeTargetRow(current);
  const afterState = serializeTargetRow(created);
  const category = classifyAdjustmentCategory(input.patch);

  const ledger = await tx.adjustmentLedger.create({
    data: {
      userId,
      phaseId: phase.id,
      correlationId: input.correlationId ?? null,
      category,
      status: AdjustmentStatus.COMMITTED,
      triggerAuditSnapshotId: input.triggerAuditSnapshotId ?? null,
      summary: `Updated phase target v${current.version} -> v${created.version} (${sameDay ? 'same-day supersede' : `effective ${input.effectiveFrom}`}).`,
      rationale: input.rationale,
      beforeStateJson: envelopeState(beforeState),
      afterStateJson: envelopeState(afterState),
      diffJson: envelopeDiff({
        patch: input.patch,
        sameDaySupersede: sameDay,
        policyWarnings,
        mirroredVolumeCount,
      }),
      createdBySource: source,
      mcpTokenId: tokenId,
    },
  });

  return {
    phaseId: phase.id,
    previousVersion: current.version,
    newTarget: afterState,
    sameDaySupersede: sameDay,
    mirroredVolumeCount,
    policyWarnings,
    adjustmentLedgerId: ledger.id,
  };
}

export async function transitionPhaseTx(
  tx: Prisma.TransactionClient,
  userId: string,
  tokenId: string | null,
  input: {
    currentPhaseId: string;
    nextPhaseId?: string;
    actualEndDate: string;
    rationale: string;
    correlationId?: string;
  },
  source: DataSource = DataSource.MUSE_MCP,
) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timezone: true, deloadUntil: true },
  });

  const currentPhase = await tx.phase.findFirst({
    where: { id: input.currentPhaseId, userId },
  });
  if (!currentPhase) throw new ApiError(404, 'Current phase not found.');
  if (currentPhase.status !== PhaseStatus.ACTIVE) {
    throw new ApiError(409, `Current phase is ${currentPhase.status}, expected ACTIVE.`);
  }

  const currentStartStr = utcDateToLocalDateString(currentPhase.startDate);
  if (input.actualEndDate < currentStartStr) {
    throw new ApiError(
      400,
      `actualEndDate (${input.actualEndDate}) cannot be earlier than current phase startDate (${currentStartStr}).`,
    );
  }

  let nextPhase = null;
  if (input.nextPhaseId) {
    nextPhase = await tx.phase.findFirst({
      where: { id: input.nextPhaseId, userId },
      include: { targets: { orderBy: { version: 'asc' } } },
    });
    if (!nextPhase) throw new ApiError(404, 'Next phase not found.');
    if (nextPhase.status !== PhaseStatus.PLANNED) {
      throw new ApiError(409, `Next phase is ${nextPhase.status}, expected PLANNED.`);
    }
  }

  // Persist final PHASE_SUMMARY PeriodRollup before marking COMPLETED.
  const finalAudit = await runInlineAudit(
    userId,
    {
      phaseId: currentPhase.id,
      windowEndOverride: input.actualEndDate,
      windowDays: Math.max(1, Math.min(90, localDateDiffDays(currentStartStr, input.actualEndDate) + 1)),
      persistRollup: true,
      cadence: RollupCadence.PHASE_SUMMARY,
    },
    tx,
  );

  await tx.phase.update({
    where: { id: currentPhase.id },
    data: {
      status: PhaseStatus.COMPLETED,
      actualEndDate: localDateToUtcDate(input.actualEndDate),
    },
  });

  let nextPhaseShifted = false;
  let shiftedStartDate: string | null = null;
  let shiftedPlannedEndDate: string | null = null;
  let deloadUntilSynced: string | null = null;

  if (nextPhase) {
    const oldStart = utcDateToLocalDateString(nextPhase.startDate);
    const oldEnd = utcDateToLocalDateString(nextPhase.plannedEndDate);
    let newStart = oldStart;
    let newEnd = oldEnd;

    if (oldStart <= input.actualEndDate) {
      const durationDays = Math.max(0, localDateDiffDays(oldStart, oldEnd));
      newStart = addLocalDays(input.actualEndDate, 1);
      newEnd = addLocalDays(newStart, durationDays);
      nextPhaseShifted = true;
      shiftedStartDate = newStart;
      shiftedPlannedEndDate = newEnd;

      // Keep planned targets valid & non-overlapping after startDate shift.
      const shiftDelta = localDateDiffDays(oldStart, newStart);
      for (const target of nextPhase.targets) {
        if (target.supersededAt !== null) continue;
        const oldTargetFrom = utcDateToLocalDateString(target.effectiveFrom);
        const newTargetFrom = addLocalDays(oldTargetFrom, shiftDelta);
        const newTargetTo = target.effectiveTo
          ? addLocalDays(utcDateToLocalDateString(target.effectiveTo), shiftDelta)
          : null;
        await tx.phaseTarget.update({
          where: { id: target.id },
          data: {
            effectiveFrom: localDateToUtcDate(newTargetFrom),
            effectiveTo: newTargetTo ? localDateToUtcDate(newTargetTo) : null,
          },
        });
      }
    }

    await tx.phase.update({
      where: { id: nextPhase.id },
      data: {
        status: PhaseStatus.ACTIVE,
        startDate: localDateToUtcDate(newStart),
        plannedEndDate: localDateToUtcDate(newEnd),
      },
    });

    if (nextPhase.phaseType === PhaseType.DELOAD) {
      const deloadUntil = endOfLocalDayUtc(newEnd, user.timezone);
      await tx.user.update({
        where: { id: userId },
        data: { deloadUntil },
      });
      deloadUntilSynced = deloadUntil.toISOString();
    }
  }

  const ledger = await tx.adjustmentLedger.create({
    data: {
      userId,
      phaseId: nextPhase?.id ?? currentPhase.id,
      correlationId: input.correlationId ?? null,
      category: AdjustmentCategory.PHASE_TRANSITION,
      status: AdjustmentStatus.COMMITTED,
      triggerAuditSnapshotId: finalAudit.rollupId,
      summary: nextPhase
        ? `Completed "${currentPhase.name}" (${input.actualEndDate}) -> Activated "${nextPhase.name}".`
        : `Completed "${currentPhase.name}" (${input.actualEndDate}).`,
      rationale: input.rationale,
      beforeStateJson: envelopeState({
        completedPhaseId: currentPhase.id,
        previousStatus: currentPhase.status,
        nextPhaseOriginalStart: nextPhase ? utcDateToLocalDateString(nextPhase.startDate) : null,
      }),
      afterStateJson: envelopeState({
        completedPhaseId: currentPhase.id,
        actualEndDate: input.actualEndDate,
        activatedPhaseId: nextPhase?.id ?? null,
        nextPhaseStartDate: shiftedStartDate ?? (nextPhase ? utcDateToLocalDateString(nextPhase.startDate) : null),
        nextPhasePlannedEndDate: shiftedPlannedEndDate ?? (nextPhase ? utcDateToLocalDateString(nextPhase.plannedEndDate) : null),
        deloadUntilSynced,
      }),
      diffJson: envelopeDiff({
        nextPhaseShifted,
        phaseSummaryRollupId: finalAudit.rollupId,
      }),
      createdBySource: source,
      mcpTokenId: tokenId,
    },
  });

  return {
    completedPhaseId: currentPhase.id,
    actualEndDate: input.actualEndDate,
    phaseSummaryRollupId: finalAudit.rollupId,
    activatedPhaseId: nextPhase?.id ?? null,
    nextPhaseShifted,
    shiftedStartDate,
    shiftedPlannedEndDate,
    deloadUntilSynced,
    adjustmentLedgerId: ledger.id,
  };
}

export async function syncNutritionLogsTx(
  tx: Prisma.TransactionClient,
  userId: string,
  entries: readonly NutritionEntryInput[],
  source: DataSource = DataSource.MUSE_MCP,
) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timezone: true },
  });

  let upsertedCount = 0;
  let unchangedCount = 0;
  let minDate = entries[0]!.date;
  let maxDate = entries[0]!.date;

  for (const entry of entries) {
    assertNotBeyondTomorrow(entry.date, user.timezone);
    if (entry.date < minDate) minDate = entry.date;
    if (entry.date > maxDate) maxDate = entry.date;

    const date = localDateToUtcDate(entry.date);
    const payloadHash = computeNutritionPayloadHash(entry);
    const existing = await tx.nutritionLog.findUnique({
      where: { userId_date: { userId, date } },
      select: { lastPayloadHash: true },
    });

    if (existing && existing.lastPayloadHash === payloadHash) {
      unchangedCount++;
      continue;
    }

    const data = {
      calories: entry.calories,
      proteinG: entry.proteinG,
      carbsG: entry.carbsG,
      fatG: entry.fatG,
      fiberG: entry.fiberG ?? null,
      waterMl: entry.waterMl ?? null,
      mealCount: entry.mealCount ?? null,
      isCompleteDay: entry.isCompleteDay ?? true,
      notes: entry.notes ?? null,
      source,
      lastPayloadHash: payloadHash,
    };

    await tx.nutritionLog.upsert({
      where: { userId_date: { userId, date } },
      create: { userId, date, ...data },
      update: data,
    });
    upsertedCount++;
  }

  const avgStart = localDateToUtcDate(addLocalDays(maxDate, -6));
  const avgEnd = localDateToUtcDate(maxDate);
  const recentComplete = await tx.nutritionLog.findMany({
    where: { userId, isCompleteDay: true, date: { gte: avgStart, lte: avgEnd } },
    select: { calories: true },
  });
  const running7dAvgKcal =
    recentComplete.length > 0
      ? Math.round(recentComplete.reduce((sum, r) => sum + r.calories, 0) / recentComplete.length)
      : null;

  return {
    upsertedCount,
    unchangedCount,
    dateRange: { start: minDate, end: maxDate },
    running7dAvgKcal,
  };
}

export async function syncRecoveryAndActivityTx(
  tx: Prisma.TransactionClient,
  userId: string,
  input: {
    entries: readonly RecoveryAndActivityEntryInput[];
    forceOverwrite?: boolean;
    unlockFields?: readonly string[];
    mirrorToReadiness?: boolean;
  },
  source: DataSource = DataSource.MUSE_MCP,
) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timezone: true },
  });
  return ingestRecoveryAndActivityBatch(tx, userId, user.timezone, input.entries, {
    source,
    forceOverwrite: input.forceOverwrite,
    unlockFields: input.unlockFields,
    mirrorToReadiness: input.mirrorToReadiness,
  });
}

export async function tagDayContextTx(
  tx: Prisma.TransactionClient,
  userId: string,
  input: DayContextTagInput,
  source: DataSource = DataSource.MUSE_MCP,
) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timezone: true },
  });
  assertNotBeyondTomorrow(input.date, user.timezone);
  const date = localDateToUtcDate(input.date);

  if (input.action === 'remove') {
    const deleted = await tx.dayContextTag.deleteMany({
      where: { userId, date, tag: input.tag },
    });
    return { action: 'remove', date: input.date, tag: input.tag, removedCount: deleted.count };
  }

  const saved = await tx.dayContextTag.upsert({
    where: { userId_date_tag: { userId, date, tag: input.tag } },
    create: {
      userId,
      date,
      tag: input.tag,
      excludeFromTdee: input.excludeFromTdee,
      excludeFromBaseline: input.excludeFromBaseline,
      notes: input.notes ?? null,
      source,
    },
    update: {
      excludeFromTdee: input.excludeFromTdee,
      excludeFromBaseline: input.excludeFromBaseline,
      notes: input.notes ?? null,
      source,
    },
  });

  return {
    action: 'upsert',
    id: saved.id,
    date: input.date,
    tag: saved.tag,
    excludeFromTdee: saved.excludeFromTdee,
    excludeFromBaseline: saved.excludeFromBaseline,
  };
}

export async function logMeasurementsTx(
  tx: Prisma.TransactionClient,
  userId: string,
  input: {
    weighIns?: readonly WeighInEntryInput[];
    bodyComp?: readonly BodyCompEntryInput[];
    muscleSizes?: readonly MuscleSizesEntryInput[];
  },
  source: DataSource = DataSource.MUSE_MCP,
) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timezone: true, sex: true, heightCm: true },
  });

  const savedWeighIns: Array<{ id: string; date: string; weightKg: number }> = [];
  let maxDate: string | null = null;
  const trackMax = (d: string) => {
    if (!maxDate || d > maxDate) maxDate = d;
  };

  for (const w of input.weighIns ?? []) {
    assertNotBeyondTomorrow(w.date, user.timezone);
    trackMax(w.date);
    const measuredAt = w.measuredAt ? new Date(w.measuredAt) : localDateToUtcDate(w.date);
    const { result: entry } = await mutateBodyweightHistory(
      userId,
      (innerTx) =>
        innerTx.bodyweightEntry.create({
          data: {
            userId,
            weightKg: w.weightKg,
            measuredAt,
            localDate: localDateToUtcDate(w.date),
            fasted: w.fasted,
            scaleBodyFatPct: w.scaleBodyFatPct ?? null,
            note: w.notes ?? null,
            source,
          },
        }),
      tx,
    );
    savedWeighIns.push({ id: entry.id, date: w.date, weightKg: entry.weightKg });
  }

  const bodyCompResults: Array<{
    date: string;
    waistNavelCm: number;
    neckCm: number;
    hipCm: number | null;
    navyBfPct: number | null;
    flag: string | null;
    lbmKg: number | null;
    fatMassKg: number | null;
  }> = [];

  for (const bc of input.bodyComp ?? []) {
    assertNotBeyondTomorrow(bc.date, user.timezone);
    trackMax(bc.date);

    const navy = computeNavyBodyFatPct({
      sex: user.sex,
      heightCm: user.heightCm,
      waistNavelCm: bc.waistNavelCm,
      neckCm: bc.neckCm,
      hipCm: bc.hipCm,
    });
    if (navy.flag === 'INVALID_NAVY_GEOMETRY') {
      throw new ApiError(
        400,
        `Invalid U.S. Navy tape geometry on ${bc.date}: computed body fat percentage is out of range (2-65%) or waist/neck/hip inequality failed.`,
      );
    }

    const measuredAt = localDateToUtcDate(bc.date);
    const localDate = localDateToUtcDate(bc.date);
    const baseData = {
      userId,
      measuredAt,
      localDate,
      note: bc.notes ?? null,
      source,
    };

    const rows: Prisma.BodyMeasurementCreateManyInput[] = [
      { ...baseData, site: BodyMeasurementSite.WAIST, waistKind: WaistKind.NAVEL, valueCm: bc.waistNavelCm },
      { ...baseData, site: BodyMeasurementSite.NECK, valueCm: bc.neckCm },
    ];
    if (bc.hipCm != null) {
      rows.push({ ...baseData, site: BodyMeasurementSite.HIPS, valueCm: bc.hipCm });
    }
    if (bc.waistNarrowestCm != null) {
      rows.push({
        ...baseData,
        site: BodyMeasurementSite.WAIST,
        waistKind: WaistKind.NARROWEST,
        valueCm: bc.waistNarrowestCm,
      });
    }
    await tx.bodyMeasurement.createMany({ data: rows });

    bodyCompResults.push({
      date: bc.date,
      waistNavelCm: bc.waistNavelCm,
      neckCm: bc.neckCm,
      hipCm: bc.hipCm ?? null,
      navyBfPct: navy.bfPct,
      flag: navy.flag,
      lbmKg: null,
      fatMassKg: null,
    });
  }

  const muscleAsymmetryAlerts: Array<{
    date: string;
    measurementState: MeasurementState;
    alerts: Array<{ site: string; leftCm: number; rightCm: number; diffPct: number }>;
  }> = [];

  for (const ms of input.muscleSizes ?? []) {
    assertNotBeyondTomorrow(ms.date, user.timezone);
    trackMax(ms.date);

    const measuredAt = localDateToUtcDate(ms.date);
    const localDate = localDateToUtcDate(ms.date);
    const pairs: Array<[BodyMeasurementSite, number | null | undefined]> = [
      [BodyMeasurementSite.SHOULDERS, ms.shouldersCm],
      [BodyMeasurementSite.CHEST, ms.chestCm],
      [BodyMeasurementSite.ARM_LEFT, ms.leftArmCm],
      [BodyMeasurementSite.ARM_RIGHT, ms.rightArmCm],
      [BodyMeasurementSite.FOREARM_LEFT, ms.leftForearmCm],
      [BodyMeasurementSite.FOREARM_RIGHT, ms.rightForearmCm],
      [BodyMeasurementSite.HIPS, ms.glutesCm],
      [BodyMeasurementSite.THIGH_LEFT, ms.leftThighCm],
      [BodyMeasurementSite.THIGH_RIGHT, ms.rightThighCm],
      [BodyMeasurementSite.CALF_LEFT, ms.leftCalfCm],
      [BodyMeasurementSite.CALF_RIGHT, ms.rightCalfCm],
    ];
    const rows: Prisma.BodyMeasurementCreateManyInput[] = [];
    for (const [site, valueCm] of pairs) {
      if (valueCm == null) continue;
      rows.push({
        userId,
        site,
        valueCm,
        measuredAt,
        localDate,
        measurementState: ms.measurementState,
        note: ms.notes ?? null,
        source,
      });
    }
    if (rows.length > 0) {
      await tx.bodyMeasurement.createMany({ data: rows });
    }
    muscleAsymmetryAlerts.push({
      date: ms.date,
      measurementState: ms.measurementState,
      alerts: computeAsymmetryAlerts(ms),
    });
  }

  // Compute updated EWMA and LBM/FM on read from recent BodyweightEntry history.
  const endDateStr = maxDate ?? userLocalToday(user.timezone);
  const weightHistory = await tx.bodyweightEntry.findMany({
    where: { userId },
    orderBy: [{ measuredAt: 'asc' }, { id: 'asc' }],
    select: { id: true, weightKg: true, measuredAt: true, localDate: true },
  });
  const trend = computeWeightTrend({
    entries: weightHistory,
    timezone: user.timezone,
    windowStart: addLocalDays(endDateStr, -13),
    windowEnd: endDateStr,
  });

  for (const bc of bodyCompResults) {
    const refWeight = resolveReferenceWeightForDate(trend.dailyWeights, bc.date);
    const { fatMassKg, lbmKg } = computeTissueMass(refWeight, bc.navyBfPct);
    bc.fatMassKg = fatMassKg;
    bc.lbmKg = lbmKg;
  }

  return {
    weighInsSaved: savedWeighIns.length,
    weighIns: savedWeighIns,
    bodyComp: bodyCompResults,
    muscleChecksSaved: (input.muscleSizes ?? []).length,
    asymmetryAlerts: muscleAsymmetryAlerts,
    weightTrend: {
      latestWeightKg: trend.latestWeightKg,
      currentEwmaKg: trend.currentEwmaKg,
      observedWeeklyDeltaKg: trend.observedWeeklyDeltaKg,
    },
  };
}

export async function mutateMetaGovernanceTx(
  tx: Prisma.TransactionClient,
  userId: string,
  tokenId: string | null,
  input: MetaGovernanceMutationInput,
  source: DataSource = DataSource.MUSE_MCP,
) {
  if (input.action === 'upsert_policy') {
    const latest = await tx.metaRulePolicy.findFirst({
      where: { userId },
      orderBy: { version: 'desc' },
    });
    const nextVersion = (latest?.version ?? 0) + 1;
    const prevActive = await tx.metaRulePolicy.findFirst({
      where: { userId, isActive: true },
      orderBy: { version: 'desc' },
    });
    if (prevActive) {
      await tx.metaRulePolicy.update({
        where: { id: prevActive.id },
        data: { isActive: false },
      });
    }
    const created = await tx.metaRulePolicy.create({
      data: {
        userId,
        version: nextVersion,
        name: input.name,
        isActive: true,
        rulesJson: input.rules as unknown as Prisma.InputJsonValue,
        systemGuidance: input.systemGuidance ?? null,
      },
    });
    const ledger = await tx.adjustmentLedger.create({
      data: {
        userId,
        phaseId: null,
        correlationId: input.correlationId ?? null,
        category: AdjustmentCategory.META_POLICY_UPDATE,
        status: AdjustmentStatus.COMMITTED,
        summary: `Updated MetaRulePolicy v${prevActive?.version ?? 0} -> v${created.version} ("${created.name}").`,
        rationale: input.rationale,
        beforeStateJson: envelopeState(
          prevActive
            ? {
                id: prevActive.id,
                version: prevActive.version,
                name: prevActive.name,
                rules: prevActive.rulesJson,
                systemGuidance: prevActive.systemGuidance,
              }
            : null,
        ),
        afterStateJson: envelopeState({
          id: created.id,
          version: created.version,
          name: created.name,
          rules: created.rulesJson,
          systemGuidance: created.systemGuidance,
        }),
        diffJson: envelopeDiff({
          previousVersion: prevActive?.version ?? 0,
          newVersion: created.version,
        }),
        createdBySource: source,
        mcpTokenId: tokenId,
      },
    });
    return {
      action: 'upsert_policy',
      policy: {
        id: created.id,
        version: created.version,
        name: created.name,
        isActive: created.isActive,
        rules: input.rules,
      },
      adjustmentLedgerId: ledger.id,
    };
  }

  // Compensating-version revert_adjustment (PRD section 6.3).
  const target = await tx.adjustmentLedger.findFirst({
    where: { id: input.adjustmentId, userId },
  });
  if (!target) throw new ApiError(404, 'Adjustment not found.');
  if (target.status !== AdjustmentStatus.COMMITTED) {
    throw new ApiError(409, 'Adjustment is already reverted.');
  }

  // Enforce latest COMMITTED adjustment in its category.
  const latestInCategory = await tx.adjustmentLedger.findFirst({
    where: { userId, category: target.category, status: AdjustmentStatus.COMMITTED },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
  if (latestInCategory && latestInCategory.id !== target.id) {
    throw new ApiError(
      409,
      `Only the latest COMMITTED adjustment in category ${target.category} can be reverted (latest is ${latestInCategory.id}).`,
    );
  }

  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timezone: true },
  });
  const beforeEnvelope = target.beforeStateJson as { schemaVersion?: number; state?: Record<string, unknown> | null };
  const afterEnvelope = target.afterStateJson as { schemaVersion?: number; state?: Record<string, unknown> | null };
  const beforeState = beforeEnvelope?.state ?? null;
  const afterState = afterEnvelope?.state ?? null;

  if (target.category === AdjustmentCategory.PHASE_TRANSITION) {
    const newPhaseStartStr =
      typeof afterState?.nextPhaseStartDate === 'string'
        ? afterState.nextPhaseStartDate
        : null;
    if (newPhaseStartStr) {
      const startDate = localDateToUtcDate(newPhaseStartStr);
      const startInstant = new Date(localDateToUtcDate(addLocalDays(newPhaseStartStr, -1)).getTime());
      const [nutCount, bioCount, bwRows, sessionRows] = await Promise.all([
        tx.nutritionLog.count({ where: { userId, date: { gte: startDate } } }),
        tx.biometricRecoveryLog.count({ where: { userId, date: { gte: startDate } } }),
        tx.bodyweightEntry.findMany({
          where: { userId, measuredAt: { gte: startInstant } },
          select: { localDate: true, measuredAt: true },
        }),
        tx.session.findMany({
          where: { userId, finishedAt: { not: null }, startedAt: { gte: startInstant } },
          select: { startedAt: true },
        }),
      ]);
      const bwOnOrAfter = bwRows.some((b) =>
        b.localDate
          ? utcDateToLocalDateString(b.localDate) >= newPhaseStartStr
          : toLocalDateString(b.measuredAt, user.timezone) >= newPhaseStartStr,
      );
      const sessionOnOrAfter = sessionRows.some(
        (s) => toLocalDateString(s.startedAt, user.timezone) >= newPhaseStartStr,
      );
      if (nutCount > 0 || bioCount > 0 || bwOnOrAfter || sessionOnOrAfter) {
        throw new ApiError(
          409,
          `Cannot revert PHASE_TRANSITION: fact data already exists on or after ${newPhaseStartStr}.`,
        );
      }
    }
    throw new ApiError(
      409,
      'PHASE_TRANSITION cannot be automatically reverted; use transition_phase to move forward cleanly.',
    );
  }

  let compensatingSummary: string;
  let compensatingAfter: unknown = beforeState;

  if (target.category === AdjustmentCategory.META_POLICY_UPDATE) {
    if (!beforeState) {
      throw new ApiError(409, 'Cannot revert initial policy creation with no previous policy.');
    }
    const latestPolicy = await tx.metaRulePolicy.findFirst({
      where: { userId },
      orderBy: { version: 'desc' },
    });
    const nextVersion = (latestPolicy?.version ?? 0) + 1;
    if (latestPolicy) {
      await tx.metaRulePolicy.updateMany({
        where: { userId, isActive: true },
        data: { isActive: false },
      });
    }
    const restored = await tx.metaRulePolicy.create({
      data: {
        userId,
        version: nextVersion,
        name: String(beforeState.name ?? 'Reverted Policy'),
        isActive: true,
        rulesJson: beforeState.rules as Prisma.InputJsonValue,
        systemGuidance:
          typeof beforeState.systemGuidance === 'string' ? beforeState.systemGuidance : null,
      },
    });
    compensatingSummary = `Reverted policy adjustment ${target.id} via compensating MetaRulePolicy v${restored.version}.`;
    compensatingAfter = {
      id: restored.id,
      version: restored.version,
      name: restored.name,
      rules: restored.rulesJson,
      systemGuidance: restored.systemGuidance,
    };
  } else {
    // PhaseTarget compensating version revert.
    if (!target.phaseId || !beforeState) {
      throw new ApiError(409, 'Adjustment lacks phase target snapshot required for revert.');
    }
    const phase = await tx.phase.findFirst({
      where: { id: target.phaseId, userId },
      include: { targets: { orderBy: { version: 'asc' } } },
    });
    if (!phase) throw new ApiError(404, 'Phase not found.');
    const nonSuperseded = phase.targets.filter((t) => t.supersededAt === null);
    const current =
      nonSuperseded.find((t) => t.effectiveTo === null) ??
      nonSuperseded[nonSuperseded.length - 1];
    if (!current) throw new ApiError(409, 'Phase has no active target version.');

    const todayStr = userLocalToday(user.timezone);
    const currentFromStr = utcDateToLocalDateString(current.effectiveFrom);
    const revertEffectiveFrom = todayStr > currentFromStr ? todayStr : currentFromStr;

    if (revertEffectiveFrom === currentFromStr) {
      await tx.phaseTarget.update({
        where: { id: current.id },
        data: { supersededAt: new Date() },
      });
    } else {
      await tx.phaseTarget.update({
        where: { id: current.id },
        data: { effectiveTo: localDateToUtcDate(revertEffectiveFrom) },
      });
    }

    const volRaw = beforeState.muscleVolumeTargetsJson as { targets?: Record<string, unknown> } | undefined;
    const freqRaw = beforeState.muscleFreqTargetsJson as { targets?: Record<string, unknown> } | null | undefined;
    const restoredTarget = await tx.phaseTarget.create({
      data: toTargetCreateData(userId, phase.id, Math.max(...phase.targets.map((t) => t.version)) + 1, revertEffectiveFrom, {
        dailyKcalTarget: Number(beforeState.dailyKcalTarget),
        proteinTargetG: Number(beforeState.proteinTargetG),
        carbsTargetG: Number(beforeState.carbsTargetG),
        fatTargetG: Number(beforeState.fatTargetG),
        fiberTargetG: (beforeState.fiberTargetG as number | null | undefined) ?? null,
        kcalTolerancePct: Number(beforeState.kcalTolerancePct ?? 5),
        proteinFloorPct: Number(beforeState.proteinFloorPct ?? 92),
        weeklyKcalBudget: (beforeState.weeklyKcalBudget as number | null | undefined) ?? null,
        weeklySessionsTarget: Number(beforeState.weeklySessionsTarget),
        muscleVolumeTargets: (volRaw?.targets ?? {}) as PhaseTargetInput['muscleVolumeTargets'],
        muscleFreqTargets: (freqRaw?.targets ?? null) as PhaseTargetInput['muscleFreqTargets'],
        dailyStepsTarget: Number(beforeState.dailyStepsTarget),
        weeklyCardioMinsTarget: Number(beforeState.weeklyCardioMinsTarget ?? 0),
        minSleepHours: (beforeState.minSleepHours as number | null | undefined) ?? null,
        targetSleepHours: (beforeState.targetSleepHours as number | null | undefined) ?? null,
        hrvFloorPctOfBaseline: (beforeState.hrvFloorPctOfBaseline as number | null | undefined) ?? null,
        rhrMaxDeltaAboveBaseline: (beforeState.rhrMaxDeltaAboveBaseline as number | null | undefined) ?? null,
        targetWeeklyWeightDeltaKg: Number(beforeState.targetWeeklyWeightDeltaKg),
        weightDeltaToleranceKg: Number(beforeState.weightDeltaToleranceKg ?? 0.15),
        targetWeeklyBfDeltaPct: (beforeState.targetWeeklyBfDeltaPct as number | null | undefined) ?? null,
        changeReason: `Revert of adjustment ${target.id}`,
      }, source),
    });
    compensatingSummary = `Reverted target adjustment ${target.id} via compensating PhaseTarget v${restoredTarget.version}.`;
    compensatingAfter = serializeTargetRow(restoredTarget);
  }

  const compensating = await tx.adjustmentLedger.create({
    data: {
      userId,
      phaseId: target.phaseId,
      correlationId: input.correlationId ?? target.correlationId ?? null,
      category: target.category,
      status: AdjustmentStatus.COMMITTED,
      summary: compensatingSummary,
      rationale: input.rationale,
      beforeStateJson: target.afterStateJson as Prisma.InputJsonValue,
      afterStateJson: envelopeState(compensatingAfter),
      diffJson: envelopeDiff({ revertsAdjustmentId: target.id }),
      createdBySource: source,
      mcpTokenId: tokenId,
    },
  });

  await tx.adjustmentLedger.update({
    where: { id: target.id },
    data: {
      status: AdjustmentStatus.REVERTED,
      revertedById: compensating.id,
    },
  });

  return {
    action: 'revert_adjustment',
    revertedAdjustmentId: target.id,
    compensatingAdjustmentId: compensating.id,
    summary: compensatingSummary,
  };
}
