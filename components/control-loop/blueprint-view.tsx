'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Loader2,
  Plus,
  Target,
} from 'lucide-react';
import { toast } from 'sonner';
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
import { addLocalDays, userLocalToday } from '@/lib/control-loop/dates';

interface TargetRow {
  id: string;
  version: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  supersededAt: string | null;
  dailyKcalTarget: number;
  proteinTargetG: number;
  carbsTargetG: number;
  fatTargetG: number;
  weeklySessionsTarget: number;
  dailyStepsTarget: number;
  weeklyCardioMinsTarget: number;
  minSleepHours: number | null;
  targetSleepHours: number | null;
  targetWeeklyWeightDeltaKg: number;
  changeReason: string | null;
}

interface PhaseRow {
  id: string;
  name: string;
  phaseType: string;
  sequenceOrder: number;
  startDate: string;
  plannedEndDate: string;
  actualEndDate: string | null;
  status: string;
  exitCriteriaJson: { criteria?: Array<{ criterion: string; target: number | string; required: boolean }> };
  activeTarget: TargetRow | null;
  targetHistory?: TargetRow[];
}

interface BlueprintResponse {
  timezone: string;
  goal: {
    id: string;
    name: string;
    goalType: string;
    startDate: string;
    targetEndDate: string | null;
    targetWeightKg: number | null;
    targetBfPct: number | null;
    status: string;
  } | null;
  phases: PhaseRow[];
  activePhase: PhaseRow | null;
  activeTarget: TargetRow | null;
}

const GOAL_TYPES = ['CUT', 'LEAN_BULK', 'RECOMP', 'STRENGTH', 'HYBRID', 'MAINTENANCE'] as const;
const PHASE_TYPES = ['CUT', 'MAINTENANCE', 'LEAN_BULK', 'RECOMP', 'DELOAD', 'PEAK', 'TRANSITION'] as const;

export function BlueprintView({ initialTimezone }: { initialTimezone: string }) {
  const t = useTranslations('controlLoop.blueprint');
  const [loading, setLoading] = useState(true);
  const [blueprint, setBlueprint] = useState<BlueprintResponse | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const today = userLocalToday(initialTimezone);
  const [goalName, setGoalName] = useState('');
  const [goalType, setGoalType] = useState<string>('CUT');
  const [targetWeightKg, setTargetWeightKg] = useState('76');
  const [phaseName, setPhaseName] = useState('Phase 1');
  const [phaseType, setPhaseType] = useState<string>('CUT');
  const [startDate, setStartDate] = useState(today);
  const [plannedEndDate, setPlannedEndDate] = useState(addLocalDays(today, 56));
  const [dailyKcal, setDailyKcal] = useState('2200');
  const [proteinG, setProteinG] = useState('170');
  const [carbsG, setCarbsG] = useState('220');
  const [fatG, setFatG] = useState('70');
  const [weeklySessions, setWeeklySessions] = useState('4');
  const [dailySteps, setDailySteps] = useState('10000');
  const [weeklyCardioMins, setWeeklyCardioMins] = useState('60');
  const [minSleepHours, setMinSleepHours] = useState('7');
  const [weeklyDeltaKg, setWeeklyDeltaKg] = useState('-0.4');

  const loadBlueprint = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        '/api/control-loop/blueprint?includeCompletedPhases=true&includeTargetHistory=true',
      );
      if (!res.ok) throw new Error('blueprint');
      const data = (await res.json()) as BlueprintResponse;
      setBlueprint(data);
      if (!data.goal) setShowCreate(true);
    } catch {
      toast.error(t('loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadBlueprint();
  }, [loadBlueprint]);

  async function handleCreateBlueprint(e: React.FormEvent) {
    e.preventDefault();
    if (!goalName.trim() || !phaseName.trim()) {
      toast.error(t('requiredFields'));
      return;
    }
    setSubmitting(true);
    try {
      const parsedTargetWeight = targetWeightKg.trim() ? Number(targetWeightKg) : null;
      const res = await fetch('/api/control-loop/blueprint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          archiveExistingActiveGoal: Boolean(blueprint?.goal),
          goal: {
            name: goalName.trim(),
            goalType,
            startDate,
            targetWeightKg: parsedTargetWeight,
          },
          phases: [
            {
              name: phaseName.trim(),
              phaseType,
              sequenceOrder: 1,
              startDate,
              plannedEndDate,
              exitCriteria:
                parsedTargetWeight != null
                  ? [
                      {
                        criterion: 'TARGET_WEIGHT_KG',
                        required: true,
                        target: parsedTargetWeight,
                        direction: goalType === 'LEAN_BULK' ? 'AT_OR_ABOVE' : 'AT_OR_BELOW',
                      },
                    ]
                  : [],
              initialTarget: {
                dailyKcalTarget: Number(dailyKcal),
                proteinTargetG: Number(proteinG),
                carbsTargetG: Number(carbsG),
                fatTargetG: Number(fatG),
                weeklySessionsTarget: Number(weeklySessions),
                muscleVolumeTargets: { CHEST: { targetSets: 14, minMev: 10, maxMrv: 20 } },
                dailyStepsTarget: Number(dailySteps),
                weeklyCardioMinsTarget: Number(weeklyCardioMins),
                minSleepHours: Number(minSleepHours),
                targetWeeklyWeightDeltaKg: Number(weeklyDeltaKg),
              },
            },
          ],
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? t('createError'));
      toast.success(t('created'));
      setShowCreate(false);
      await loadBlueprint();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('createError'));
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" />
        {t('loading')}
      </div>
    );
  }

  const activePhase = blueprint?.activePhase ?? null;
  const activeTarget = blueprint?.activeTarget ?? null;
  const exitCriteria = activePhase?.exitCriteriaJson?.criteria ?? [];
  const targetHistory = activePhase?.targetHistory ?? [];

  return (
    <div className="flex flex-col gap-5">
      {blueprint?.goal && (
        <Card>
          <CardHeader className="flex flex-col gap-2 pb-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Target className="size-4" />
                <h2 className="text-lg font-semibold">{blueprint.goal.name}</h2>
                <Badge>{blueprint.goal.goalType}</Badge>
                <Badge variant="outline">{blueprint.goal.status}</Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('goalMeta', {
                  start: blueprint.goal.startDate,
                  weight:
                    blueprint.goal.targetWeightKg != null
                      ? `${blueprint.goal.targetWeightKg} kg`
                      : '-',
                })}
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => setShowCreate((v) => !v)}>
              <Plus className="mr-1.5 size-4" />
              {t('newGoalButton')}
            </Button>
          </CardHeader>
        </Card>
      )}

      {showCreate && (
        <Card>
          <CardHeader className="pb-2">
            <h2 className="text-base font-semibold">{t('createTitle')}</h2>
            <p className="text-xs text-muted-foreground">{t('createSubtitle')}</p>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateBlueprint} className="flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="cl-goal-name">{t('goalNameLabel')}</Label>
                  <Input
                    id="cl-goal-name"
                    value={goalName}
                    onChange={(e) => setGoalName(e.target.value)}
                    placeholder={t('goalNamePlaceholder')}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cl-goal-type">{t('goalTypeLabel')}</Label>
                  <Select value={goalType} onValueChange={setGoalType}>
                    <SelectTrigger id="cl-goal-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {GOAL_TYPES.map((g) => (
                        <SelectItem key={g} value={g}>
                          {g}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cl-target-weight">{t('targetWeightLabel')}</Label>
                  <Input
                    id="cl-target-weight"
                    type="number"
                    step="0.1"
                    value={targetWeightKg}
                    onChange={(e) => setTargetWeightKg(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cl-phase-name">{t('phaseNameLabel')}</Label>
                  <Input
                    id="cl-phase-name"
                    value={phaseName}
                    onChange={(e) => setPhaseName(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cl-phase-type">{t('phaseTypeLabel')}</Label>
                  <Select value={phaseType} onValueChange={setPhaseType}>
                    <SelectTrigger id="cl-phase-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PHASE_TYPES.map((p) => (
                        <SelectItem key={p} value={p}>
                          {p}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="cl-start-date">{t('startDateLabel')}</Label>
                    <Input
                      id="cl-start-date"
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cl-end-date">{t('endDateLabel')}</Label>
                    <Input
                      id="cl-end-date"
                      type="date"
                      value={plannedEndDate}
                      onChange={(e) => setPlannedEndDate(e.target.value)}
                      required
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="cl-kcal">{t('kcalLabel')}</Label>
                  <Input
                    id="cl-kcal"
                    type="number"
                    value={dailyKcal}
                    onChange={(e) => setDailyKcal(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cl-protein">{t('proteinLabel')}</Label>
                  <Input
                    id="cl-protein"
                    type="number"
                    value={proteinG}
                    onChange={(e) => setProteinG(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cl-carbs">{t('carbsLabel')}</Label>
                  <Input
                    id="cl-carbs"
                    type="number"
                    value={carbsG}
                    onChange={(e) => setCarbsG(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cl-fat">{t('fatLabel')}</Label>
                  <Input
                    id="cl-fat"
                    type="number"
                    value={fatG}
                    onChange={(e) => setFatG(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cl-sessions">{t('sessionsLabel')}</Label>
                  <Input
                    id="cl-sessions"
                    type="number"
                    value={weeklySessions}
                    onChange={(e) => setWeeklySessions(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cl-steps">{t('stepsLabel')}</Label>
                  <Input
                    id="cl-steps"
                    type="number"
                    value={dailySteps}
                    onChange={(e) => setDailySteps(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cl-cardio">{t('cardioLabel')}</Label>
                  <Input
                    id="cl-cardio"
                    type="number"
                    value={weeklyCardioMins}
                    onChange={(e) => setWeeklyCardioMins(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cl-sleep">{t('sleepLabel')}</Label>
                  <Input
                    id="cl-sleep"
                    type="number"
                    step="0.5"
                    value={minSleepHours}
                    onChange={(e) => setMinSleepHours(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="cl-delta">{t('weeklyDeltaLabel')}</Label>
                  <Input
                    id="cl-delta"
                    type="number"
                    step="0.05"
                    value={weeklyDeltaKg}
                    onChange={(e) => setWeeklyDeltaKg(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="flex gap-2">
                <Button type="submit" disabled={submitting}>
                  {submitting && <Loader2 className="mr-2 size-4 animate-spin" />}
                  {t('createSubmit')}
                </Button>
                {blueprint?.goal && (
                  <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                    {t('cancel')}
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {blueprint?.phases && blueprint.phases.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <h2 className="text-base font-semibold">{t('timelineTitle')}</h2>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {blueprint.phases.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">#{p.sequenceOrder}</Badge>
                  <span className="text-sm font-medium">{p.name}</span>
                  <Badge variant="secondary">{p.phaseType}</Badge>
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>
                    {p.startDate} to {p.actualEndDate ?? p.plannedEndDate}
                  </span>
                  <Badge variant={p.status === 'ACTIVE' ? 'default' : 'outline'}>{p.status}</Badge>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {activeTarget && (
        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader className="pb-2">
              <h3 className="text-sm font-semibold">{t('pillarNutrition')}</h3>
            </CardHeader>
            <CardContent className="space-y-1 text-sm tabular-nums">
              <p>{activeTarget.dailyKcalTarget} kcal / day</p>
              <p className="text-xs text-muted-foreground">
                P {activeTarget.proteinTargetG}g / C {activeTarget.carbsTargetG}g / F{' '}
                {activeTarget.fatTargetG}g
              </p>
              <p className="text-xs text-muted-foreground">
                Target slope: {activeTarget.targetWeeklyWeightDeltaKg} kg/wk
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <h3 className="text-sm font-semibold">{t('pillarTraining')}</h3>
            </CardHeader>
            <CardContent className="space-y-1 text-sm tabular-nums">
              <p>{activeTarget.weeklySessionsTarget} sessions / week</p>
              <p className="text-xs text-muted-foreground">
                {activeTarget.dailyStepsTarget} steps / day
              </p>
              <p className="text-xs text-muted-foreground">
                {activeTarget.weeklyCardioMinsTarget} cardio mins / week
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <h3 className="text-sm font-semibold">{t('pillarRecovery')}</h3>
            </CardHeader>
            <CardContent className="space-y-1 text-sm tabular-nums">
              <p>Min sleep: {activeTarget.minSleepHours ?? 7} h</p>
              <p className="text-xs text-muted-foreground">
                Target sleep: {activeTarget.targetSleepHours ?? 8} h
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {activePhase && (
        <Card>
          <CardHeader className="pb-2">
            <h2 className="text-base font-semibold">{t('exitCriteriaTitle')}</h2>
          </CardHeader>
          <CardContent className="space-y-2">
            {exitCriteria.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('noExitCriteria')}</p>
            ) : (
              exitCriteria.map((c, idx) => (
                <div key={`${c.criterion}-${idx}`} className="flex items-center gap-2 text-sm">
                  {activePhase.status === 'COMPLETED' ? (
                    <CheckCircle2 className="size-4 text-emerald-500" />
                  ) : (
                    <Circle className="size-4 text-muted-foreground" />
                  )}
                  <span className="font-medium">{c.criterion}</span>
                  <span className="text-muted-foreground">{String(c.target)}</span>
                  {c.required && <Badge variant="outline">{t('required')}</Badge>}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {targetHistory.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="flex w-full items-center justify-between text-left"
            >
              <h2 className="text-base font-semibold">
                {t('historyTitle', { count: targetHistory.length })}
              </h2>
              {showHistory ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </button>
          </CardHeader>
          {showHistory && (
            <CardContent className="flex flex-col gap-2">
              {targetHistory.map((row) => (
                <div
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2.5 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <Badge variant={row.supersededAt ? 'outline' : 'secondary'}>
                      v{row.version}
                    </Badge>
                    <span className="font-medium tabular-nums">{row.dailyKcalTarget} kcal</span>
                    <span className="text-muted-foreground">
                      P{row.proteinTargetG} C{row.carbsTargetG} F{row.fatTargetG}
                    </span>
                  </div>
                  <div className="text-muted-foreground">
                    {row.effectiveFrom}
                    {row.effectiveTo ? ` to ${row.effectiveTo}` : ' (active)'}
                    {row.supersededAt ? ' [superseded]' : ''}
                  </div>
                </div>
              ))}
            </CardContent>
          )}
        </Card>
      )}
    </div>
  );
}
