import Link from 'next/link';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { LocalHome } from '@/features/local/local-home';
import { SystemStatusCard } from '@/features/system/system-status-card';

export default function DashboardPage() {
  return (
    <LocalHome
      hosted={
        <>
          <PageHeader
            title="Dashboard"
            description="Your repositories, detected engineering phase and lessons will appear here."
          />
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Repositories</CardTitle>
                <CardDescription>Connected GitHub repositories.</CardDescription>
              </CardHeader>
              <CardContent>
                <Link href="/repositories" className="underline">
                  Connect GitHub and manage monitored repositories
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
