import { Activity } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { requireSession } from '@/lib/auth';
import { ControlLoopTabs } from '@/components/control-loop/control-loop-tabs';
import { DashboardView } from '@/components/control-loop/dashboard-view';

export default async function ControlLoopPage() {
  await requireSession();
  const t = await getTranslations('controlLoop');

  return (
    <main className="flex-1 px-4 py-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-5">
        <div className="flex items-center gap-3">
          <Activity className="size-6" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
            <p className="text-xs text-muted-foreground">{t('subtitle')}</p>
          </div>
        </div>
        <ControlLoopTabs />
        <DashboardView />
      </div>
    </main>
  );
}
