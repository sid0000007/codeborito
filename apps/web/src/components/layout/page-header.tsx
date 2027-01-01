import type { ReactNode } from 'react';

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  /** Small line above the title, e.g. the section or the repository. */
  eyebrow?: ReactNode;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 space-y-1.5">
        {eyebrow ? <p className="text-[15px] text-zinc-600">{eyebrow}</p> : null}
        <h1 className="text-[28px] leading-9 font-semibold tracking-tight text-zinc-900 sm:text-[32px] sm:leading-10">
          {title}
        </h1>
        {description ? <p className="text-[15px] text-zinc-500">{description}</p> : null}
      </div>
      {actions ? (
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{actions}</div>
      ) : null}
    </header>
  );
}
