import { ClipboardCheck } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { requireSession } from '@/lib/auth';
import { db } from '@/lib/db';
import { ControlLoopTabs } from '@/components/control-loop/control-loop-tabs';
import { CheckInView } from '@/components/control-loop/check-in-view';

export default async function ControlLoopCheckInPage() {
  const auth = await requireSession();
  const t = await getTranslations('controlLoop');
  const user = await db.user.findUnique({
    where: { id: auth.userId },
    select: { timezone: true, sex: true, heightCm: true },
  });

  return (
    <main className="flex-1 px-4 py-6">
      <div className="mx-auto flex max-w-4xl flex-col gap-5">
        <div className="flex items-center gap-3">
          <ClipboardCheck className="size-6" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
            <p className="text-xs text-muted-foreground">{t('subtitle')}</p>
          </div>
        </div>
        <ControlLoopTabs />
        <CheckInView
          timezone={user?.timezone ?? 'UTC'}
          sex={user?.sex ?? null}
          heightCm={user?.heightCm ?? null}
        />
      </div>
    </main>
  );
}
