import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { getCurrentUserId } from '@/lib/auth';

vi.mock('@/lib/auth', () => ({ getCurrentUserId: vi.fn() }));
const mockUserId = vi.mocked(getCurrentUserId);

import { GET as getBackup, POST as postBackup } from '@/app/api/backup/route';
import { localDateToUtcDate } from '@/lib/control-loop/dates';
import { STARTER_META_POLICY_RULES } from '@/lib/schemas/control-loop';

function actAs(userId: string) {
  mockUserId.mockResolvedValue(userId);
}

function jsonReq(body: unknown): Request {
  return new Request('http://test.local/api/backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('backup v19 control-loop round-trip and v18 backward compatibility', () => {
  beforeEach(() => {
    mockUserId.mockReset();
  });

  it('restores a v18 backup cleanly into a v19 instance', async () => {
    const user = await db.user.create({
      data: {
        email: 'v18-compat@test.dev',
        passwordHash: 'keep-me',
        timezone: 'America/New_York',
      },
    });
    actAs(user.id);

    const v18Payload = {
      version: 18,
      exportedAt: '2026-12-01T00:00:00.000Z',
      profile: {
        displayName: 'Legacy User',
        bodyweight: 78,
        unit: 'KG',
      },
      exercises: [
        {
          name: 'Squat',
          muscleGroup: 'QUADS',
          category: 'COMPOUND',
          defaultRestSec: 180,
          usesBodyweight: false,
          equipmentType: 'BARBELL',
          isFavorite: true,
        },
      ],
      programs: [
        {
          name: 'Legacy Program',
          phase: 'Strength',
          isActive: true,
          startDate: '2026-10-01T00:00:00.000Z',
          kind: 'STANDARD',
          workouts: [],
        },
      ],
      sessions: [],
      bodyweightEntries: [
        { weightKg: 78, measuredAt: '2026-11-15T08:00:00.000Z', note: 'morning' },
      ],
    };

    const res = await postBackup(jsonReq({ payload: v18Payload, confirmReplace: true }));
    expect(res.status).toBe(200);

    const reloaded = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(reloaded.email).toBe('v18-compat@test.dev');
    expect(reloaded.passwordHash).toBe('keep-me');
    expect(reloaded.displayName).toBe('Legacy User');
    expect(reloaded.timezone).toBe('America/New_York');

    const bw = await db.bodyweightEntry.findMany({ where: { userId: user.id } });
    expect(bw).toHaveLength(1);
    expect(bw[0]).toMatchObject({ weightKg: 78, fasted: true, source: 'MANUAL_UI', localDate: null });
  });

  it('round-trips full v19 control-loop state, re-links linkedProgramName & revertedById, and excludes McpCommitReceipt & WearableConnection', async () => {
    const source = await db.user.create({
      data: {
        email: 'v19-source@test.dev',
        passwordHash: 'src-hash',
        displayName: 'Source Lifter',
        bodyweight: 80.5,
        sex: 'MALE',
        heightCm: 180,
        coachNote: 'Watch left shoulder on incline press.',
        timezone: 'Asia/Kolkata',
        wearableIngestMode: 'MUSE_ORCHESTRATED',
      },
    });

    const ex = await db.exercise.create({
      data: {
        userId: source.id,
        name: 'Incline Bench',
        muscleGroup: 'CHEST',
        category: 'COMPOUND',
        muscleCredits: {
          create: [
            { muscleGroup: 'SHOULDERS_FRONT', creditFactor: 0.5 },
            { muscleGroup: 'TRICEPS', creditFactor: 0.5 },
          ],
        },
      },
    });

    const program = await db.program.create({
      data: { userId: source.id, name: 'Hypertrophy Block A', phase: 'Lean Bulk', isActive: true },
    });

    await db.volumeTarget.create({
      data: { userId: source.id, muscleGroup: 'CHEST', mev: 10, mrv: 20 },
    });

    await db.bodyweightEntry.create({
      data: {
        userId: source.id,
        weightKg: 80.5,
        measuredAt: new Date('2026-12-10T02:00:00.000Z'),
        localDate: localDateToUtcDate('2026-12-10'),
        fasted: true,
        scaleBodyFatPct: 14.2,
        source: 'MUSE_MCP',
      },
    });

    await db.bodyMeasurement.create({
      data: {
        userId: source.id,
        site: 'WAIST',
        valueCm: 82.5,
        measuredAt: new Date('2026-12-10T02:00:00.000Z'),
        localDate: localDateToUtcDate('2026-12-10'),
        waistKind: 'NAVEL',
        source: 'MANUAL_UI',
      },
    });

    const goal = await db.goal.create({
      data: {
        userId: source.id,
        name: 'Lean Cut Q4',
        goalType: 'CUT',
        startDate: localDateToUtcDate('2026-12-01'),
        targetWeightKg: 76,
        status: 'ACTIVE',
      },
    });

    const phase = await db.phase.create({
      data: {
        userId: source.id,
        goalId: goal.id,
        name: 'Phase 1 Cut',
        phaseType: 'CUT',
        sequenceOrder: 1,
        startDate: localDateToUtcDate('2026-12-01'),
        plannedEndDate: localDateToUtcDate('2027-01-15'),
        linkedProgramId: program.id,
        exitCriteriaJson: {
          schemaVersion: 1,
          criteria: [{ criterion: 'TARGET_WEIGHT_KG', required: true, target: 76 }],
        },
        status: 'ACTIVE',
      },
    });

    await db.phaseTarget.create({
      data: {
        userId: source.id,
        phaseId: phase.id,
        version: 1,
        effectiveFrom: localDateToUtcDate('2026-12-01'),
        dailyKcalTarget: 2200,
        proteinTargetG: 170,
        carbsTargetG: 220,
        fatTargetG: 70,
        weeklySessionsTarget: 4,
        muscleVolumeTargetsJson: {
          schemaVersion: 1,
          targets: { CHEST: { targetSets: 14, minMev: 10, maxMrv: 20 } },
        },
        dailyStepsTarget: 10000,
        weeklyCardioMinsTarget: 60,
        targetWeeklyWeightDeltaKg: -0.5,
      },
    });

    await db.nutritionLog.create({
      data: {
        userId: source.id,
        date: localDateToUtcDate('2026-12-10'),
        calories: 2180,
        proteinG: 172,
        carbsG: 215,
        fatG: 68,
        isCompleteDay: true,
        source: 'MUSE_MCP',
      },
    });

    await db.biometricRecoveryLog.create({
      data: {
        userId: source.id,
        date: localDateToUtcDate('2026-12-10'),
        sleepDurationMins: 450,
        hrvRmssdMs: 72,
        restingHrBpm: 54,
        manualLockedFields: ['sleepDurationMins'],
        source: 'MANUAL_UI',
      },
    });

    await db.subjectiveCheckIn.create({
      data: {
        userId: source.id,
        date: localDateToUtcDate('2026-12-10'),
        energyScore: 4,
        sorenessScore: 2,
        stressScore: 2,
        sleepQuality: 4,
        source: 'MANUAL_UI',
      },
    });

    await db.dailyActivityLog.create({
      data: {
        userId: source.id,
        date: localDateToUtcDate('2026-12-10'),
        steps: 10500,
        activeCalories: 520,
        manualLockedFields: ['steps'],
        source: 'MANUAL_UI',
      },
    });

    await db.dayContextTag.create({
      data: {
        userId: source.id,
        date: localDateToUtcDate('2026-12-10'),
        tag: 'TRAVEL',
        excludeFromTdee: true,
        excludeFromBaseline: true,
        source: 'MANUAL_UI',
      },
    });

    await db.periodRollup.create({
      data: {
        userId: source.id,
        phaseId: phase.id,
        cadence: 'WEEKLY',
        windowStart: localDateToUtcDate('2026-12-01'),
        windowEnd: localDateToUtcDate('2026-12-07'),
        inlineStatus: 'ON_TRACK',
        phaseExitReady: false,
        flagsJson: { schemaVersion: 1, flags: [] },
        metricsJson: { schemaVersion: 1, snapshot: {} },
      },
    });

    await db.metaRulePolicy.create({
      data: {
        userId: source.id,
        version: 1,
        name: 'Starter',
        isActive: true,
        rulesJson: STARTER_META_POLICY_RULES,
      },
    });

    const adj1 = await db.adjustmentLedger.create({
      data: {
        userId: source.id,
        phaseId: phase.id,
        category: 'NUTRITION_TARGET',
        status: 'REVERTED',
        summary: 'Lower kcal',
        rationale: 'Test',
        beforeStateJson: { schemaVersion: 1, state: { kcal: 2200 } },
        afterStateJson: { schemaVersion: 1, state: { kcal: 2100 } },
        diffJson: { schemaVersion: 1, diff: {} },
        createdAt: new Date('2026-12-10T10:00:00.000Z'),
      },
    });
    const adj2 = await db.adjustmentLedger.create({
      data: {
        userId: source.id,
        phaseId: phase.id,
        category: 'NUTRITION_TARGET',
        status: 'COMMITTED',
        summary: 'Revert lower kcal',
        rationale: 'Undo',
        beforeStateJson: { schemaVersion: 1, state: { kcal: 2100 } },
        afterStateJson: { schemaVersion: 1, state: { kcal: 2200 } },
        diffJson: { schemaVersion: 1, diff: { revertsAdjustmentId: adj1.id } },
        createdAt: new Date('2026-12-10T11:00:00.000Z'),
      },
    });
    await db.adjustmentLedger.update({
      where: { id: adj1.id },
      data: { revertedById: adj2.id },
    });

    // Excluded tables: must NOT appear in export, and target's rows must survive restore.
    await db.mcpCommitReceipt.create({
      data: {
        userId: source.id,
        previewTokenHash: 'src-receipt-hash',
        toolName: 'test_tool',
        resultJson: { ok: true },
        expiresAt: new Date('2027-01-01T00:00:00.000Z'),
      },
    });
    await db.wearableConnection.create({
      data: {
        userId: source.id,
        provider: 'GOOGLE_HEALTH_V4',
        status: 'DISCONNECTED',
      },
    });

    actAs(source.id);
    const dumpRes = await getBackup();
    expect(dumpRes.status).toBe(200);
    const dump = await dumpRes.json();

    expect(dump.version).toBe(19);
    expect(dump.profile.coachNote).toBe('Watch left shoulder on incline press.');
    expect(dump.profile.timezone).toBe('Asia/Kolkata');
    expect(dump.profile.wearableIngestMode).toBe('MUSE_ORCHESTRATED');
    expect(dump.phases[0].linkedProgramName).toBe('Hypertrophy Block A');
    expect(dump.phases[0]).not.toHaveProperty('linkedProgramId');
    expect(dump).not.toHaveProperty('mcpCommitReceipts');
    expect(dump).not.toHaveProperty('wearableConnections');

    // Restore into a second user account that has its own receipt & wearable connection.
    const target = await db.user.create({
      data: { email: 'v19-target@test.dev', passwordHash: 'tgt-hash' },
    });
    await db.mcpCommitReceipt.create({
      data: {
        userId: target.id,
        previewTokenHash: 'tgt-keep-receipt',
        toolName: 'keep_tool',
        resultJson: { kept: true },
        expiresAt: new Date('2027-01-01T00:00:00.000Z'),
      },
    });
    await db.wearableConnection.create({
      data: {
        userId: target.id,
        provider: 'GOOGLE_HEALTH_V4',
        status: 'DISCONNECTED',
      },
    });

    actAs(target.id);
    const restoreRes = await postBackup(jsonReq({ payload: dump, confirmReplace: true }));
    expect(restoreRes.status).toBe(200);

    const tgtUser = await db.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(tgtUser.email).toBe('v19-target@test.dev');
    expect(tgtUser.passwordHash).toBe('tgt-hash');
    expect(tgtUser.coachNote).toBe('Watch left shoulder on incline press.');
    expect(tgtUser.timezone).toBe('Asia/Kolkata');

    const tgtEx = await db.exercise.findFirstOrThrow({
      where: { userId: target.id, name: 'Incline Bench' },
      include: { muscleCredits: true },
    });
    expect(tgtEx.id).not.toBe(ex.id);
    expect(tgtEx.muscleCredits).toHaveLength(2);

    const tgtProgram = await db.program.findFirstOrThrow({
      where: { userId: target.id, name: 'Hypertrophy Block A' },
    });
    const tgtPhase = await db.phase.findFirstOrThrow({ where: { userId: target.id } });
    expect(tgtPhase.linkedProgramId).toBe(tgtProgram.id);
    expect(tgtPhase.linkedProgramId).not.toBe(program.id);

    expect(await db.volumeTarget.count({ where: { userId: target.id } })).toBe(1);
    expect(await db.bodyMeasurement.count({ where: { userId: target.id } })).toBe(1);
    const tgtBw = await db.bodyweightEntry.findFirstOrThrow({ where: { userId: target.id } });
    expect(tgtBw).toMatchObject({ fasted: true, scaleBodyFatPct: 14.2, source: 'MUSE_MCP' });
    expect(await db.nutritionLog.count({ where: { userId: target.id } })).toBe(1);
    const tgtBio = await db.biometricRecoveryLog.findFirstOrThrow({ where: { userId: target.id } });
    expect(tgtBio.manualLockedFields).toEqual(['sleepDurationMins']);
    expect(await db.subjectiveCheckIn.count({ where: { userId: target.id } })).toBe(1);
    expect(await db.dailyActivityLog.count({ where: { userId: target.id } })).toBe(1);
    expect(await db.dayContextTag.count({ where: { userId: target.id } })).toBe(1);
    expect(await db.periodRollup.count({ where: { userId: target.id } })).toBe(1);
    expect(await db.metaRulePolicy.count({ where: { userId: target.id } })).toBe(1);

    const tgtLedger = await db.adjustmentLedger.findMany({
      where: { userId: target.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(tgtLedger).toHaveLength(2);
    expect(tgtLedger[0]!.revertedById).toBe(tgtLedger[1]!.id);
    expect(tgtLedger[0]!.revertedById).not.toBe(adj2.id);

    // Target's excluded tables survived untouched.
    expect(
      await db.mcpCommitReceipt.count({
        where: { userId: target.id, previewTokenHash: 'tgt-keep-receipt' },
      }),
    ).toBe(1);
    expect(await db.wearableConnection.count({ where: { userId: target.id } })).toBe(1);
  });
});
