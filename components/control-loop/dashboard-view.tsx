'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Flame,
  Loader2,
  Moon,
  RotateCcw,
  Scale,
  Target,
  TrendingDown,
  Undo2,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import type { InlineAuditSnapshot } from '@/lib/control-loop/inline-audit';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface AdjustmentEntry {
  id: string;
  phaseId: string | null;
  correlationId: string | null;
  category: string;
  status: 'COMMITTED' | 'REVERTED';
  summary: string;
  rationale: string;
  diffJson: unknown;
  revertedById: string | null;
  createdBySource: string;
  createdAt: string;
}

interface MeasurementsPayload {
  weightTrend: {
    latestWeightKg: number | null;
    currentEwmaKg: number | null;
    observedWeeklyDeltaKg: number | null;
    dailyWeights: Array<{ date: string; weightKg: number }>;
    ewmaSeries: Array<{ date: string; ewmaKg: number }>;
  };
  bodyCompSeries: Array<{
    date: string;
    navyBfPct: number | null;
    lbmKg: number | null;
    fatMassKg: number | null;
  }>;
}

interface ContextTagRow {
  id: string;
  date: string;
  tag: string;
  excludeFromTdee: boolean;
  excludeFromBaseline: boolean;
}

interface NutritionBarRow {
  date: string;
  calories: number;
  proteinG: number;
  isCompleteDay: boolean;
}

function barColor(pct: number | null): string {
  if (pct == null) return 'bg-muted-foreground/30';
  if (pct >= 85) return 'bg-primary';
  if (pct >= 65) return 'bg-amber-500';
  return 'bg-rose-500';
}

function AlignmentMeter({
  label,
  pct,
  sublabel,
}: {
  label: string;
  pct: number | null;
  sublabel?: string;
}) {
  const clamped = pct != null ? Math.max(0, Math.min(100, Math.round(pct))) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {pct != null ? `${Math.round(pct)}%` : '-'}
          {sublabel ? ` · ${sublabel}` : ''}
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn('h-full rounded-full transition-all', barColor(pct))}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}

const STATUS_STYLES: Record<string, string> = {
  ON_TRACK: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  DRIFTING: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  COMPLIANCE_GAP: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  PHASE_STALLED: 'border-orange-500/40 bg-orange-500/10 text-orange-700 dark:text-orange-300',
  OFF_TRACK: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  UNDER_RECOVERED: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  INSUFFICIENT_DATA: 'border-border bg-muted/50 text-muted-foreground',
};

const NON_REVERTIBLE_CATEGORIES = new Set(['PHASE_TRANSITION']);

function fmtSigned(value: number | null, unit = ''): string {
  if (value == null) return '-';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value}${unit}`;
}

export function DashboardView() {
  const t = useTranslations('controlLoop.dashboard');
  const tc = useTranslations('controlLoop');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [auditActive, setAuditActive] = useState(false);
  const [snapshot, setSnapshot] = useState<InlineAuditSnapshot | null>(null);
  const [measurements, setMeasurements] = useState<MeasurementsPayload | null>(null);
  const [adjustments, setAdjustments] = useState<AdjustmentEntry[]>([]);
  const [contextTags, setContextTags] = useState<ContextTagRow[]>([]);
  const [nutritionRows, setNutritionRows] = useState<NutritionBarRow[]>([]);
  const [revertingId, setRevertingId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [auditRes, measRes, adjRes, tagRes, nutRes] = await Promise.all([
        fetch('/api/control-loop/audit?windowDays=14'),
        fetch('/api/control-loop/measurements?days=42'),
        fetch('/api/control-loop/adjustments?limit=15'),
        fetch('/api/control-loop/context-tags?days=14'),
        fetch('/api/control-loop/nutrition?days=14'),
      ]);
      if (!auditRes.ok) throw new Error('audit');
      const auditJson = (await auditRes.json()) as {
        active: boolean;
        snapshot: InlineAuditSnapshot | null;
      };
      setAuditActive(auditJson.active);
      setSnapshot(auditJson.snapshot);

      if (measRes.ok) {
        setMeasurements((await measRes.json()) as MeasurementsPayload);
      }
      if (adjRes.ok) {
        const adjJson = (await adjRes.json()) as {
          adjustments?: { entries?: AdjustmentEntry[] };
        };
        setAdjustments(adjJson.adjustments?.entries ?? []);
      }
      if (tagRes.ok) {
        const tagJson = (await tagRes.json()) as { tags?: ContextTagRow[] };
        setContextTags(tagJson.tags ?? []);
      }
      if (nutRes.ok) {
        const nutJson = (await nutRes.json()) as { entries?: NutritionBarRow[] };
        setNutritionRows(nutJson.entries ?? []);
      }
    } catch {
      setError(t('loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const ewmaChartData = useMemo(() => {
    if (!measurements) return [];
    const byDate = new Map<string, { date: string; weight?: number; ewma?: number; target?: number }>();
    for (const p of measurements.weightTrend.dailyWeights) {
      byDate.set(p.date, { date: p.date.slice(5), weight: Number(p.weightKg.toFixed(2)) });
    }
    const ewmaSeries = measurements.weightTrend.ewmaSeries;
    const base = ewmaSeries[0];
    const weeklyTarget = snapshot?.outcomes.weight.targetWeeklyDeltaKg ?? null;
    for (const p of ewmaSeries) {
      const existing = byDate.get(p.date) ?? { date: p.date.slice(5) };
      existing.ewma = Number(p.ewmaKg.toFixed(2));
      if (base && weeklyTarget !== null) {
        const days = Math.round(
          (Date.parse(`${p.date}T00:00:00Z`) - Date.parse(`${base.date}T00:00:00Z`)) / 86_400_000,
        );
        existing.target = Number((base.ewmaKg + (weeklyTarget / 7) * days).toFixed(2));
      }
      byDate.set(p.date, existing);
    }
    return Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, row]) => row);
  }, [measurements, snapshot]);

  const bodyCompChartData = useMemo(() => {
    if (!measurements) return [];
    return measurements.bodyCompSeries.map((p) => ({
      date: p.date.slice(5),
      navyBfPct: p.navyBfPct != null ? Number(p.navyBfPct.toFixed(1)) : undefined,
      lbmKg: p.lbmKg != null ? Number(p.lbmKg.toFixed(1)) : undefined,
    }));
  }, [measurements]);

  const calorieChartData = useMemo(() => {
    return nutritionRows
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((r) => ({
        date: r.date.slice(5),
        calories: r.calories,
        proteinG: r.proteinG,
        isCompleteDay: r.isCompleteDay,
      }));
  }, [nutritionRows]);

  const latestCommittedByCategory = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of adjustments) {
      if (entry.status === 'COMMITTED' && !map.has(entry.category)) {
        map.set(entry.category, entry.id);
      }
    }
    return map;
  }, [adjustments]);

  async function revertAdjustment(id: string) {
    setRevertingId(id);
    try {
      const res = await fetch(`/api/control-loop/adjustments/${encodeURIComponent(id)}/revert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rationale: 'Reverted from Control Loop dashboard.' }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? t('revertError'));
      toast.success(t('revertSuccess'));
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('revertError'));
    } finally {
      setRevertingId(null);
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

  if (error) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 py-6">
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" size="sm" onClick={() => void loadAll()}>
            <RotateCcw className="mr-2 size-4" />
            {t('retry')}
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!auditActive || !snapshot) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Target className="size-4" />
            {t('emptyTitle')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('emptyDescription')}</p>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/control-loop/blueprint">{t('createBlueprintCta')}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/control-loop/check-in">{t('logCheckInCta')}</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const statusKey = snapshot.diagnosis.overallStatus;
  const hasMnarRisk = snapshot.diagnosis.flags.includes('INCOMPLETE_INTAKE_BIAS_RISK');
  const washoutActive = snapshot.blueprint.washoutActive;

  return (
    <div className="flex flex-col gap-5">
      <div
        className={cn(
          'flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between',
          STATUS_STYLES[statusKey] ?? STATUS_STYLES.INSUFFICIENT_DATA,
        )}
        role="status"
      >
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-semibold">{tc(`statuses.${statusKey}`)}</span>
            {snapshot.diagnosis.phaseExitReady && (
              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">
                <CheckCircle2 className="mr-1 size-3.5" />
                {t('phaseExitReady')}
              </Badge>
            )}
            {washoutActive && (
              <Badge variant="outline">
                <AlertTriangle className="mr-1 size-3.5" />
                {t('washoutBadge')}
              </Badge>
            )}
          </div>
          <p className="text-xs opacity-90">
            {t('phaseMeta', {
              goal: snapshot.blueprint.goalName,
              phase: snapshot.blueprint.phaseName,
              day: snapshot.blueprint.phaseDayNumber,
              total: snapshot.blueprint.phaseTotalPlannedDays,
              version: snapshot.blueprint.activeTargetVersion,
            })}
          </p>
        </div>
        <Button asChild variant="outline" size="sm" className="shrink-0 bg-background/80">
          <Link href="/control-loop/check-in">{t('logCheckInCta')}</Link>
        </Button>
      </div>

      {/* KPI Infographics Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">EWMA Weight</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums">
              {snapshot.outcomes.weight.currentEwmaKg != null
                ? `${snapshot.outcomes.weight.currentEwmaKg} kg`
                : '-'}
            </p>
            <p className="text-[10px] text-muted-foreground tabular-nums">
              {fmtSigned(snapshot.outcomes.weight.observedWeeklyDeltaKg, ' kg/wk')}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">TDEE (14d)</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums">
              {snapshot.outcomes.energyBalance.impliedAdaptiveTdee14d != null
                ? `${snapshot.outcomes.energyBalance.impliedAdaptiveTdee14d}`
                : '-'}
            </p>
            <p className="text-[10px] text-muted-foreground">
              {snapshot.outcomes.energyBalance.tdeeConfidence}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Avg Calories</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums">
              {snapshot.execution.nutrition.avgDailyKcal ?? '-'}
            </p>
            <p className="text-[10px] text-muted-foreground tabular-nums">
              vs {snapshot.execution.nutrition.targetDailyKcal} kcal
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Sessions</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums">
              {snapshot.execution.training.sessionsCompleted}/{snapshot.execution.training.sessionsTarget}
            </p>
            <p className="text-[10px] text-muted-foreground tabular-nums">
              {Math.round(snapshot.execution.training.trainingAdherencePct)}%
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Avg Sleep</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums">
              {snapshot.execution.recovery.avgSleepHours != null
                ? `${snapshot.execution.recovery.avgSleepHours} h`
                : '-'}
            </p>
            <p className="text-[10px] text-muted-foreground tabular-nums">
              min {snapshot.execution.recovery.minSleepTargetHours} h
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">HRV vs Base</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums">
              {snapshot.execution.recovery.hrvPctOfBaseline != null
                ? `${Math.round(snapshot.execution.recovery.hrvPctOfBaseline)}%`
                : '-'}
            </p>
            <p className="text-[10px] text-muted-foreground tabular-nums">
              {snapshot.execution.recovery.medianHrvMs != null
                ? `${snapshot.execution.recovery.medianHrvMs} ms`
                : 'no baseline'}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Phase Alignment & Data Completeness Meters */}
      <Card>
        <CardHeader className="pb-2">
          <h2 className="text-base font-semibold">Phase Alignment & Data Completeness (14d)</h2>
          <p className="text-xs text-muted-foreground">
            Green ≥85% · Amber 65–84% · Red &lt;65% — separates execution gaps from missing logs.
          </p>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Execution vs. Phase Targets
            </p>
            <AlignmentMeter label="Calorie adherence" pct={snapshot.execution.nutrition.kcalAdherencePct} />
            <AlignmentMeter label="Protein adherence" pct={snapshot.execution.nutrition.proteinAdherencePct} />
            <AlignmentMeter
              label="Training sessions"
              pct={snapshot.execution.training.trainingAdherencePct}
              sublabel={`${snapshot.execution.training.sessionsCompleted}/${snapshot.execution.training.sessionsTarget}`}
            />
            <AlignmentMeter
              label="Steps adherence"
              pct={snapshot.execution.training.conditioning.stepsAdherencePct}
            />
          </div>
          <div className="space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Data Coverage
            </p>
            <AlignmentMeter
              label="Complete nutrition days"
              pct={snapshot.meta.dataCompleteness.nutritionCompletenessPct}
              sublabel={`${snapshot.meta.dataCompleteness.nutritionCompleteDays}/${snapshot.meta.windowDays}d`}
            />
            <AlignmentMeter
              label="Weigh-in days"
              pct={snapshot.meta.dataCompleteness.weighInCompletenessPct}
              sublabel={`${snapshot.meta.dataCompleteness.weighInDays}/${snapshot.meta.windowDays}d`}
            />
            <AlignmentMeter
              label="Sleep / biometric days"
              pct={snapshot.meta.dataCompleteness.sleepLoggingCompletenessPct}
              sublabel={`${snapshot.meta.dataCompleteness.recoveryDays}/${snapshot.meta.windowDays}d`}
            />
            <AlignmentMeter
              label="Overall compliance score"
              pct={snapshot.execution.nutrition.complianceScorePct}
            />
          </div>
        </CardContent>
      </Card>

      {/* Daily Calorie Intake vs Target Bar Chart */}
      <Card>
        <CardHeader className="pb-2">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Flame className="size-4" />
            Daily Calorie Intake vs. Target (14d)
          </h2>
          <p className="text-xs text-muted-foreground">
            Target {snapshot.execution.nutrition.targetDailyKcal} kcal/day · Orange = on target (±5%),
            Silver = off target, Charcoal = partial day.
          </p>
        </CardHeader>
        <CardContent>
          {calorieChartData.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('noChartData')}</p>
          ) : (
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={calorieChartData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} width={46} />
                  <Tooltip />
                  <ReferenceLine
                    y={snapshot.execution.nutrition.targetDailyKcal}
                    stroke="#f7f5f0"
                    strokeOpacity={0.6}
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                  />
                  <Bar dataKey="calories" name="Calories" radius={[3, 3, 0, 0]}>
                    {calorieChartData.map((row) => {
                      const target = snapshot.execution.nutrition.targetDailyKcal;
                      const offPct = target > 0 ? Math.abs(row.calories - target) / target : 0;
                      const fill = !row.isCompleteDay
                        ? '#525252'
                        : offPct <= 0.05
                          ? '#FF4D00'
                          : '#a3a3a3';
                      return <Cell key={row.date} fill={fill} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <TrendingDown className="size-4" />
              {t('complianceTitle')}
            </h2>
            <p className="text-xs text-muted-foreground">{t('complianceSubtitle')}</p>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-xs text-muted-foreground">{t('meanBias')}</p>
              <p className="text-lg font-semibold tabular-nums">
                {fmtSigned(snapshot.execution.nutrition.nutritionMeanBiasKcal, ' kcal')}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{t('complianceScore')}</p>
              <p className="text-lg font-semibold tabular-nums">
                {snapshot.execution.nutrition.complianceScorePct != null
                  ? `${snapshot.execution.nutrition.complianceScorePct}%`
                  : '-'}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{t('kcalAdherence')}</p>
              <p className="font-medium tabular-nums">
                {snapshot.execution.nutrition.kcalAdherencePct != null
                  ? `${snapshot.execution.nutrition.kcalAdherencePct}%`
                  : '-'}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{t('proteinAdherence')}</p>
              <p className="font-medium tabular-nums">
                {snapshot.execution.nutrition.proteinAdherencePct != null
                  ? `${snapshot.execution.nutrition.proteinAdherencePct}%`
                  : '-'}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Flame className="size-4" />
              {t('tdeeTitle')}
            </h2>
            <p className="text-xs text-muted-foreground">{t('tdeeSubtitle')}</p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-xs text-muted-foreground">{t('tdee14d')}</p>
                <p className="text-lg font-semibold tabular-nums">
                  {snapshot.outcomes.energyBalance.impliedAdaptiveTdee14d != null
                    ? `${snapshot.outcomes.energyBalance.impliedAdaptiveTdee14d} kcal`
                    : '-'}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t('tdee28d')}</p>
                <p className="text-lg font-semibold tabular-nums">
                  {snapshot.outcomes.energyBalance.impliedAdaptiveTdee28d != null
                    ? `${snapshot.outcomes.energyBalance.impliedAdaptiveTdee28d} kcal`
                    : '-'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">
                {t('confidenceLabel', {
                  level: snapshot.outcomes.energyBalance.tdeeConfidence,
                })}
              </Badge>
              {hasMnarRisk && (
                <Badge variant="destructive">
                  <AlertTriangle className="mr-1 size-3.5" />
                  {t('mnarWarning')}
                </Badge>
              )}
              {washoutActive && <Badge variant="outline">{t('washoutBadge')}</Badge>}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Scale className="size-4" />
              {t('ewmaChartTitle')}
            </h2>
            <p className="text-xs text-muted-foreground">
              {t('ewmaSubtitle', {
                observed: fmtSigned(snapshot.outcomes.weight.observedWeeklyDeltaKg, ' kg/wk'),
                target: fmtSigned(snapshot.outcomes.weight.targetWeeklyDeltaKg, ' kg/wk'),
              })}
            </p>
          </CardHeader>
          <CardContent>
            {ewmaChartData.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{t('noChartData')}</p>
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={ewmaChartData}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} width={42} />
                    <Tooltip />
                    <Line
                      type="monotone"
                      dataKey="weight"
                      name={t('seriesScale')}
                      stroke="#94a3b8"
                      strokeWidth={1}
                      dot={{ r: 2 }}
                      connectNulls
                    />
                    <Line
                      type="monotone"
                      dataKey="ewma"
                      name={t('seriesEwma')}
                      stroke="#FF4D00"
                      strokeWidth={2.5}
                      dot={false}
                      connectNulls
                    />
                    <Line
                      type="monotone"
                      dataKey="target"
                      name={t('seriesTarget')}
                      stroke="#94a3b8"
                      strokeDasharray="5 4"
                      strokeWidth={1.5}
                      dot={false}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Activity className="size-4" />
              {t('bodyCompChartTitle')}
            </h2>
            <p className="text-xs text-muted-foreground">
              {t('bodyCompSubtitle', {
                bf:
                  snapshot.outcomes.bodyComp.latestNavyBfPct != null
                    ? `${snapshot.outcomes.bodyComp.latestNavyBfPct}%`
                    : '-',
                lbm:
                  snapshot.outcomes.bodyComp.latestLbmKg != null
                    ? `${snapshot.outcomes.bodyComp.latestLbmKg} kg`
                    : '-',
              })}
            </p>
          </CardHeader>
          <CardContent>
            {bodyCompChartData.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{t('noChartData')}</p>
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={bodyCompChartData}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis yAxisId="left" domain={['auto', 'auto']} tick={{ fontSize: 11 }} width={38} />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      domain={['auto', 'auto']}
                      tick={{ fontSize: 11 }}
                      width={38}
                    />
                    <Tooltip />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="navyBfPct"
                      name={t('seriesBfPct')}
                      stroke="#FF4D00"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      connectNulls
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="lbmKg"
                      name={t('seriesLbm')}
                      stroke="#a3a3a3"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <Flame className="size-4" />
              {t('pillarNutrition')}
            </h3>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p className="tabular-nums">
              {snapshot.execution.nutrition.avgDailyKcal ?? '-'} /{' '}
              {snapshot.execution.nutrition.targetDailyKcal} kcal
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t('proteinLine', {
                actual: snapshot.execution.nutrition.avgProteinG ?? '-',
                target: snapshot.execution.nutrition.targetProteinG,
              })}
            </p>
            <p className="text-xs text-muted-foreground">
              {t('loggedDaysLine', {
                complete: snapshot.meta.dataCompleteness.nutritionCompleteDays,
                window: snapshot.meta.windowDays,
              })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <Activity className="size-4" />
              {t('pillarTraining')}
            </h3>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p className="tabular-nums">
              {t('sessionsLine', {
                done: snapshot.execution.training.sessionsCompleted,
                target: snapshot.execution.training.sessionsTarget,
              })}
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t('stepsLine', {
                actual: snapshot.execution.training.conditioning.avgDailySteps ?? '-',
                target: snapshot.execution.training.conditioning.targetDailySteps,
              })}
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t('cardioLine', {
                actual: snapshot.execution.training.conditioning.weeklyCardioMins,
                target: snapshot.execution.training.conditioning.targetCardioMins,
              })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <Moon className="size-4" />
              {t('pillarRecovery')}
            </h3>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p>{snapshot.execution.recovery.recoveryStatus}</p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t('sleepLine', {
                actual: snapshot.execution.recovery.avgSleepHours ?? '-',
                target: snapshot.execution.recovery.minSleepTargetHours,
              })}
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t('hrvRhrLine', {
                hrv: snapshot.execution.recovery.medianHrvMs ?? '-',
                rhr: snapshot.execution.recovery.medianRhrBpm ?? '-',
              })}
            </p>
          </CardContent>
        </Card>
      </div>

      {contextTags.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <h2 className="text-base font-semibold">{t('contextTagsTitle')}</h2>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {contextTags.map((tag) => (
              <Badge key={tag.id} variant="outline">
                {tag.date}: {tag.tag}
              </Badge>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <div>
            <h2 className="text-base font-semibold">{t('ledgerTitle')}</h2>
            <p className="text-xs text-muted-foreground">{t('ledgerSubtitle')}</p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/control-loop/activity">Full Activity & Muse Log</Link>
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {adjustments.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('ledgerEmpty')}</p>
          ) : (
            adjustments.map((entry) => {
              const canRevert =
                entry.status === 'COMMITTED' &&
                !NON_REVERTIBLE_CATEGORIES.has(entry.category) &&
                latestCommittedByCategory.get(entry.category) === entry.id;
              return (
                <div
                  key={entry.id}
                  className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={entry.status === 'REVERTED' ? 'outline' : 'secondary'}>
                        {entry.category}
                      </Badge>
                      <Badge variant={entry.status === 'REVERTED' ? 'destructive' : 'outline'}>
                        {entry.status}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {entry.createdAt.slice(0, 10)}
                      </span>
                    </div>
                    <p className="text-sm font-medium">{entry.summary}</p>
                    <p className="text-xs text-muted-foreground">{entry.rationale}</p>
                  </div>
                  {canRevert && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={revertingId === entry.id}
                      onClick={() => void revertAdjustment(entry.id)}
                      className="shrink-0"
                    >
                      {revertingId === entry.id ? (
                        <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                      ) : (
                        <Undo2 className="mr-1.5 size-3.5" />
                      )}
                      {t('revert')}
                    </Button>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
