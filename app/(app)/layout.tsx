import Link from 'next/link';
import { LogoutButton } from '@/components/auth/logout-button';
import { NavLinks } from '@/components/shared/nav-links';
import { BrandWordmark } from '@/components/shared/brand-wordmark';
import { OfflineIndicator } from '@/components/shared/offline-indicator';
import { SyncBootstrap } from '@/components/shared/sync-bootstrap';
import { UnsentSetsNotice } from '@/components/shared/unsent-sets-notice';
import { ThemeToggle } from '@/components/shared/theme-toggle';
import { LanguageSelector } from '@/components/shared/language-selector';
import { getCurrentUserId } from '@/lib/auth';

// Layout for protected routes (post-login).
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // From the session cookie, no database call. The offline queue is scoped to
  // this account (issue #490).
  const userId = await getCurrentUserId();
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SyncBootstrap userId={userId} />
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center">
            <BrandWordmark size="md" />
          </Link>
          <div className="flex items-center gap-2">
            <OfflineIndicator userId={userId} />
            <UnsentSetsNotice userId={userId} />
            <LanguageSelector />
            <ThemeToggle />
            <LogoutButton />
          </div>
        </div>
        <NavLinks />
      </header>
      {children}
    </div>
  );
}
