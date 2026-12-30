'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, RefreshCw, Save } from 'lucide-react';
import { toast } from 'sonner';
import type { Sex } from '@/lib/prisma-client';
import { computeNavyBodyFatPct } from '@/lib/control-loop/body-math';
import { addLocalDays, userLocalToday } from '@/lib/control-loop/dates';
import {
  DailyDataPanel,
  SourceBadge,
  type StoredActivityRow,
  type StoredBiometricRow,
  type StoredContextTagRow,
  type StoredNutritionRow,
  type StoredRawMeasurementRow,
  type StoredSubjectiveRow,
  type StoredWeighInRow,
} from '@/components/control-loop/daily-data-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

type TabId = 'daily' | 'weekly' | 'biweekly';

const CONTEXT_TAGS = ['NONE', 'ILLNESS', 'TRAVEL', 'DELOAD', 'INJURY', 'REFEED', 'ANOMALY'] as const;
const MEASUREMENT_STATES = ['COLD_RELAXED', 'COLD_FLEXED', 'PUMPED_FLEXED'] as const;

interface BodyCompSeriesRow {
  date: string;
  waistNavelCm: number;
  neckCm: number;
  hipCm: number | null;
  navyBfPct: number | null;
  lbmKg: number | null;
  fatMassKg: number | null;
}

interface Props {
  timezone: string;
  sex: Sex | null;
  heightCm: number | null;
}

const strOrEmpty = (v: number | null | undefined): string => (v != null ? String(v) : '');

export function CheckInView({ timezone, sex, heightCm }: Props) {
  const t = useTranslations('controlLoop.checkIn');
  const today = useMemo(() => userLocalToday(timezone), [timezone]);
  const [tab, setTab] = useState<TabId>('daily');
  const [date, setDate] = useState(() => today);
  const [saving, setSaving] = useState(false);
  const [loadingLogs, setLoadingLogs] = useState(true);

  // Stored records across recent window
  const [nutritionRows, setNutritionRows] = useState<StoredNutritionRow[]>([]);
  const [biometricRows, setBiometricRows] = useState<StoredBiometricRow[]>([]);
  const [subjectiveRows, setSubjectiveRows] = useState<StoredSubjectiveRow[]>([]);
  const [activityRows, setActivityRows] = useState<StoredActivityRow[]>([]);
  const [tagRows, setTagRows] = useState<StoredContextTagRow[]>([]);
  const [weighInRows, setWeighInRows] = useState<StoredWeighInRow[]>([]);
  const [bodyCompRows, setBodyCompRows] = useState<BodyCompSeriesRow[]>([]);
  const [rawMeasurements, setRawMeasurements] = useState<StoredRawMeasurementRow[]>([]);

  // Daily fields
  const [weightKg, setWeightKg] = useState('');
  const [fasted, setFasted] = useState(true);
  const [calories, setCalories] = useState('');
  const [proteinG, setProteinG] = useState('');
  const [carbsG, setCarbsG] = useState('');
  const [fatG, setFatG] = useState('');
  const [isCompleteDay, setIsCompleteDay] = useState(true);
  const [sleepDurationMins, setSleepDurationMins] = useState('');
  const [hrvRmssdMs, setHrvRmssdMs] = useState('');
  const [restingHrBpm, setRestingHrBpm] = useState('');
  const [steps, setSteps] = useState('');
  const [energyScore, setEnergyScore] = useState('');
  const [sleepQuality, setSleepQuality] = useState('');
  const [sorenessScore, setSorenessScore] = useState('');
  const [stressScore, setStressScore] = useState('');
  const [contextTag, setContextTag] = useState<string>('NONE');

  // Weekly Navy tape fields
  const [waistNavelCm, setWaistNavelCm] = useState('');
  const [neckCm, setNeckCm] = useState('');
  const [hipCm, setHipCm] = useState('');
  const [waistNarrowestCm, setWaistNarrowestCm] = useState('');

  // Bi-weekly muscle size fields
  const [measurementState, setMeasurementState] = useState<string>('COLD_RELAXED');
  const [shouldersCm, setShouldersCm] = useState('');
  const [chestCm, setChestCm] = useState('');
  const [leftArmCm, setLeftArmCm] = useState('');
  const [rightArmCm, setRightArmCm] = useState('');
  const [glutesCm, setGlutesCm] = useState('');
  const [leftThighCm, setLeftThighCm] = useState('');
  const [rightThighCm, setRightThighCm] = useState('');
  const [leftCalfCm, setLeftCalfCm] = useState('');
  const [rightCalfCm, setRightCalfCm] = useState('');

  const loadAllLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const [nutRes, recRes, tagRes, measRes] = await Promise.all([
        fetch('/api/control-loop/nutrition?days=30'),
        fetch('/api/control-loop/recovery?days=30'),
        fetch('/api/control-loop/context-tags?days=30'),
        fetch('/api/control-loop/measurements?days=90'),
      ]);
      if (nutRes.ok) {
        const j = (await nutRes.json()) as { entries?: StoredNutritionRow[] };
        setNutritionRows(j.entries ?? []);
      }
      if (recRes.ok) {
        const j = (await recRes.json()) as {
          biometrics?: StoredBiometricRow[];
          subjective?: StoredSubjectiveRow[];
          activity?: StoredActivityRow[];
        };
        setBiometricRows(j.biometrics ?? []);
        setSubjectiveRows(j.subjective ?? []);
        setActivityRows(j.activity ?? []);
      }
      if (tagRes.ok) {
        const j = (await tagRes.json()) as { tags?: StoredContextTagRow[] };
        setTagRows(j.tags ?? []);
      }
      if (measRes.ok) {
        const j = (await measRes.json()) as {
          weighIns?: StoredWeighInRow[];
          bodyCompSeries?: BodyCompSeriesRow[];
          rawMeasurements?: StoredRawMeasurementRow[];
        };
        setWeighInRows(j.weighIns ?? []);
        setBodyCompRows(j.bodyCompSeries ?? []);
        setRawMeasurements(j.rawMeasurements ?? []);
      }
    } catch {
      // Non-fatal: form stays usable even if refresh fails
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    void loadAllLogs();
  }, [loadAllLogs]);

  // Selected day snapshots
  const selectedNutrition = useMemo(
    () => nutritionRows.find((r) => r.date === date) ?? null,
    [nutritionRows, date],
  );
  const selectedBiometric = useMemo(
    () => biometricRows.find((r) => r.date === date) ?? null,
    [biometricRows, date],
  );
  const selectedSubjective = useMemo(
    () => subjectiveRows.find((r) => r.date === date) ?? null,
    [subjectiveRows, date],
  );
  const selectedActivity = useMemo(
    () => activityRows.find((r) => r.date === date) ?? null,
    [activityRows, date],
  );
  const selectedWeighIn = useMemo(
    () => weighInRows.find((r) => r.date === date) ?? null,
    [weighInRows, date],
  );
  const selectedTags = useMemo(
    () => tagRows.filter((r) => r.date === date),
    [tagRows, date],
  );

  // Sync form inputs whenever the selected date or stored data changes.
  useEffect(() => {
    if (loadingLogs) return;
    setWeightKg(strOrEmpty(selectedWeighIn?.weightKg));
    setFasted(selectedWeighIn?.fasted ?? true);
    setCalories(strOrEmpty(selectedNutrition?.calories));
    setProteinG(strOrEmpty(selectedNutrition?.proteinG));
    setCarbsG(strOrEmpty(selectedNutrition?.carbsG));
    setFatG(strOrEmpty(selectedNutrition?.fatG));
    setIsCompleteDay(selectedNutrition?.isCompleteDay ?? true);
    setSleepDurationMins(strOrEmpty(selectedBiometric?.sleepDurationMins));
    setHrvRmssdMs(strOrEmpty(selectedBiometric?.hrvRmssdMs));
    setRestingHrBpm(strOrEmpty(selectedBiometric?.restingHrBpm));
    setSteps(strOrEmpty(selectedActivity?.steps));
    setEnergyScore(strOrEmpty(selectedSubjective?.energyScore));
    setSleepQuality(strOrEmpty(selectedSubjective?.sleepQuality));
    setSorenessScore(strOrEmpty(selectedSubjective?.sorenessScore));
    setStressScore(strOrEmpty(selectedSubjective?.stressScore));
    setContextTag('NONE');
  }, [
    date,
    loadingLogs,
    selectedWeighIn,
    selectedNutrition,
    selectedBiometric,
    selectedActivity,
    selectedSubjective,
  ]);

  // 14-day quick switcher strip (oldest -> newest)
  const recentDays = useMemo(() => {
    const nutSet = new Set(nutritionRows.map((r) => r.date));
    const recSet = new Set([
      ...biometricRows.map((r) => r.date),
      ...activityRows.map((r) => r.date),
      ...subjectiveRows.map((r) => r.date),
    ]);
    const wtSet = new Set(weighInRows.map((r) => r.date));
    const tagSet = new Set(tagRows.map((r) => r.date));

    const days: Array<{
      date: string;
      shortDay: string;
      hasNutrition: boolean;
      hasRecovery: boolean;
      hasWeight: boolean;
      hasTag: boolean;
    }> = [];
    for (let i = 13; i >= 0; i--) {
      const d = addLocalDays(today, -i);
      days.push({
        date: d,
        shortDay: d.slice(8),
        hasNutrition: nutSet.has(d),
        hasRecovery: recSet.has(d),
        hasWeight: wtSet.has(d),
        hasTag: tagSet.has(d),
      });
    }
    return days;
  }, [today, nutritionRows, biometricRows, activityRows, subjectiveRows, weighInRows, tagRows]);

  // Muscle circumference entries grouped by date + measurementState
  const groupedMuscleRows = useMemo(() => {
    const map = new Map<
      string,
      {
        date: string;
        state: string;
        source: string;
        items: Array<{ site: string; valueCm: number }>;
      }
    >();
    for (const m of rawMeasurements) {
      if (!m.measurementState) continue;
      const key = `${m.date}|${m.measurementState}`;
      const existing = map.get(key) ?? {
        date: m.date,
        state: m.measurementState,
        source: m.source,
        items: [],
      };
      existing.items.push({ site: m.site, valueCm: m.valueCm });
      map.set(key, existing);
    }
    return Array.from(map.values()).slice(0, 12);
  }, [rawMeasurements]);

  // Live U.S. Navy BF% preview reusing exact R1 body-math service.
  const navyPreview = useMemo(() => {
    const waist = Number(waistNavelCm);
    const neck = Number(neckCm);
    const hip = hipCm.trim() ? Number(hipCm) : undefined;
    if (!Number.isFinite(waist) || waist <= 0 || !Number.isFinite(neck) || neck <= 0) {
      return null;
    }
    return computeNavyBodyFatPct({
      sex,
      heightCm,
      waistNavelCm: waist,
      neckCm: neck,
      hipCm: hip,
    });
  }, [sex, heightCm, waistNavelCm, neckCm, hipCm]);

  async function removeContextTag(tag: string) {
    try {
      const res = await fetch('/api/control-loop/context-tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove', date, tag }),
      });
      if (!res.ok) throw new Error('delete failed');
      toast.success(`Removed ${tag} tag.`);
      await loadAllLogs();
    } catch {
      toast.error('Could not remove context tag.');
    }
  }

  async function submitDaily(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const requests: Array<Promise<Response>> = [];

      if (weightKg.trim()) {
        requests.push(
          fetch('/api/control-loop/measurements', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              weighIns: [{ date, weightKg: Number(weightKg), fasted }],
            }),
          }),
        );
      }

      if (calories.trim() && proteinG.trim() && carbsG.trim() && fatG.trim()) {
        requests.push(
          fetch('/api/control-loop/nutrition', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              entries: [
                {
                  date,
                  calories: Math.round(Number(calories)),
                  proteinG: Number(proteinG),
                  carbsG: Number(carbsG),
                  fatG: Number(fatG),
                  isCompleteDay,
                },
              ],
            }),
          }),
        );
      }

      const biometrics: Record<string, number> = {};
      if (sleepDurationMins.trim()) biometrics.sleepDurationMins = Math.round(Number(sleepDurationMins));
      if (hrvRmssdMs.trim()) biometrics.hrvRmssdMs = Number(hrvRmssdMs);
      if (restingHrBpm.trim()) biometrics.restingHrBpm = Number(restingHrBpm);

      const subjective: Record<string, number> = {};
      if (energyScore.trim()) subjective.energyScore = Math.round(Number(energyScore));
      if (sleepQuality.trim()) subjective.sleepQuality = Math.round(Number(sleepQuality));
      if (sorenessScore.trim()) subjective.sorenessScore = Math.round(Number(sorenessScore));
      if (stressScore.trim()) subjective.stressScore = Math.round(Number(stressScore));

      const activity: Record<string, number> = {};
      if (steps.trim()) activity.steps = Math.round(Number(steps));

      if (
        Object.keys(biometrics).length > 0 ||
        Object.keys(subjective).length > 0 ||
        Object.keys(activity).length > 0
      ) {
        requests.push(
          fetch('/api/control-loop/recovery', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              entries: [
                {
                  date,
                  ...(Object.keys(biometrics).length > 0 ? { biometrics } : {}),
                  ...(Object.keys(subjective).length > 0 ? { subjective } : {}),
                  ...(Object.keys(activity).length > 0 ? { activity } : {}),
                },
              ],
            }),
          }),
        );
      }

      if (contextTag !== 'NONE') {
        requests.push(
          fetch('/api/control-loop/context-tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'upsert',
              date,
              tag: contextTag,
              excludeFromTdee: true,
              excludeFromBaseline: true,
            }),
          }),
        );
      }

      if (requests.length === 0) {
        toast.error(t('emptySubmit'));
        return;
      }

      const responses = await Promise.all(requests);
      for (const res of responses) {
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error ?? t('saveError'));
        }
      }
      toast.success(t('dailySaved'));
      await loadAllLogs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('saveError'));
    } finally {
      setSaving(false);
    }
  }

  async function submitWeekly(e: React.FormEvent) {
    e.preventDefault();
    if (!waistNavelCm.trim() || !neckCm.trim()) {
      toast.error(t('emptySubmit'));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/control-loop/measurements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bodyComp: [
            {
              date,
              waistNavelCm: Number(waistNavelCm),
              neckCm: Number(neckCm),
              ...(hipCm.trim() ? { hipCm: Number(hipCm) } : {}),
              ...(waistNarrowestCm.trim() ? { waistNarrowestCm: Number(waistNarrowestCm) } : {}),
            },
          ],
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? t('saveError'));
      toast.success(t('weeklySaved'));
      await loadAllLogs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('saveError'));
    } finally {
      setSaving(false);
    }
  }

  async function submitBiweekly(e: React.FormEvent) {
    e.preventDefault();
    const payload: Record<string, string | number> = {
      date,
      measurementState,
    };
    const fields: Array<[string, string]> = [
      ['shouldersCm', shouldersCm],
      ['chestCm', chestCm],
      ['leftArmCm', leftArmCm],
      ['rightArmCm', rightArmCm],
      ['glutesCm', glutesCm],
      ['leftThighCm', leftThighCm],
      ['rightThighCm', rightThighCm],
      ['leftCalfCm', leftCalfCm],
      ['rightCalfCm', rightCalfCm],
    ];
    let count = 0;
    for (const [k, v] of fields) {
      if (v.trim()) {
        payload[k] = Number(v);
        count++;
      }
    }
    if (count === 0) {
      toast.error(t('emptySubmit'));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/control-loop/measurements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ muscleSizes: [payload] }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? t('saveError'));
      toast.success(t('biweeklySaved'));
      await loadAllLogs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('saveError'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-lg border border-border bg-muted/40 p-1">
          {(['daily', 'weekly', 'biweekly'] as const).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                'min-h-tap rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                tab === id
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t(`tabs.${id}`)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="ci-date" className="text-xs text-muted-foreground">
            {t('dateLabel')}
          </Label>
          <Input
            id="ci-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-40"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => void loadAllLogs()}
            disabled={loadingLogs}
            aria-label="Refresh stored logs"
          >
            <RefreshCw className={cn('size-4', loadingLogs && 'animate-spin')} />
          </Button>
        </div>
      </div>

      {/* 14-day quick switcher with dots for stored Nutrition, Recovery, Weight, and Context tags */}
      <div className="flex flex-col gap-1.5">
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {recentDays.map((d) => {
            const active = d.date === date;
            return (
              <button
                key={d.date}
                type="button"
                onClick={() => setDate(d.date)}
                className={cn(
                  'flex min-w-[44px] shrink-0 flex-col items-center gap-1 rounded-md border px-2 py-1.5 text-xs transition-colors',
                  active
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border/70 bg-muted/20 text-muted-foreground hover:bg-muted/50',
                )}
                title={d.date}
              >
                <span className="font-semibold tabular-nums">{d.shortDay}</span>
                <div className="flex gap-0.5">
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      d.hasNutrition ? 'bg-emerald-500' : 'bg-border',
                    )}
                    title="Nutrition"
                  />
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      d.hasRecovery ? 'bg-sky-500' : 'bg-border',
                    )}
                    title="Recovery / Activity"
                  />
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      d.hasWeight ? 'bg-violet-500' : 'bg-border',
                    )}
                    title="Weigh-in"
                  />
                  {d.hasTag && <span className="size-1.5 rounded-full bg-amber-500" title="Context tag" />}
                </div>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-3 text-[10px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-emerald-500" /> Nutrition
          </span>
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-sky-500" /> Sleep / Recovery / Steps
          </span>
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-violet-500" /> Weigh-in
          </span>
          <span className="flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-amber-500" /> Context tag
          </span>
        </div>
      </div>

      {tab === 'daily' && (
        <>
          <DailyDataPanel
            date={date}
            nutrition={selectedNutrition}
            biometric={selectedBiometric}
            subjective={selectedSubjective}
            activity={selectedActivity}
            weighIn={selectedWeighIn}
            tags={selectedTags}
            onRemoveTag={removeContextTag}
          />

          <Card>
            <CardHeader className="pb-2">
              <h2 className="text-base font-semibold">{t('dailyTitle')}</h2>
              <p className="text-xs text-muted-foreground">{t('dailySubtitle')}</p>
            </CardHeader>
            <CardContent>
              <form onSubmit={submitDaily} className="flex flex-col gap-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-weight">{t('weightLabel')}</Label>
                    <Input
                      id="ci-weight"
                      type="number"
                      step="0.1"
                      inputMode="decimal"
                      value={weightKg}
                      onChange={(e) => setWeightKg(e.target.value)}
                      placeholder="80.2"
                    />
                  </div>
                  <label className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm sm:mt-6">
                    <span>{t('fastedLabel')}</span>
                    <Switch checked={fasted} onCheckedChange={setFasted} />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-calories">{t('caloriesLabel')}</Label>
                    <Input
                      id="ci-calories"
                      type="number"
                      inputMode="numeric"
                      value={calories}
                      onChange={(e) => setCalories(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-protein">{t('proteinLabel')}</Label>
                    <Input
                      id="ci-protein"
                      type="number"
                      step="0.5"
                      inputMode="decimal"
                      value={proteinG}
                      onChange={(e) => setProteinG(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-carbs">{t('carbsLabel')}</Label>
                    <Input
                      id="ci-carbs"
                      type="number"
                      step="0.5"
                      inputMode="decimal"
                      value={carbsG}
                      onChange={(e) => setCarbsG(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-fat">{t('fatLabel')}</Label>
                    <Input
                      id="ci-fat"
                      type="number"
                      step="0.5"
                      inputMode="decimal"
                      value={fatG}
                      onChange={(e) => setFatG(e.target.value)}
                    />
                  </div>
                </div>

                <label className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
                  <span>{t('completeDayLabel')}</span>
                  <Switch checked={isCompleteDay} onCheckedChange={setIsCompleteDay} />
                </label>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-sleep-mins">{t('sleepMinsLabel')}</Label>
                    <Input
                      id="ci-sleep-mins"
                      type="number"
                      inputMode="numeric"
                      value={sleepDurationMins}
                      onChange={(e) => setSleepDurationMins(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-hrv">{t('hrvLabel')}</Label>
                    <Input
                      id="ci-hrv"
                      type="number"
                      step="0.1"
                      inputMode="decimal"
                      value={hrvRmssdMs}
                      onChange={(e) => setHrvRmssdMs(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-rhr">{t('rhrLabel')}</Label>
                    <Input
                      id="ci-rhr"
                      type="number"
                      step="0.5"
                      inputMode="decimal"
                      value={restingHrBpm}
                      onChange={(e) => setRestingHrBpm(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-steps">{t('stepsLabel')}</Label>
                    <Input
                      id="ci-steps"
                      type="number"
                      inputMode="numeric"
                      value={steps}
                      onChange={(e) => setSteps(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-energy">{t('energyLabel')}</Label>
                    <Input
                      id="ci-energy"
                      type="number"
                      min="1"
                      max="5"
                      value={energyScore}
                      onChange={(e) => setEnergyScore(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-sleep-q">{t('sleepQualityLabel')}</Label>
                    <Input
                      id="ci-sleep-q"
                      type="number"
                      min="1"
                      max="5"
                      value={sleepQuality}
                      onChange={(e) => setSleepQuality(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-soreness">{t('sorenessLabel')}</Label>
                    <Input
                      id="ci-soreness"
                      type="number"
                      min="1"
                      max="5"
                      value={sorenessScore}
                      onChange={(e) => setSorenessScore(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-stress">{t('stressLabel')}</Label>
                    <Input
                      id="ci-stress"
                      type="number"
                      min="1"
                      max="5"
                      value={stressScore}
                      onChange={(e) => setStressScore(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ci-context-tag">{t('contextTagLabel')}</Label>
                  <Select value={contextTag} onValueChange={setContextTag}>
                    <SelectTrigger id="ci-context-tag" className="max-w-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CONTEXT_TAGS.map((tag) => (
                        <SelectItem key={tag} value={tag}>
                          {tag}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <Button type="submit" disabled={saving} className="min-h-tap">
                    {saving ? (
                      <Loader2 className="mr-2 size-4 animate-spin" />
                    ) : (
                      <Save className="mr-2 size-4" />
                    )}
                    {t('saveDaily')}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </>
      )}

      {tab === 'weekly' && (
        <>
          <Card>
            <CardHeader className="pb-2">
              <h2 className="text-base font-semibold">{t('weeklyTitle')}</h2>
              <p className="text-xs text-muted-foreground">{t('weeklySubtitle')}</p>
            </CardHeader>
            <CardContent>
              <form onSubmit={submitWeekly} className="flex flex-col gap-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-waist">{t('waistNavelLabel')}</Label>
                    <Input
                      id="ci-waist"
                      type="number"
                      step="0.1"
                      value={waistNavelCm}
                      onChange={(e) => setWaistNavelCm(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-neck">{t('neckLabel')}</Label>
                    <Input
                      id="ci-neck"
                      type="number"
                      step="0.1"
                      value={neckCm}
                      onChange={(e) => setNeckCm(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-hip">{t('hipLabel')}</Label>
                    <Input
                      id="ci-hip"
                      type="number"
                      step="0.1"
                      value={hipCm}
                      onChange={(e) => setHipCm(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-waist-narrow">{t('waistNarrowLabel')}</Label>
                    <Input
                      id="ci-waist-narrow"
                      type="number"
                      step="0.1"
                      value={waistNarrowestCm}
                      onChange={(e) => setWaistNarrowestCm(e.target.value)}
                    />
                  </div>
                </div>

                {navyPreview && (
                  <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
                    {navyPreview.bfPct != null ? (
                      <p className="font-semibold tabular-nums">
                        {t('navyPreview', { bf: navyPreview.bfPct.toFixed(1) })}
                      </p>
                    ) : (
                      <p className="text-muted-foreground">{navyPreview.flag ?? t('navyUnavailable')}</p>
                    )}
                  </div>
                )}

                <div>
                  <Button type="submit" disabled={saving} className="min-h-tap">
                    {saving ? (
                      <Loader2 className="mr-2 size-4 animate-spin" />
                    ) : (
                      <Save className="mr-2 size-4" />
                    )}
                    {t('saveWeekly')}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {bodyCompRows.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <h3 className="text-sm font-semibold">Recent Navy Tape Readings</h3>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {bodyCompRows
                  .slice()
                  .reverse()
                  .map((r) => (
                    <div
                      key={r.date}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 px-3 py-2 text-xs"
                    >
                      <span className="font-semibold tabular-nums">{r.date}</span>
                      <span className="text-muted-foreground tabular-nums">
                        Waist {r.waistNavelCm} · Neck {r.neckCm}
                        {r.hipCm != null ? ` · Hip ${r.hipCm}` : ''} cm
                      </span>
                      <div className="flex items-center gap-2">
                        {r.navyBfPct != null && (
                          <Badge variant="secondary" className="tabular-nums">
                            {r.navyBfPct.toFixed(1)}% BF
                          </Badge>
                        )}
                        {r.lbmKg != null && (
                          <span className="text-muted-foreground tabular-nums">
                            LBM {r.lbmKg.toFixed(1)} kg
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
              </CardContent>
            </Card>
          )}
        </>
      )}

      {tab === 'biweekly' && (
        <>
          <Card>
            <CardHeader className="pb-2">
              <h2 className="text-base font-semibold">{t('biweeklyTitle')}</h2>
              <p className="text-xs text-muted-foreground">{t('biweeklySubtitle')}</p>
            </CardHeader>
            <CardContent>
              <form onSubmit={submitBiweekly} className="flex flex-col gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="ci-m-state">{t('measurementStateLabel')}</Label>
                  <Select value={measurementState} onValueChange={setMeasurementState}>
                    <SelectTrigger id="ci-m-state" className="max-w-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MEASUREMENT_STATES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {s}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-shoulders">{t('shouldersLabel')}</Label>
                    <Input
                      id="ci-shoulders"
                      type="number"
                      step="0.1"
                      value={shouldersCm}
                      onChange={(e) => setShouldersCm(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-chest">{t('chestLabel')}</Label>
                    <Input
                      id="ci-chest"
                      type="number"
                      step="0.1"
                      value={chestCm}
                      onChange={(e) => setChestCm(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-glutes">{t('glutesLabel')}</Label>
                    <Input
                      id="ci-glutes"
                      type="number"
                      step="0.1"
                      value={glutesCm}
                      onChange={(e) => setGlutesCm(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-arm-l">{t('leftArmLabel')}</Label>
                    <Input
                      id="ci-arm-l"
                      type="number"
                      step="0.1"
                      value={leftArmCm}
                      onChange={(e) => setLeftArmCm(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-arm-r">{t('rightArmLabel')}</Label>
                    <Input
                      id="ci-arm-r"
                      type="number"
                      step="0.1"
                      value={rightArmCm}
                      onChange={(e) => setRightArmCm(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-thigh-l">{t('leftThighLabel')}</Label>
                    <Input
                      id="ci-thigh-l"
                      type="number"
                      step="0.1"
                      value={leftThighCm}
                      onChange={(e) => setLeftThighCm(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-thigh-r">{t('rightThighLabel')}</Label>
                    <Input
                      id="ci-thigh-r"
                      type="number"
                      step="0.1"
                      value={rightThighCm}
                      onChange={(e) => setRightThighCm(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-calf-l">{t('leftCalfLabel')}</Label>
                    <Input
                      id="ci-calf-l"
                      type="number"
                      step="0.1"
                      value={leftCalfCm}
                      onChange={(e) => setLeftCalfCm(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ci-calf-r">{t('rightCalfLabel')}</Label>
                    <Input
                      id="ci-calf-r"
                      type="number"
                      step="0.1"
                      value={rightCalfCm}
                      onChange={(e) => setRightCalfCm(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <Button type="submit" disabled={saving} className="min-h-tap">
                    {saving ? (
                      <Loader2 className="mr-2 size-4 animate-spin" />
                    ) : (
                      <Save className="mr-2 size-4" />
                    )}
                    {t('saveBiweekly')}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {groupedMuscleRows.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <h3 className="text-sm font-semibold">Recent Muscle Measurements</h3>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {groupedMuscleRows.map((group) => (
                  <div
                    key={`${group.date}-${group.state}`}
                    className="rounded-md border border-border/60 p-3 text-xs"
                  >
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="font-semibold tabular-nums">{group.date}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {group.state}
                      </Badge>
                      <SourceBadge source={group.source} />
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground tabular-nums">
                      {group.items.map((item) => (
                        <span key={item.site}>
                          {item.site}: <strong className="text-foreground">{item.valueCm} cm</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
