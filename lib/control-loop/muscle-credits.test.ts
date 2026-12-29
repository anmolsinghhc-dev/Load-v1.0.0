import { describe, expect, it } from 'vitest';
import { EXERCISE_CATALOG } from '@/lib/exercise-catalog';
import {
  buildDefaultMuscleCreditRows,
  DEFAULT_COMPOUND_MUSCLE_CREDITS,
} from './muscle-credits';

describe('default compound muscle credits', () => {
  it('references only exact EXERCISE_CATALOG names and valid credit factors', () => {
    const catalogNames = new Set(EXERCISE_CATALOG.map((ex) => ex.name));
    for (const [name, credits] of Object.entries(DEFAULT_COMPOUND_MUSCLE_CREDITS)) {
      expect(catalogNames.has(name), `Missing catalog exercise: ${name}`).toBe(true);
      for (const [muscle, factor] of Object.entries(credits)) {
        expect(factor, `${name}.${muscle}`).toBeGreaterThan(0);
        expect(factor, `${name}.${muscle}`).toBeLessThanOrEqual(1.0);
      }
    }
  });

  it('builds rows only for matching catalog exercises', () => {
    const rows = buildDefaultMuscleCreditRows([
      { id: 'ex-1', name: 'Barbell bench press' },
      { id: 'ex-2', name: 'Custom Isolation Curl' },
    ]);
    expect(rows).toEqual([
      { exerciseId: 'ex-1', muscleGroup: 'CHEST', creditFactor: 1.0 },
      { exerciseId: 'ex-1', muscleGroup: 'SHOULDERS_FRONT', creditFactor: 0.5 },
      { exerciseId: 'ex-1', muscleGroup: 'TRICEPS', creditFactor: 0.5 },
    ]);
  });
});
