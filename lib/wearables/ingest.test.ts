import { describe, expect, it } from 'vitest';
import { BIOMETRIC_LOCKABLE_FIELDS } from '@/lib/schemas/control-loop';
import { computePayloadHash, mergeLockedRow } from './ingest';

describe('wearable ingestion mergeLockedRow', () => {
  it('merges partial fields, leaves undefined untouched, and clears explicit null', () => {
    const res = mergeLockedRow({
      existing: {
        sleepDurationMins: 420,
        hrvRmssdMs: 65,
        restingHrBpm: 54,
        lastPayloadHash: 'old',
      },
      existingLockedFields: [],
      incoming: {
        sleepDurationMins: 450,
        restingHrBpm: null,
      },
      allowedFields: BIOMETRIC_LOCKABLE_FIELDS,
      source: 'MUSE_MCP',
    });

    expect(res.changed).toBe(true);
    expect(res.merged.sleepDurationMins).toBe(450);
    expect(res.merged.hrvRmssdMs).toBe(65);
    expect(res.merged.restingHrBpm).toBeNull();
    expect(res.skippedLockedFields).toEqual([]);
  });

  it('protects manualLockedFields from automated syncs unless forceOverwrite or unlockFields is passed', () => {
    const existing = {
      sleepDurationMins: 400,
      hrvRmssdMs: 60,
      lastPayloadHash: 'prev',
    };

    const blocked = mergeLockedRow({
      existing,
      existingLockedFields: ['sleepDurationMins'],
      incoming: { sleepDurationMins: 480, hrvRmssdMs: 70 },
      allowedFields: BIOMETRIC_LOCKABLE_FIELDS,
      source: 'MUSE_MCP',
    });
    expect(blocked.merged.sleepDurationMins).toBe(400);
    expect(blocked.merged.hrvRmssdMs).toBe(70);
    expect(blocked.skippedLockedFields).toEqual(['sleepDurationMins']);
    expect(blocked.nextLockedFields).toEqual(['sleepDurationMins']);

    const forced = mergeLockedRow({
      existing,
      existingLockedFields: ['sleepDurationMins'],
      incoming: { sleepDurationMins: 480 },
      allowedFields: BIOMETRIC_LOCKABLE_FIELDS,
      source: 'MUSE_MCP',
      forceOverwrite: true,
    });
    expect(forced.merged.sleepDurationMins).toBe(480);
    expect(forced.skippedLockedFields).toEqual([]);
    expect(forced.nextLockedFields).toEqual(['sleepDurationMins']);

    const unlocked = mergeLockedRow({
      existing,
      existingLockedFields: ['sleepDurationMins'],
      incoming: { sleepDurationMins: 480 },
      allowedFields: BIOMETRIC_LOCKABLE_FIELDS,
      source: 'MUSE_MCP',
      unlockFields: ['sleepDurationMins'],
    });
    expect(unlocked.merged.sleepDurationMins).toBe(480);
    expect(unlocked.nextLockedFields).toEqual([]);
  });

  it('locks manually edited columns when source is MANUAL_UI and ignores non-allowlisted lock names', () => {
    const res = mergeLockedRow({
      existing: null,
      existingLockedFields: ['id', 'userId'],
      incoming: { sleepDurationMins: 410, restingHrBpm: 56 },
      allowedFields: BIOMETRIC_LOCKABLE_FIELDS,
      source: 'MANUAL_UI',
      unlockFields: ['userId'],
    });

    expect(res.nextLockedFields).toEqual(['sleepDurationMins', 'restingHrBpm']);
    expect(res.nextLockedFields).not.toContain('id');
    expect(res.nextLockedFields).not.toContain('userId');
  });

  it('detects no-op payloads via deterministic lastPayloadHash', () => {
    const first = mergeLockedRow({
      existing: null,
      existingLockedFields: [],
      incoming: { hrvRmssdMs: 62, restingHrBpm: 53 },
      allowedFields: BIOMETRIC_LOCKABLE_FIELDS,
      source: 'MUSE_MCP',
    });
    const second = mergeLockedRow({
      existing: { ...first.merged, lastPayloadHash: first.payloadHash },
      existingLockedFields: first.nextLockedFields,
      incoming: { restingHrBpm: 53, hrvRmssdMs: 62 },
      allowedFields: BIOMETRIC_LOCKABLE_FIELDS,
      source: 'MUSE_MCP',
    });

    expect(second.payloadHash).toBe(first.payloadHash);
    expect(second.changed).toBe(false);
    expect(computePayloadHash({ b: 2, a: 1 })).toBe(computePayloadHash({ a: 1, b: 2 }));
  });
});
