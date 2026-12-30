import { SignupForm } from '@/components/auth/signup-form';
import { BrandWordmark } from '@/components/shared/brand-wordmark';

export default function SignupPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 bg-background p-4">
      <BrandWordmark size="lg" />
      <SignupForm />
    </main>
  );
}
