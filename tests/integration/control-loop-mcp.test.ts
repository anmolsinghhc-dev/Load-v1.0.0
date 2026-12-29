import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/lib/db';
import { createLoadMcpServer } from '@/lib/mcp/server';
import { MCP_SCOPES, type McpScope } from '@/lib/mcp/scopes';
import { resetCommitReceiptSweepThrottle } from '@/lib/mcp/control-loop-tools';
import { resetMcpWriteAuditThrottles } from '@/lib/mcp/write-audit';
import { resetRateLimits } from '@/lib/rate-limit';
import { STARTER_META_POLICY_RULES } from '@/lib/schemas/control-loop';
import { localDateToUtcDate, userLocalToday } from '@/lib/control-loop/dates';

const openServers: Array<ReturnType<typeof createLoadMcpServer>> = [];
const openClients: Client[] = [];

beforeEach(() => {
  resetRateLimits();
  resetMcpWriteAuditThrottles();
  resetCommitReceiptSweepThrottle();
});

afterEach(async () => {
  await Promise.allSettled(openClients.splice(0).map((client) => client.close()));
  await Promise.allSettled(openServers.splice(0).map((server) => server.close()));
});

async function connect(userId: string, tokenId: string, scopes: readonly McpScope[]) {
  const server = createLoadMcpServer({
    principal: { tokenId, userId, scopes },
    baseUrl: 'https://gymcoach.example',
  });
  const client = new Client({ name: 'control-loop-mcp-test', version: '1.0.0' });
  openServers.push(server);
  openClients.push(client);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

const textOf = (response: unknown) =>
  JSON.stringify((response as { content?: unknown }).content ?? '');

function baseTarget(dailyKcalTarget = 2200) {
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

describe('control-loop MCP tools & governance', () => {
  it('enforces read-only get_meta_governance and refuses mutate_meta_governance without meta:write', async () => {
    const user = await db.user.create({
      data: { email: 'cl-meta-readonly@test.dev', passwordHash: 'x', timezone: 'UTC' },
    });
    const readOnly = await connect(user.id, 'tok-ro', []);

    const readRes = await readOnly.callTool({
      name: 'get_meta_governance',
      arguments: { resource: 'both' },
    });
    expect(readRes.isError, textOf(readRes)).toBeFalsy();

    const writeRes = await readOnly.callTool({
      name: 'mutate_meta_governance',
      arguments: {
        confirmed: true,
        mutation: {
          action: 'upsert_policy',
          name: 'Blocked Policy',
          rules: STARTER_META_POLICY_RULES,
          rationale: 'Should be refused',
        },
      },
    });
    expect(writeRes.isError).toBe(true);
    expect(textOf(writeRes)).toMatch(/meta:write/);
  });

  it('runs the full Muse loop with idempotent retry, requireWrite-before-receipt, same-day supersede, revert+reapply, and late-ending phase shift', async () => {
    const user = await db.user.create({
      data: {
        email: 'cl-muse-loop@test.dev',
        passwordHash: 'x',
        timezone: 'UTC',
        sex: 'MALE',
        heightCm: 178,
        bodyweight: 82,
      },
    });
    const allClient = await connect(user.id, 'tok-all', MCP_SCOPES);
    const readOnlyClient = await connect(user.id, 'tok-ro-receipt', []);

    // 1. Create goal with 2 phases (dryRun -> commit -> idempotent replay)
    const goalArgs = {
      goal: {
        name: 'Lean Cut 2026',
        goalType: 'CUT',
        startDate: '2026-11-01',
        targetWeightKg: 76,
      },
      phases: [
        {
          name: 'Cut 1',
          phaseType: 'CUT',
          sequenceOrder: 1,
          startDate: '2026-11-01',
          plannedEndDate: '2026-11-30',
          exitCriteria: [{ criterion: 'TARGET_WEIGHT_KG', required: true, target: 76 }],
          initialTarget: baseTarget(2200),
        },
        {
          name: 'Deload Week',
          phaseType: 'DELOAD',
          sequenceOrder: 2,
          startDate: '2026-12-01',
          plannedEndDate: '2026-12-07',
          exitCriteria: [{ criterion: 'MIN_WEEKS', required: true, target: 1 }],
          initialTarget: baseTarget(2500),
        },
      ],
      correlationId: 'corr-init-1',
    };

    const goalPreview = await allClient.callTool({
      name: 'create_goal_with_phases',
      arguments: { ...goalArgs, dryRun: true },
    });
    expect(goalPreview.isError, textOf(goalPreview)).toBeFalsy();
    const goalPreviewToken = (goalPreview.structuredContent as { previewToken: string }).previewToken;

    const goalCommit = await allClient.callTool({
      name: 'create_goal_with_phases',
      arguments: { ...goalArgs, confirmed: true, previewToken: goalPreviewToken },
    });
    expect(goalCommit.isError, textOf(goalCommit)).toBeFalsy();
    const committedPhases = (
      goalCommit.structuredContent as { phases: Array<{ id: string; name: string }> }
    ).phases;
    const cutPhaseId = committedPhases[0]!.id;
    const deloadPhaseId = committedPhases[1]!.id;

    // requireWrite MUST run BEFORE receipt lookup
    const unauthorizedReplay = await readOnlyClient.callTool({
      name: 'create_goal_with_phases',
      arguments: { ...goalArgs, confirmed: true, previewToken: goalPreviewToken },
    });
    expect(unauthorizedReplay.isError).toBe(true);
    expect(textOf(unauthorizedReplay)).toMatch(/blueprint:write/);

    // Authorized HTTP retry with same previewToken returns idempotentReplay: true
    const replay = await allClient.callTool({
      name: 'create_goal_with_phases',
      arguments: { ...goalArgs, confirmed: true, previewToken: goalPreviewToken },
    });
    expect(replay.isError, textOf(replay)).toBeFalsy();
    expect((replay.structuredContent as { idempotentReplay?: boolean }).idempotentReplay).toBe(true);
    expect(await db.goal.count({ where: { userId: user.id } })).toBe(1);

    // 2. Sync nutrition, recovery (manual lock respected, no fake sleepQuality), and weigh-in
    const nutRes = await allClient.callTool({
      name: 'sync_nutrition_logs',
      arguments: {
        confirmed: true,
        entries: [{ date: '2026-11-10', calories: 2180, proteinG: 175, carbsG: 210, fatG: 68 }],
      },
    });
    expect(nutRes.isError, textOf(nutRes)).toBeFalsy();
    expect((nutRes.structuredContent as { upsertedCount: number }).upsertedCount).toBe(1);

    await db.biometricRecoveryLog.create({
      data: {
        userId: user.id,
        date: localDateToUtcDate('2026-11-10'),
        sleepDurationMins: 430,
        manualLockedFields: ['sleepDurationMins'],
        source: 'MANUAL_UI',
      },
    });
    const recRes = await allClient.callTool({
      name: 'sync_recovery_and_activity',
      arguments: {
        confirmed: true,
        entries: [
          {
            date: '2026-11-10',
            biometrics: { sleepDurationMins: 500, hrvRmssdMs: 68 },
            subjective: { energyScore: 4 }, // no sleepQuality -> must NOT create ReadinessCheckin
          },
        ],
      },
    });
    expect(recRes.isError, textOf(recRes)).toBeFalsy();
    const bioRow = await db.biometricRecoveryLog.findFirstOrThrow({ where: { userId: user.id } });
    expect(bioRow.sleepDurationMins).toBe(430);
    expect(bioRow.hrvRmssdMs).toBe(68);
    expect(await db.readinessCheckin.count({ where: { userId: user.id } })).toBe(0);

    // Weigh-in syncs User.bodyweight via mutateBodyweightHistory()
    const measRes = await allClient.callTool({
      name: 'log_measurements',
      arguments: {
        confirmed: true,
        weighIns: [{ date: '2026-11-10', weightKg: 80.5 }],
        bodyComp: [{ date: '2026-11-10', waistNavelCm: 84, neckCm: 39 }],
      },
    });
    expect(measRes.isError, textOf(measRes)).toBeFalsy();
    const updatedUser = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updatedUser.bodyweight).toBe(80.5);

    // 3. Same-day target supersede + backdate refusal + revert & re-apply non-collision
    const backdate = await allClient.callTool({
      name: 'propose_or_commit_target_adjustment',
      arguments: {
        dryRun: true,
        phaseId: cutPhaseId,
        effectiveFrom: '2026-10-31',
        patch: { dailyKcalTarget: 2050 },
        rationale: 'Too early',
      },
    });
    expect(backdate.isError).toBe(true);
    expect(textOf(backdate)).toMatch(/backdate/i);

    const adjArgs = {
      phaseId: cutPhaseId,
      effectiveFrom: '2026-11-01', // same-day supersede
      patch: { dailyKcalTarget: 2000 },
      rationale: 'Tighten cut slightly',
    };
    const adjDry = await allClient.callTool({
      name: 'propose_or_commit_target_adjustment',
      arguments: { ...adjArgs, dryRun: true },
    });
    expect(adjDry.isError, textOf(adjDry)).toBeFalsy();
    const adjToken1 = (adjDry.structuredContent as { previewToken: string }).previewToken;
    const adjCommit = await allClient.callTool({
      name: 'propose_or_commit_target_adjustment',
      arguments: { ...adjArgs, confirmed: true, previewToken: adjToken1 },
    });
    expect(adjCommit.isError, textOf(adjCommit)).toBeFalsy();
    const adjId = (adjCommit.structuredContent as { adjustmentLedgerId: string }).adjustmentLedgerId;
    expect((adjCommit.structuredContent as { sameDaySupersede: boolean }).sameDaySupersede).toBe(true);

    // Revert adjustment via compensating version
    const revArgs = {
      mutation: {
        action: 'revert_adjustment',
        adjustmentId: adjId,
        rationale: 'Undo test change',
      },
    };
    const revDry = await allClient.callTool({
      name: 'mutate_meta_governance',
      arguments: { ...revArgs, dryRun: true },
    });
    const revToken = (revDry.structuredContent as { previewToken: string }).previewToken;
    const revCommit = await allClient.callTool({
      name: 'mutate_meta_governance',
      arguments: { ...revArgs, confirmed: true, previewToken: revToken },
    });
    expect(revCommit.isError, textOf(revCommit)).toBeFalsy();

    // Re-previewing after revert MUST produce a fresh previewToken.
    // revert_adjustment anchors the compensating target at max(today, current.effectiveFrom),
    // so re-apply on or after that date to avoid hitting the backdate guard.
    const todayStr = userLocalToday('UTC');
    const reapplyEffectiveFrom =
      todayStr > adjArgs.effectiveFrom ? todayStr : adjArgs.effectiveFrom;
    const adjDry2 = await allClient.callTool({
      name: 'propose_or_commit_target_adjustment',
      arguments: { ...adjArgs, effectiveFrom: reapplyEffectiveFrom, dryRun: true },
    });
    expect(adjDry2.isError, textOf(adjDry2)).toBeFalsy();
    const adjToken2 = (adjDry2.structuredContent as { previewToken: string }).previewToken;
    expect(adjToken2).not.toBe(adjToken1);

    // 4. Transition late-ending phase (2026-12-03 > Deload Week start 2026-12-01) -> shifts forward + syncs deloadUntil
    const transArgs = {
      currentPhaseId: cutPhaseId,
      nextPhaseId: deloadPhaseId,
      actualEndDate: '2026-12-03',
      rationale: 'Cut ran 3 days long; shift deload forward.',
    };
    const transDry = await allClient.callTool({
      name: 'transition_phase',
      arguments: { ...transArgs, dryRun: true },
    });
    expect(transDry.isError, textOf(transDry)).toBeFalsy();
    const transToken = (transDry.structuredContent as { previewToken: string }).previewToken;
    const transCommit = await allClient.callTool({
      name: 'transition_phase',
      arguments: { ...transArgs, confirmed: true, previewToken: transToken },
    });
    expect(transCommit.isError, textOf(transCommit)).toBeFalsy();
    expect(transCommit.structuredContent).toMatchObject({
      nextPhaseShifted: true,
      shiftedStartDate: '2026-12-04',
      shiftedPlannedEndDate: '2026-12-10',
    });
    const afterDeloadUser = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(afterDeloadUser.deloadUntil).not.toBeNull();
  });
});
