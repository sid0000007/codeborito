import Link from 'next/link';
import { Compass } from 'lucide-react';
import { EmptyState } from '@/components/ui/states';

export default function NotFound() {
  return (
    <EmptyState
      icon={Compass}
      title="Page not found"
      description="This page doesn't exist, or the feature hasn't shipped yet."
      action={
        <Link href="/" className="text-sm font-medium text-zinc-900 underline underline-offset-4">
          Back to dashboard
        </Link>
      }
    />
  );
}
