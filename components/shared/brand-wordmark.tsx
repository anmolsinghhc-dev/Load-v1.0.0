import { cn } from '@/lib/utils';

interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className }: BrandMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1000 1000"
      aria-hidden="true"
      className={cn('shrink-0 rounded-[4px]', className)}
    >
      <rect width="1000" height="1000" fill="#FE4600" />
      <path d="M140 155 H423 L546 278 V354 H140 Z" fill="#000000" />
      <rect x="140" y="401" width="548" height="199" fill="#000000" />
      <rect x="140" y="647" width="690" height="199" fill="#000000" />
    </svg>
  );
}

interface BrandWordmarkProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: { text: 'text-lg', mark: 'size-5', gap: 'gap-2' },
  md: { text: 'text-xl', mark: 'size-6', gap: 'gap-2' },
  lg: { text: 'text-3xl', mark: 'size-9 rounded-[6px]', gap: 'gap-3' },
} as const;

export function BrandWordmark({ className, size = 'md' }: BrandWordmarkProps) {
  const s = SIZE_CLASSES[size];
  return (
    <span className={cn('inline-flex select-none items-center', s.gap, className)}>
      <BrandMark className={s.mark} />
      <span
        className={cn(
          'font-extrabold italic leading-none tracking-[-0.04em] text-foreground',
          s.text,
        )}
      >
        Load
      </span>
    </span>
  );
}
