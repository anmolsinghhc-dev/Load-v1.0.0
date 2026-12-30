'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  RefreshCw,
  Undo2,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { cn } from '@/lib/utils';

type FilterKind = 'all' | 'mcp' | 'adjustments' | 'errors';

interface TokenInfo {
  name: string;
  prefix: string;
  revoked: boolean;
}

interface McpAuditItem {
  id: string;
  tool: string;
  scope: string;
  outcome: 'OK' | 'REFUSED' | 'ERROR';
  errorCode: string | null;
  argsSummary: unknown;
  token: TokenInfo;
  createdAt: string;
}

interface AdjustmentItem {
  id: string;
  phaseId: string | null;
  correlationId: string | null;
  category: string;
  status: 'COMMITTED' | 'REVERTED';
  summary: string;
  rationale: string;
  diffJson: unknown;
  revertedById: string | null;
  source: string;
  token: TokenInfo | null;
  createdAt: string;
}

type FeedEntry =
  | { kind: 'mcp'; id: string; createdAt: string; data: McpAuditItem }
  | { kind: 'adjustment'; id: string; createdAt: string; data: AdjustmentItem };

const NON_REVERTIBLE_CATEGORIES = new Set(['PHASE_TRANSITION']);

function fmtDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

export function ActivityView() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKind>('all');
  const [mcpAudits, setMcpAudits] = useState<McpAuditItem[]>([]);
  const [adjustments, setAdjustments] = useState<AdjustmentItem[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [revertingId, setRevertingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/control-loop/activity?limit=100');
      if (!res.ok) throw new Error('activity');
      const j = (await res.json()) as {
        mcpAudits?: McpAuditItem[];
        adjustments?: AdjustmentItem[];
      };
      setMcpAudits(j.mcpAudits ?? []);
      setAdjustments(j.adjustments ?? []);
    } catch {
      setError('Could not load activity log.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const latestCommittedByCategory = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of adjustments) {
      if (entry.status === 'COMMITTED' && !map.has(entry.category)) {
        map.set(entry.category, entry.id);
      }
    }
    return map;
  }, [adjustments]);

  const feed = useMemo(() => {
    const items: FeedEntry[] = [];
    if (filter !== 'adjustments') {
      for (const m of mcpAudits) {
        if (filter === 'errors' && m.outcome === 'OK') continue;
        items.push({ kind: 'mcp', id: `mcp:${m.id}`, createdAt: m.createdAt, data: m });
      }
    }
    if (filter !== 'mcp' && filter !== 'errors') {
      for (const a of adjustments) {
        items.push({ kind: 'adjustment', id: `adj:${a.id}`, createdAt: a.createdAt, data: a });
      }
    }
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return items;
  }, [filter, mcpAudits, adjustments]);

  const stats = useMemo(() => {
    const ok = mcpAudits.filter((m) => m.outcome === 'OK').length;
    const failed = mcpAudits.filter((m) => m.outcome !== 'OK').length;
    return {
      totalMcp: mcpAudits.length,
      ok,
      failed,
      totalAdjustments: adjustments.length,
    };
  }, [mcpAudits, adjustments]);

  async function revertAdjustment(id: string) {
    setRevertingId(id);
    try {
      const res = await fetch(`/api/control-loop/adjustments/${encodeURIComponent(id)}/revert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rationale: 'Reverted from Analysis -> Activity feed.' }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not revert adjustment.');
      toast.success('Adjustment reverted via compensating version.');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not revert adjustment.');
    } finally {
      setRevertingId(null);
    }
  }

  function toggleExpanded(id: string) {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Muse calls</p>
            <p className="text-xl font-bold tabular-nums">{stats.totalMcp}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Succeeded</p>
            <p className="text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {stats.ok}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Refused / Failed</p>
            <p className="text-xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
              {stats.failed}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-[11px] text-muted-foreground">Adjustments</p>
            <p className="text-xl font-bold tabular-nums">{stats.totalAdjustments}</p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg border border-border bg-muted/40 p-1">
          {(
            [
              ['all', 'All'],
              ['mcp', 'Muse Calls'],
              ['adjustments', 'Adjustments'],
              ['errors', 'Refused / Errors'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                filter === id
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={cn('mr-1.5 size-3.5', loading && 'animate-spin')} />
          Refresh
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <h2 className="text-base font-semibold">Activity & Audit Feed</h2>
          <p className="text-xs text-muted-foreground">
            Every MCP write call made by Muse alongside every target or policy adjustment.
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" />
              Loading activity...
            </div>
          ) : error ? (
            <p className="py-6 text-center text-sm text-destructive">{error}</p>
          ) : feed.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No matching activity recorded yet.
            </p>
          ) : (
            feed.map((item) => {
              const isOpen = Boolean(expanded[item.id]);
              if (item.kind === 'mcp') {
                const m = item.data;
                const Icon =
                  m.outcome === 'OK'
                    ? CheckCircle2
                    : m.outcome === 'REFUSED'
                      ? AlertCircle
                      : XCircle;
                const iconClass =
                  m.outcome === 'OK'
                    ? 'text-emerald-500'
                    : m.outcome === 'REFUSED'
                      ? 'text-amber-500'
                      : 'text-rose-500';
                return (
                  <div
                    key={item.id}
                    className="rounded-md border border-border/70 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(item.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        {isOpen ? (
                          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <Icon className={cn('size-4 shrink-0', iconClass)} />
                        <span className="truncate font-semibold">{m.tool}</span>
                        <Badge variant="outline" className="text-[10px]">
                          <Bot className="mr-1 size-3" />
                          {m.token.name}
                        </Badge>
                        <Badge
                          variant={m.outcome === 'OK' ? 'secondary' : 'destructive'}
                          className="text-[10px]"
                        >
                          {m.outcome}
                        </Badge>
                        {m.errorCode && (
                          <span className="text-[10px] text-muted-foreground">{m.errorCode}</span>
                        )}
                      </button>
                      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                        {fmtDateTime(m.createdAt)}
                      </span>
                    </div>
                    {isOpen && (
                      <div className="mt-2 space-y-1.5 border-t border-border/60 pt-2">
                        <p className="text-[11px] text-muted-foreground">
                          Scope: <span className="font-mono text-foreground">{m.scope}</span>
                        </p>
                        <pre className="max-h-48 overflow-auto rounded bg-muted/50 p-2 font-mono text-[11px]">
                          {JSON.stringify(m.argsSummary, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              }

              const a = item.data;
              const canRevert =
                a.status === 'COMMITTED' &&
                !NON_REVERTIBLE_CATEGORIES.has(a.category) &&
                latestCommittedByCategory.get(a.category) === a.id;
              return (
                <div
                  key={item.id}
                  className="rounded-md border border-border/70 bg-muted/15 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleExpanded(item.id)}
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                    >
                      {isOpen ? (
                        <ChevronDown className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="secondary" className="text-[10px]">
                            {a.category}
                          </Badge>
                          <Badge
                            variant={a.status === 'REVERTED' ? 'destructive' : 'outline'}
                            className="text-[10px]"
                          >
                            {a.status}
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            {a.token ? `Muse (${a.token.name})` : a.source}
                          </Badge>
                        </div>
                        <p className="font-medium text-foreground">{a.summary}</p>
                        <p className="text-muted-foreground">{a.rationale}</p>
                      </div>
                    </button>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {fmtDateTime(a.createdAt)}
                      </span>
                      {canRevert && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={revertingId === a.id}
                          onClick={() => void revertAdjustment(a.id)}
                        >
                          {revertingId === a.id ? (
                            <Loader2 className="mr-1 size-3 animate-spin" />
                          ) : (
                            <Undo2 className="mr-1 size-3" />
                          )}
                          Revert
                        </Button>
                      )}
                    </div>
                  </div>
                  {isOpen && (
                    <pre className="mt-2 max-h-48 overflow-auto rounded border-t border-border/60 bg-muted/50 p-2 font-mono text-[11px]">
                      {JSON.stringify(a.diffJson, null, 2)}
                    </pre>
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
