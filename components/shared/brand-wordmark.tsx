import { cn } from '@/lib/utils';

interface BrandWordmarkProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: 'text-lg',
  md: 'text-xl',
  lg: 'text-3xl',
} as const;

export function BrandWordmark({ className, size = 'md' }: BrandWordmarkProps) {
  return (
    <span
      className={cn(
        'select-none font-extrabold italic leading-none tracking-[-0.04em] text-foreground',
        SIZE_CLASSES[size],
        className,
      )}
    >
      Load
    </span>
  );
}
