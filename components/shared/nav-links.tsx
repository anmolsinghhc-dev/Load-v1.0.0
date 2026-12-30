'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

interface NavItem {
  href: string;
  label: 'plan' | 'track' | 'analysis' | 'settings';
  match: (pathname: string) => boolean;
}

const LINKS: readonly NavItem[] = [
  {
    href: '/control-loop/blueprint',
    label: 'plan',
    match: (p) =>
      p.startsWith('/control-loop/blueprint') ||
      p.startsWith('/programs') ||
      p.startsWith('/exercises'),
  },
  {
    href: '/',
    label: 'track',
    match: (p) =>
      p === '/' ||
      p.startsWith('/session') ||
      p.startsWith('/control-loop/check-in') ||
      p.startsWith('/history'),
  },
  {
    href: '/control-loop',
    label: 'analysis',
    match: (p) =>
      p === '/control-loop' ||
      p.startsWith('/control-loop/activity') ||
      p.startsWith('/progress'),
  },
  {
    href: '/settings',
    label: 'settings',
    match: (p) => p.startsWith('/settings'),
  },
];

export function NavLinks() {
  const pathname = usePathname();
  const locale = useLocale();
  const t = useTranslations('navigation');
  return (
    <nav className="border-t border-border">
      <div className="mx-auto flex w-full max-w-5xl gap-1 overflow-x-auto px-4 sm:px-6">
        {LINKS.map((link) => {
          const active = link.match(pathname);
          return (
            <Link
              key={link.href}
              href={link.href}
              className={cn(
                'relative -mb-px flex shrink-0 items-center border-b-2 px-3 py-2.5 text-sm font-semibold tracking-tight transition-colors',
                locale === 'zh-CN' && 'whitespace-nowrap',
                active
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t(link.label)}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
