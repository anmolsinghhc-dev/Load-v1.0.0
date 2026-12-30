import { History } from 'lucide-react';
import { requireSession } from '@/lib/auth';
import { AnalysisTabs } from '@/components/shared/section-tabs';
import { ActivityView } from '@/components/control-loop/activity-view';

export default async function ControlLoopActivityPage() {
  await requireSession();

  return (
    <main className="flex-1 px-4 py-6 sm:px-6">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div className="flex items-center gap-3">
          <History className="size-6" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Activity & Audit</h1>
            <p className="text-xs text-muted-foreground">
              Full transparency log of every Muse MCP action and target/policy adjustment.
            </p>
          </div>
        </div>
        <AnalysisTabs />
        <ActivityView />
      </div>
    </main>
  );
}
