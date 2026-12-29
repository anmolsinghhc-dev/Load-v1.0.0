'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

const TABS = [
  { href: '/control-loop', labelKey: 'tabs.dashboard', exact: true },
  { href: '/control-loop/blueprint', labelKey: 'tabs.blueprint', exact: false },
  { href: '/control-loop/check-in', labelKey: 'tabs.checkIn', exact: false },
] as const;

export function ControlLoopTabs() {
  const pathname = usePathname();
  const t = useTranslations('controlLoop');

  return (
    <div className="flex gap-1 overflow-x-auto rounded-lg border border-border bg-muted/40 p-1">
      {TABS.map((tab) => {
        const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={cn(
              'min-h-tap flex shrink-0 items-center justify-center rounded-md px-3.5 py-2 text-sm font-medium transition-colors',
              active
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t(tab.labelKey)}
          </Link>
        );
      })}
    </div>
  );
}
