import { LoginForm } from '@/components/auth/login-form';
import { BrandWordmark } from '@/components/shared/brand-wordmark';

export default function LoginPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 bg-background p-4">
      <BrandWordmark size="lg" />
      <LoginForm />
    </main>
  );
}
