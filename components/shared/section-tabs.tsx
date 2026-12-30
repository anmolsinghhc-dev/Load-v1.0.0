'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

type NavLabelKey =
  | 'phases'
  | 'programs'
  | 'catalog'
  | 'workout'
  | 'dailyCheckIn'
  | 'history'
  | 'overview'
  | 'bodyAndStrength'
  | 'activity';

interface SectionTab {
  href: string;
  labelKey: NavLabelKey;
  match: (pathname: string) => boolean;
}

const PLAN_TABS: readonly SectionTab[] = [
  {
    href: '/control-loop/blueprint',
    labelKey: 'phases',
    match: (p) => p.startsWith('/control-loop/blueprint'),
  },
  {
    href: '/programs',
    labelKey: 'programs',
    match: (p) => p.startsWith('/programs'),
  },
  {
    href: '/exercises',
    labelKey: 'catalog',
    match: (p) => p.startsWith('/exercises'),
  },
];

const TRACK_TABS: readonly SectionTab[] = [
  {
    href: '/',
    labelKey: 'workout',
    match: (p) => p === '/' || p.startsWith('/session'),
  },
  {
    href: '/control-loop/check-in',
    labelKey: 'dailyCheckIn',
    match: (p) => p.startsWith('/control-loop/check-in'),
  },
  {
    href: '/history',
    labelKey: 'history',
    match: (p) => p.startsWith('/history'),
  },
];

const ANALYSIS_TABS: readonly SectionTab[] = [
  {
    href: '/control-loop',
    labelKey: 'overview',
    match: (p) => p === '/control-loop',
  },
  {
    href: '/progress',
    labelKey: 'bodyAndStrength',
    match: (p) => p.startsWith('/progress'),
  },
  {
    href: '/control-loop/activity',
    labelKey: 'activity',
    match: (p) => p.startsWith('/control-loop/activity'),
  },
];

function SectionTabs({ tabs }: { tabs: readonly SectionTab[] }) {
  const pathname = usePathname();
  const t = useTranslations('navigation');

  return (
    <div className="flex gap-1 overflow-x-auto rounded-lg border border-border bg-muted/40 p-1">
      {tabs.map((tab) => {
        const active = tab.match(pathname);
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

export function PlanTabs() {
  return <SectionTabs tabs={PLAN_TABS} />;
}

export function TrackTabs() {
  return <SectionTabs tabs={TRACK_TABS} />;
}

export function AnalysisTabs() {
  return <SectionTabs tabs={ANALYSIS_TABS} />;
}
