'use client';

import { useTranslations } from 'next-intl';
import { Watch } from 'lucide-react';
import type { WearableIngestMode } from '@/lib/prisma-client';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';

interface Props {
  mode: WearableIngestMode;
}

export function WearableModeSection({ mode }: Props) {
  const t = useTranslations('settings.wearables');

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Watch className="size-5" />
          <h2 className="text-base font-semibold">{t('title')}</h2>
        </div>
        <p className="text-xs text-muted-foreground">{t('description')}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3 rounded-md border border-emerald-500/40 bg-emerald-500/5 p-3">
          <div className="space-y-1">
            <p className="text-sm font-medium">{t('museTitle')}</p>
            <p className="text-xs text-muted-foreground">{t('museDescription')}</p>
          </div>
          <Badge variant={mode === 'MUSE_ORCHESTRATED' ? 'default' : 'secondary'}>
            {t('activeBadge')}
          </Badge>
        </div>

        <div className="flex items-start justify-between gap-3 rounded-md border border-border/60 bg-muted/30 p-3 opacity-80">
          <div className="space-y-1">
            <p className="text-sm font-medium">{t('directTitle')}</p>
            <p className="text-xs text-muted-foreground">{t('directDescription')}</p>
          </div>
          <Badge variant="outline">{t('provisionedBadge')}</Badge>
        </div>
      </CardContent>
    </Card>
  );
}
