'use client';

import { Lock, Moon, Activity, Utensils, Scale, Tag, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export interface StoredNutritionRow {
  id: string;
  date: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number | null;
  waterMl: number | null;
  mealCount: number | null;
  isCompleteDay: boolean;
  notes: string | null;
  source: string;
}

export interface StoredBiometricRow {
  id: string;
  date: string;
  sleepDurationMins: number | null;
  timeInBedMins: number | null;
  sleepEfficiencyPct: number | null;
  deepSleepMins: number | null;
  remSleepMins: number | null;
  lightSleepMins: number | null;
  awakeMins: number | null;
  sleepStartAt: string | null;
  sleepEndAt: string | null;
  hrvRmssdMs: number | null;
  restingHrBpm: number | null;
  respiratoryRate: number | null;
  spo2Pct: number | null;
  skinTempDeltaC: number | null;
  readinessScore: number | null;
  manualLockedFields: string[];
  source: string;
  syncedAt: string;
}

export interface StoredSubjectiveRow {
  id: string;
  date: string;
  energyScore: number | null;
  sorenessScore: number | null;
  stressScore: number | null;
  sleepQuality: number | null;
  jointPainNotes: string | null;
  notes: string | null;
  source: string;
}

export interface StoredActivityRow {
  id: string;
  date: string;
  steps: number | null;
  distanceM: number | null;
  activeCalories: number | null;
  totalCaloriesBurned: number | null;
  zone2Mins: number | null;
  hiitMins: number | null;
  moderateActiveMins: number | null;
  vigorousActiveMins: number | null;
  wearableWorkoutsJson: unknown;
  manualLockedFields: string[];
  source: string;
  syncedAt: string;
}

export interface StoredContextTagRow {
  id: string;
  date: string;
  tag: string;
  excludeFromTdee: boolean;
  excludeFromBaseline: boolean;
  notes: string | null;
  source: string;
}

export interface StoredWeighInRow {
  id: string;
  date: string;
  weightKg: number;
  fasted: boolean;
  scaleBodyFatPct: number | null;
  source: string;
}

export interface StoredRawMeasurementRow {
  id: string;
  date: string;
  site: string;
  valueCm: number;
  measurementState: string | null;
  waistKind: string | null;
  source: string;
}

function sourceLabel(source: string): string {
  switch (source) {
    case 'MUSE_MCP':
      return 'Muse';
    case 'MANUAL_UI':
      return 'Manual';
    case 'DIRECT_GOOGLE_HEALTH':
      return 'Google Health';
    case 'IMPORT_FILE':
      return 'Import';
    default:
      return source;
  }
}

export function SourceBadge({ source }: { source: string }) {
  return (
    <Badge
      variant={source === 'MUSE_MCP' ? 'default' : 'secondary'}
      className="text-[10px] font-medium"
    >
      {sourceLabel(source)}
    </Badge>
  );
}

function fmtSleep(mins: number | null): string {
  if (mins == null) return '-';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m`;
}

function fmtTime(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso.slice(11, 16);
  }
}

function Metric({
  label,
  value,
  locked,
}: {
  label: string;
  value: string;
  locked?: boolean;
}) {
  return (
    <div className="rounded-md border border-border/60 bg-muted/20 px-2.5 py-2">
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] text-muted-foreground">{label}</span>
        {locked && <Lock className="size-3 text-amber-500" aria-label="Manually locked" />}
      </div>
      <p className="mt-0.5 text-sm font-semibold tabular-nums">{value}</p>
    </div>
  );
}

interface DailyDataPanelProps {
  date: string;
  nutrition: StoredNutritionRow | null;
  biometric: StoredBiometricRow | null;
  subjective: StoredSubjectiveRow | null;
  activity: StoredActivityRow | null;
  weighIn: StoredWeighInRow | null;
  tags: StoredContextTagRow[];
  onRemoveTag?: (tag: string) => void;
}

export function DailyDataPanel({
  date,
  nutrition,
  biometric,
  subjective,
  activity,
  weighIn,
  tags,
  onRemoveTag,
}: DailyDataPanelProps) {
  const hasAnything = Boolean(nutrition || biometric || subjective || activity || weighIn || tags.length);
  const lockedBio = new Set(biometric?.manualLockedFields ?? []);
  const lockedAct = new Set(activity?.manualLockedFields ?? []);

  const wearableWorkouts = (() => {
    const raw = activity?.wearableWorkoutsJson as
      | { workouts?: Array<{ type?: string; durationMins?: number; startAt?: string }> }
      | null
      | undefined;
    return Array.isArray(raw?.workouts) ? raw.workouts : [];
  })();

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Stored data for {date}</h2>
            <p className="text-xs text-muted-foreground">
              Everything currently saved for this day across Muse and manual entries.
            </p>
          </div>
          {!hasAnything && <Badge variant="outline">No logs yet</Badge>}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!hasAnything ? (
          <p className="text-sm text-muted-foreground">
            Nothing has been logged or synced for this day yet. Use the form below or ask Muse to
            sync it.
          </p>
        ) : (
          <>
            {tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Tag className="size-3.5 text-muted-foreground" />
                {tags.map((tag) => (
                  <div
                    key={tag.id}
                    className="flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs"
                  >
                    <span className="font-medium">{tag.tag}</span>
                    <SourceBadge source={tag.source} />
                    {tag.excludeFromTdee && (
                      <span className="text-[10px] text-muted-foreground">excl. TDEE</span>
                    )}
                    {onRemoveTag && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-4 p-0"
                        onClick={() => onRemoveTag(tag.tag)}
                        aria-label={`Remove ${tag.tag}`}
                      >
                        <X className="size-3" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {weighIn && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <Scale className="size-3.5" />
                  <span>Weigh-in</span>
                  <SourceBadge source={weighIn.source} />
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <Metric label="Weight" value={`${weighIn.weightKg} kg`} />
                  <Metric label="State" value={weighIn.fasted ? 'Fasted' : 'Unfasted'} />
                  {weighIn.scaleBodyFatPct != null && (
                    <Metric label="Scale BF%" value={`${weighIn.scaleBodyFatPct}%`} />
                  )}
                </div>
              </div>
            )}

            {nutrition && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <Utensils className="size-3.5" />
                  <span>Nutrition</span>
                  <SourceBadge source={nutrition.source} />
                  <Badge variant={nutrition.isCompleteDay ? 'outline' : 'destructive'} className="text-[10px]">
                    {nutrition.isCompleteDay ? 'Complete day' : 'Partial day'}
                  </Badge>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Metric label="Calories" value={`${nutrition.calories} kcal`} />
                  <Metric label="Protein" value={`${nutrition.proteinG} g`} />
                  <Metric label="Carbs" value={`${nutrition.carbsG} g`} />
                  <Metric label="Fat" value={`${nutrition.fatG} g`} />
                  {nutrition.fiberG != null && <Metric label="Fiber" value={`${nutrition.fiberG} g`} />}
                  {nutrition.waterMl != null && <Metric label="Water" value={`${nutrition.waterMl} ml`} />}
                  {nutrition.mealCount != null && <Metric label="Meals" value={String(nutrition.mealCount)} />}
                </div>
                {nutrition.notes && (
                  <p className="text-xs text-muted-foreground">Notes: {nutrition.notes}</p>
                )}
              </div>
            )}

            {(biometric || subjective) && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <Moon className="size-3.5" />
                  <span>Recovery & Sleep</span>
                  {biometric && <SourceBadge source={biometric.source} />}
                  {biometric?.syncedAt && (
                    <span className="text-[10px] font-normal normal-case">
                      synced {fmtTime(biometric.syncedAt)}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {biometric?.sleepDurationMins != null && (
                    <Metric
                      label="Sleep"
                      value={`${fmtSleep(biometric.sleepDurationMins)} (${biometric.sleepDurationMins}m)`}
                      locked={lockedBio.has('sleepDurationMins')}
                    />
                  )}
                  {biometric?.sleepEfficiencyPct != null && (
                    <Metric
                      label="Efficiency"
                      value={`${biometric.sleepEfficiencyPct}%`}
                      locked={lockedBio.has('sleepEfficiencyPct')}
                    />
                  )}
                  {biometric?.hrvRmssdMs != null && (
                    <Metric
                      label="HRV RMSSD"
                      value={`${biometric.hrvRmssdMs} ms`}
                      locked={lockedBio.has('hrvRmssdMs')}
                    />
                  )}
                  {biometric?.restingHrBpm != null && (
                    <Metric
                      label="Resting HR"
                      value={`${biometric.restingHrBpm} bpm`}
                      locked={lockedBio.has('restingHrBpm')}
                    />
                  )}
                  {biometric?.deepSleepMins != null && (
                    <Metric label="Deep" value={fmtSleep(biometric.deepSleepMins)} locked={lockedBio.has('deepSleepMins')} />
                  )}
                  {biometric?.remSleepMins != null && (
                    <Metric label="REM" value={fmtSleep(biometric.remSleepMins)} locked={lockedBio.has('remSleepMins')} />
                  )}
                  {biometric?.lightSleepMins != null && (
                    <Metric label="Light" value={fmtSleep(biometric.lightSleepMins)} locked={lockedBio.has('lightSleepMins')} />
                  )}
                  {biometric?.awakeMins != null && (
                    <Metric label="Awake" value={fmtSleep(biometric.awakeMins)} locked={lockedBio.has('awakeMins')} />
                  )}
                  {biometric?.respiratoryRate != null && (
                    <Metric label="Resp. Rate" value={`${biometric.respiratoryRate} /min`} locked={lockedBio.has('respiratoryRate')} />
                  )}
                  {biometric?.spo2Pct != null && (
                    <Metric label="SpO2" value={`${biometric.spo2Pct}%`} locked={lockedBio.has('spo2Pct')} />
                  )}
                  {biometric?.skinTempDeltaC != null && (
                    <Metric label="Skin Temp Δ" value={`${biometric.skinTempDeltaC > 0 ? '+' : ''}${biometric.skinTempDeltaC}°C`} locked={lockedBio.has('skinTempDeltaC')} />
                  )}
                  {biometric?.readinessScore != null && (
                    <Metric label="Readiness" value={String(biometric.readinessScore)} locked={lockedBio.has('readinessScore')} />
                  )}
                  {subjective?.energyScore != null && (
                    <Metric label="Energy" value={`${subjective.energyScore}/5`} />
                  )}
                  {subjective?.sleepQuality != null && (
                    <Metric label="Sleep Quality" value={`${subjective.sleepQuality}/5`} />
                  )}
                  {subjective?.sorenessScore != null && (
                    <Metric label="Soreness" value={`${subjective.sorenessScore}/5`} />
                  )}
                  {subjective?.stressScore != null && (
                    <Metric label="Stress" value={`${subjective.stressScore}/5`} />
                  )}
                </div>
                {subjective?.jointPainNotes && (
                  <p className="text-xs text-muted-foreground">Joint pain: {subjective.jointPainNotes}</p>
                )}
              </div>
            )}

            {activity && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <Activity className="size-3.5" />
                  <span>Activity & Conditioning</span>
                  <SourceBadge source={activity.source} />
                  {activity.syncedAt && (
                    <span className="text-[10px] font-normal normal-case">
                      synced {fmtTime(activity.syncedAt)}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {activity.steps != null && (
                    <Metric label="Steps" value={activity.steps.toLocaleString()} locked={lockedAct.has('steps')} />
                  )}
                  {activity.distanceM != null && (
                    <Metric label="Distance" value={`${(activity.distanceM / 1000).toFixed(2)} km`} locked={lockedAct.has('distanceM')} />
                  )}
                  {activity.activeCalories != null && (
                    <Metric label="Active kcal" value={`${activity.activeCalories}`} locked={lockedAct.has('activeCalories')} />
                  )}
                  {activity.totalCaloriesBurned != null && (
                    <Metric label="Total burn" value={`${activity.totalCaloriesBurned} kcal`} locked={lockedAct.has('totalCaloriesBurned')} />
                  )}
                  {activity.zone2Mins != null && (
                    <Metric label="Zone 2" value={`${activity.zone2Mins} min`} locked={lockedAct.has('zone2Mins')} />
                  )}
                  {activity.hiitMins != null && (
                    <Metric label="HIIT" value={`${activity.hiitMins} min`} locked={lockedAct.has('hiitMins')} />
                  )}
                  {activity.moderateActiveMins != null && (
                    <Metric label="Moderate" value={`${activity.moderateActiveMins} min`} locked={lockedAct.has('moderateActiveMins')} />
                  )}
                  {activity.vigorousActiveMins != null && (
                    <Metric label="Vigorous" value={`${activity.vigorousActiveMins} min`} locked={lockedAct.has('vigorousActiveMins')} />
                  )}
                </div>
                {wearableWorkouts.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {wearableWorkouts.map((w, i) => (
                      <Badge key={`${w.type ?? 'workout'}-${i}`} variant="outline" className="text-xs">
                        {w.type ?? 'Workout'} {w.durationMins != null ? `· ${w.durationMins} min` : ''}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
