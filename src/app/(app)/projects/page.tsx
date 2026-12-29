import React, { Suspense } from 'react';
import { ProjectsIndexClient } from '@/components/projects/ProjectsIndexClient';
import { LoadingCards } from '@/components/ui/Primitives';

export default function ProjectsPage() {
  return (
    <Suspense fallback={<LoadingCards count={3} />}>
      <ProjectsIndexClient />
    </Suspense>
  );
}
