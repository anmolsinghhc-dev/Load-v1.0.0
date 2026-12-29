import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { getCurrentUserId } from '@/lib/auth';

vi.mock('@/lib/auth', () => ({ getCurrentUserId: vi.fn() }));
const mockUserId = vi.mocked(getCurrentUserId);

import {
  GET as getBlueprint,
  POST as postBlueprint,
} from '@/app/api/control-loop/blueprint/route';
import {
  GET as getGoals,
  POST as postGoal,
} from '@/app/api/control-loop/goals/route';
import {
  GET as getGoal,
  PATCH as patchGoal,
  DELETE as deleteGoal,
} from '@/app/api/control-loop/goals/[id]/route';
import {
  GET as getPhases,
  POST as postPhase,
} from '@/app/api/control-loop/phases/route';
import {
  GET as getPhase,
  PATCH as patchPhase,
  DELETE as deletePhase,
} from '@/app/api/control-loop/phases/[id]/route';
import {
  GET as getPhaseTargets,
  POST as postPhaseTarget,
} from '@/app/api/control-loop/phases/[id]/targets/route';
import { POST as postPhaseTransition } from '@/app/api/control-loop/phases/[id]/transition/route';
import { GET as getAudit } from '@/app/api/control-loop/audit/route';
import {
  GET as getNutrition,
  POST as postNutrition,
} from '@/app/api/control-loop/nutrition/route';
import {
  GET as getRecovery,
  POST as postRecovery,
} from '@/app/api/control-loop/recovery/route';
import {
  GET as getContextTags,
  POST as postContextTag,
} from '@/app/api/control-loop/context-tags/route';
import {
  GET as getMeasurements,
  POST as postMeasurements,
} from '@/app/api/control-loop/measurements/route';
import {
  GET as getMetaPolicy,
  POST as postMetaPolicy,
} from '@/app/api/control-loop/meta-policy/route';
import { GET as getAdjustments } from '@/app/api/control-loop/adjustments/route';
import { POST as postRevertAdjustment } from '@/app/api/control-loop/adjustments/[id]/revert/route';
import { GET as getWearables } from '@/app/api/integrations/wearables/route';
import { PATCH as patchWearableMode } from '@/app/api/integrations/wearables/mode/route';
import { STARTER_META_POLICY_RULES } from '@/lib/schemas/control-loop';
import { userLocalToday, addLocalDays } from '@/lib/control-loop/dates';

function actAs(userId: string | null) {
  mockUserId.mockResolvedValue(userId);
}

function jsonReq(method: string, url: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

function sampleTarget(dailyKcalTarget = 2200) {
  return {
    dailyKcalTarget,
    proteinTargetG: 170,
    carbsTargetG: 220,
    fatTargetG: 70,
    weeklySessionsTarget: 4,
    muscleVolumeTargets: { CHEST: { targetSets: 14, minMev: 10, maxMrv: 20 } },
    dailyStepsTarget: 10000,
    weeklyCardioMinsTarget: 60,
    targetWeeklyWeightDeltaKg: -0.5,
  };
}

describe('control-loop REST APIs & cross-user isolation', () => {
  beforeEach(() => {
    mockUserId.mockReset();
  });

  it('rejects unauthenticated requests with 401', async () => {
    actAs(null);
    expect((await getBlueprint(new Request('http://test.local/api/control-loop/blueprint'))).status).toBe(401);
    expect((await getAudit(new Request('http://test.local/api/control-loop/audit'))).status).toBe(401);
    expect((await getWearables(new Request('http://test.local/api/integrations/wearables'))).status).toBe(401);
    expect(
      (
        await patchWearableMode(
          jsonReq('PATCH', 'http://test.local/api/integrations/wearables/mode', {
            mode: 'MUSE_ORCHESTRATED',
          }),
        )
      ).status,
    ).toBe(401);
  });

  it('enforces strict cross-user ownership across every parameterized and body-addressed control-loop route', async () => {
    const [owner, stranger] = await Promise.all([
      db.user.create({
        data: {
          email: 'cl-rest-owner@test.dev',
          passwordHash: 'x',
          timezone: 'UTC',
          sex: 'MALE',
          heightCm: 180,
          bodyweight: 80,
        },
      }),
      db.user.create({
        data: {
          email: 'cl-rest-stranger@test.dev',
          passwordHash: 'x',
          timezone: 'UTC',
          sex: 'MALE',
          heightCm: 175,
          bodyweight: 75,
        },
      }),
    ]);

    const ownerProgram = await db.program.create({
      data: { userId: owner.id, name: 'Owner PPL', phase: 'Cut' },
    });
    const strangerProgram = await db.program.create({
      data: { userId: stranger.id, name: 'Stranger UL', phase: 'Bulk' },
    });

    const today = userLocalToday('UTC');
    const startDate = addLocalDays(today, -14);
    const phase1End = addLocalDays(today, 14);
    const phase2Start = addLocalDays(today, 15);
    const phase2End = addLocalDays(today, 28);

    // Owner creates blueprint with 2 phases.
    actAs(owner.id);
    const createRes = await postBlueprint(
      jsonReq('POST', 'http://test.local/api/control-loop/blueprint', {
        goal: {
          name: 'Spring Cut',
          goalType: 'CUT',
          startDate,
          targetWeightKg: 75,
        },
        phases: [
          {
            name: 'Cut 1',
            phaseType: 'CUT',
            sequenceOrder: 1,
            startDate,
            plannedEndDate: phase1End,
            linkedProgramId: ownerProgram.id,
            exitCriteria: [{ criterion: 'TARGET_WEIGHT_KG', required: true, target: 75 }],
            initialTarget: sampleTarget(2200),
          },
          {
            name: 'Maintenance',
            phaseType: 'MAINTENANCE',
            sequenceOrder: 2,
            startDate: phase2Start,
            plannedEndDate: phase2End,
            exitCriteria: [],
            initialTarget: sampleTarget(2600),
          },
        ],
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      goal: { id: string };
      phases: Array<{ id: string }>;
    };
    const goalId = created.goal.id;
    const phase1Id = created.phases[0]!.id;
    const phase2Id = created.phases[1]!.id;

    // Owner adjusts target so there is a revertible AdjustmentLedger row.
    const adjRes = await postPhaseTarget(
      jsonReq('POST', `http://test.local/api/control-loop/phases/${phase1Id}/targets`, {
        effectiveFrom: today,
        patch: { dailyKcalTarget: 2100 },
        rationale: 'Tighten cut by 100 kcal.',
      }),
      idParams(phase1Id),
    );
    expect(adjRes.status).toBe(201);
    const adjBody = (await adjRes.json()) as { adjustmentLedgerId: string };

    // Act as stranger: every access to owner resources must return 404.
    actAs(stranger.id);

    expect(
      (await getGoal(new Request('http://test.local/api/control-loop/goals/x'), idParams(goalId)))
        .status,
    ).toBe(404);
    expect(
      (
        await patchGoal(
          jsonReq('PATCH', 'http://test.local/api/control-loop/goals/x', { name: 'Hijack' }),
          idParams(goalId),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await deleteGoal(
          new Request('http://test.local/api/control-loop/goals/x', { method: 'DELETE' }),
          idParams(goalId),
        )
      ).status,
    ).toBe(404);

    expect(
      (await getPhases(new Request(`http://test.local/api/control-loop/phases?goalId=${goalId}`)))
        .status,
    ).toBe(404);
    expect(
      (
        await postPhase(
          jsonReq('POST', 'http://test.local/api/control-loop/phases', {
            goalId,
            name: 'Injected',
            phaseType: 'CUT',
            sequenceOrder: 9,
            startDate: addLocalDays(today, 30),
            plannedEndDate: addLocalDays(today, 45),
            exitCriteria: [],
            initialTarget: sampleTarget(2000),
          }),
        )
      ).status,
    ).toBe(404);

    expect(
      (await getPhase(new Request('http://test.local/api/control-loop/phases/x'), idParams(phase1Id)))
        .status,
    ).toBe(404);
    expect(
      (
        await patchPhase(
          jsonReq('PATCH', 'http://test.local/api/control-loop/phases/x', { name: 'Hijack' }),
          idParams(phase1Id),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await deletePhase(
          new Request('http://test.local/api/control-loop/phases/x', { method: 'DELETE' }),
          idParams(phase2Id),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await getPhaseTargets(
          new Request('http://test.local/api/control-loop/phases/x/targets'),
          idParams(phase1Id),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await postPhaseTarget(
          jsonReq('POST', 'http://test.local/api/control-loop/phases/x/targets', {
            effectiveFrom: today,
            patch: { dailyKcalTarget: 1500 },
            rationale: 'Malicious edit.',
          }),
          idParams(phase1Id),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await postPhaseTransition(
          jsonReq('POST', 'http://test.local/api/control-loop/phases/x/transition', {
            actualEndDate: today,
            rationale: 'Malicious transition.',
          }),
          idParams(phase1Id),
        )
      ).status,
    ).toBe(404);

    expect(
      (await getAudit(new Request(`http://test.local/api/control-loop/audit?phaseId=${phase1Id}`)))
        .status,
    ).toBe(404);

    // Stranger cannot link owner's program in blueprint POST.
    expect(
      (
        await postBlueprint(
          jsonReq('POST', 'http://test.local/api/control-loop/blueprint', {
            goal: { name: 'Sneaky', goalType: 'CUT', startDate },
            phases: [
              {
                name: 'P1',
                phaseType: 'CUT',
                sequenceOrder: 1,
                startDate,
                plannedEndDate: phase1End,
                linkedProgramId: ownerProgram.id,
                exitCriteria: [],
                initialTarget: sampleTarget(2000),
              },
            ],
          }),
        )
      ).status,
    ).toBe(404);

    // Stranger cannot revert owner's adjustment ledger row.
    expect(
      (
        await postRevertAdjustment(
          jsonReq(
            'POST',
            `http://test.local/api/control-loop/adjustments/${adjBody.adjustmentLedgerId}/revert`,
            { rationale: 'Hijack revert.' },
          ),
          idParams(adjBody.adjustmentLedgerId),
        )
      ).status,
    ).toBe(404);

    // Owner cannot link stranger's program via PATCH phase.
    actAs(owner.id);
    expect(
      (
        await patchPhase(
          jsonReq('PATCH', `http://test.local/api/control-loop/phases/${phase1Id}`, {
            linkedProgramId: strangerProgram.id,
          }),
          idParams(phase1Id),
        )
      ).status,
    ).toBe(404);

    // Owner can revert their own latest nutrition adjustment.
    const revertRes = await postRevertAdjustment(
      jsonReq(
        'POST',
        `http://test.local/api/control-loop/adjustments/${adjBody.adjustmentLedgerId}/revert`,
        { rationale: 'Undo cut tightening.' },
      ),
      idParams(adjBody.adjustmentLedgerId),
    );
    expect(revertRes.status).toBe(200);
    const revertBody = (await revertRes.json()) as { revertedAdjustmentId: string };
    expect(revertBody.revertedAdjustmentId).toBe(adjBody.adjustmentLedgerId);

    // Owner can still transition phase1 -> phase2.
    const transRes = await postPhaseTransition(
      jsonReq('POST', `http://test.local/api/control-loop/phases/${phase1Id}/transition`, {
        nextPhaseId: phase2Id,
        actualEndDate: today,
        rationale: 'Ready for maintenance.',
      }),
      idParams(phase1Id),
    );
    expect(transRes.status).toBe(200);

    // Verify owner's goals list does not leak to stranger.
    actAs(stranger.id);
    const strangerGoals = (await (await getGoals()).json()) as { goals: unknown[] };
    expect(strangerGoals.goals).toHaveLength(0);
  });

  it('supports manual check-ins with MANUAL_UI field locking, audit, policy, and wearables mode', async () => {
    const user = await db.user.create({
      data: {
        email: 'cl-rest-flow@test.dev',
        passwordHash: 'x',
        timezone: 'UTC',
        sex: 'MALE',
        heightCm: 178,
        bodyweight: 81,
      },
    });
    actAs(user.id);
    const today = userLocalToday('UTC');

    // Empty audit returns active: false cleanly (no 500).
    const emptyAudit = (
      await (await getAudit(new Request('http://test.local/api/control-loop/audit'))).json()
    ) as { active: boolean; snapshot: unknown };
    expect(emptyAudit.active).toBe(false);
    expect(emptyAudit.snapshot).toBeNull();

    // Seed goal & phase.
    const bpRes = await postBlueprint(
      jsonReq('POST', 'http://test.local/api/control-loop/blueprint', {
        goal: { name: 'Recomp', goalType: 'RECOMP', startDate: addLocalDays(today, -14) },
        phases: [
          {
            name: 'Base',
            phaseType: 'RECOMP',
            sequenceOrder: 1,
            startDate: addLocalDays(today, -14),
            plannedEndDate: addLocalDays(today, 42),
            exitCriteria: [],
            initialTarget: sampleTarget(2400),
          },
        ],
      }),
    );
    expect(bpRes.status).toBe(201);

    // Nutrition check-in.
    expect(
      (
        await postNutrition(
          jsonReq('POST', 'http://test.local/api/control-loop/nutrition', {
            entries: [{ date: today, calories: 2350, proteinG: 175, carbsG: 240, fatG: 75 }],
          }),
        )
      ).status,
    ).toBe(200);
    const nutGet = (
      await (await getNutrition(new Request('http://test.local/api/control-loop/nutrition?days=7'))).json()
    ) as { entries: Array<{ calories: number; source: string }> };
    expect(nutGet.entries[0]).toMatchObject({ calories: 2350, source: 'MANUAL_UI' });

    // Recovery check-in locks edited biometric fields via MANUAL_UI.
    expect(
      (
        await postRecovery(
          jsonReq('POST', 'http://test.local/api/control-loop/recovery', {
            entries: [
              {
                date: today,
                biometrics: { sleepDurationMins: 460, hrvRmssdMs: 68 },
                subjective: { energyScore: 4, sleepQuality: 4, sorenessScore: 2, stressScore: 2 },
                activity: { steps: 9500 },
              },
            ],
          }),
        )
      ).status,
    ).toBe(200);
    const recGet = (
      await (await getRecovery(new Request('http://test.local/api/control-loop/recovery?days=7'))).json()
    ) as {
      biometrics: Array<{ manualLockedFields: string[]; source: string }>;
      activity: Array<{ manualLockedFields: string[]; source: string }>;
    };
    expect(recGet.biometrics[0]!.source).toBe('MANUAL_UI');
    expect(recGet.biometrics[0]!.manualLockedFields).toEqual(
      expect.arrayContaining(['sleepDurationMins', 'hrvRmssdMs']),
    );
    expect(recGet.activity[0]!.manualLockedFields).toContain('steps');

    // Context tag.
    expect(
      (
        await postContextTag(
          jsonReq('POST', 'http://test.local/api/control-loop/context-tags', {
            action: 'upsert',
            date: today,
            tag: 'TRAVEL',
            excludeFromTdee: true,
            excludeFromBaseline: true,
          }),
        )
      ).status,
    ).toBe(200);
    const tagsGet = (
      await (await getContextTags(new Request('http://test.local/api/control-loop/context-tags?days=7'))).json()
    ) as { tags: Array<{ tag: string }> };
    expect(tagsGet.tags[0]!.tag).toBe('TRAVEL');

    // Measurements: weigh-in + Navy tape + muscle sizes.
    const measPost = await postMeasurements(
      jsonReq('POST', 'http://test.local/api/control-loop/measurements', {
        weighIns: [{ date: today, weightKg: 80.4, fasted: true }],
        bodyComp: [{ date: today, waistNavelCm: 84, neckCm: 38 }],
        muscleSizes: [
          {
            date: today,
            measurementState: 'COLD_RELAXED',
            chestCm: 104,
            leftArmCm: 38,
            rightArmCm: 38.5,
          },
        ],
      }),
    );
    expect(measPost.status).toBe(201);
    const measGet = (
      await (await getMeasurements(new Request('http://test.local/api/control-loop/measurements?days=30'))).json()
    ) as { bodyCompSeries: Array<{ navyBfPct: number | null }> };
    expect(measGet.bodyCompSeries).toHaveLength(1);
    expect(measGet.bodyCompSeries[0]!.navyBfPct).toBeGreaterThan(5);

    // Meta policy upsert + adjustments read.
    expect(
      (
        await postMetaPolicy(
          jsonReq('POST', 'http://test.local/api/control-loop/meta-policy', {
            name: 'Custom Policy',
            rules: STARTER_META_POLICY_RULES,
            rationale: 'Establish baseline policy.',
          }),
        )
      ).status,
    ).toBe(201);
    expect((await getMetaPolicy()).status).toBe(200);
    const adjs = (
      await (await getAdjustments(new Request('http://test.local/api/control-loop/adjustments'))).json()
    ) as { adjustments: { entries: unknown[] } };
    expect(adjs.adjustments.entries.length).toBeGreaterThanOrEqual(2);

    // Active audit returns computed snapshot.
    const auditRes = await getAudit(new Request('http://test.local/api/control-loop/audit?windowDays=14'));
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as { active: boolean; snapshot: { schemaVersion: number } };
    expect(auditBody.active).toBe(true);
    expect(auditBody.snapshot.schemaVersion).toBe(1);

    // Wearables GET & PATCH mode (DIRECT_PROVIDER_SYNC rejected as provisioned/inactive).
    const wGet = await getWearables(new Request('http://test.local/api/integrations/wearables'));
    expect(wGet.status).toBe(200);
    const wBody = (await wGet.json()) as { wearableIngestMode: string; directSyncAvailable: boolean };
    expect(wBody.wearableIngestMode).toBe('MUSE_ORCHESTRATED');
    expect(wBody.directSyncAvailable).toBe(false);

    expect(
      (
        await patchWearableMode(
          jsonReq('PATCH', 'http://test.local/api/integrations/wearables/mode', {
            mode: 'DIRECT_PROVIDER_SYNC',
          }),
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await patchWearableMode(
          jsonReq('PATCH', 'http://test.local/api/integrations/wearables/mode', {
            mode: 'MUSE_ORCHESTRATED',
          }),
        )
      ).status,
    ).toBe(200);
  });
});
