import React, { Suspense } from 'react';
import { BriefingsWorkspace } from '@/components/briefings/BriefingsWorkspace';
import { LoadingCards } from '@/components/ui/Primitives';

export default function BriefingsPage() {
  return (
    <Suspense fallback={<LoadingCards count={4} />}>
      <BriefingsWorkspace />
    </Suspense>
  );
}
