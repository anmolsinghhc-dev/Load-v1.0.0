import { Activity } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { requireSession } from '@/lib/auth';
import { AnalysisTabs } from '@/components/shared/section-tabs';
import { DashboardView } from '@/components/control-loop/dashboard-view';

export default async function ControlLoopPage() {
  await requireSession();
  const t = await getTranslations('controlLoop');

  return (
    <main className="flex-1 px-4 py-6 sm:px-6">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div className="flex items-center gap-3">
          <Activity className="size-6" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
            <p className="text-xs text-muted-foreground">{t('subtitle')}</p>
          </div>
        </div>
        <AnalysisTabs />
        <DashboardView />
      </div>
    </main>
  );
}
