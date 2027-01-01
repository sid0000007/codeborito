import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { PageHeader } from '@/components/layout/page-header';
import { buttonClasses } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { LocalHome } from '@/features/local/local-home';
import { SystemStatusCard } from '@/features/system/system-status-card';

const steps = [
  {
    title: 'Connect a repository',
    text: 'Pick the GitHub repositories to follow. The first sync starts right away.',
  },
  {
    title: 'See your stage',
    text: 'codeborito reads the code and recent commits and finds which engineering phase you are in.',
  },
  {
    title: 'Learn from your own code',
    text: 'Lessons, diagrams and the tutor explain the concepts your code relies on next.',
  },
];

export default function DashboardPage() {
  return (
    <LocalHome
      hosted={
        <>
          <PageHeader
            eyebrow="Dashboard"
            title="Welcome to codeborito"
            description="Your repositories, detected engineering phase and lessons will appear here."
          />
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
            <Card>
              <CardHeader>
                <p className="text-xs font-bold tracking-wide text-brand-600 uppercase">
                  Get started
                </p>
                <CardTitle>Repositories</CardTitle>
                <CardDescription>Connected GitHub repositories.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <ol className="space-y-4">
                  {steps.map((step, i) => (
                    <li key={step.title} className="flex gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">
                        {i + 1}
                      </span>
                      <div className="min-w-0 pt-1">
                        <p className="text-[15px] font-semibold text-zinc-900">{step.title}</p>
                        <p className="text-sm text-zinc-500">{step.text}</p>
                      </div>
                    </li>
                  ))}
                </ol>
                <Link
                  href="/repositories"
                  className={buttonClasses({ className: 'w-full sm:w-auto' })}
                >
                  Connect GitHub and manage monitored repositories
                  <ArrowRight aria-hidden />
                </Link>
              </CardContent>
            </Card>
            <SystemStatusCard />
          </div>
        </>
      }
    />
  );
}
