import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const variants = {
  /** The one main action of a view: teal pill. */
  primary: 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-zinc-300',
  /** Neutral action next to a primary one. */
  secondary:
    'border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50 disabled:text-zinc-400',
  /** Teal outline: entry points such as "Ask the tutor". */
  outline:
    'border-[1.5px] border-brand-500 bg-white text-brand-600 hover:bg-brand-50 disabled:border-zinc-300 disabled:text-zinc-400',
  /** Soft teal fill. */
  subtle: 'bg-brand-50 text-brand-700 hover:bg-brand-100 disabled:text-zinc-400',
  ghost: 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:text-zinc-400',
} as const;

const sizes = {
  sm: 'h-8 px-3.5 text-[13px]',
  md: 'h-10 px-5 text-sm',
  icon: 'size-10 p-0',
} as const;

export type ButtonVariant = keyof typeof variants;
export type ButtonSize = keyof typeof sizes;

/** Button look for other elements, e.g. a Next.js <Link>. */
export function buttonClasses({
  variant = 'primary',
  size = 'md',
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}): string {
  return cn(
    'inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap transition-colors',
    'focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:outline-none',
    'disabled:cursor-not-allowed [&_svg]:size-4 [&_svg]:shrink-0',
    variants[variant],
    sizes[size],
    className,
  );
}

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  return <button type={type} className={buttonClasses({ variant, size, className })} {...props} />;
}
