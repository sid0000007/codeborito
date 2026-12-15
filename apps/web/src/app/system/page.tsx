import type { Metadata } from 'next';
import { PageHeader } from '@/components/layout/page-header';
import { SystemStatusCard } from '@/features/system/system-status-card';

export const metadata: Metadata = { title: 'System status' };

export default function SystemStatusPage() {
  return (
    <>
      <PageHeader
        title="System status"
        description="Health of the local API and its infrastructure dependencies."
      />
      <SystemStatusCard />
    </>
  );
}
