import React, { Suspense } from 'react';
import { ProjectWorkspaceClient } from '@/components/projects/ProjectWorkspaceClient';
import { LoadingCards } from '@/components/ui/Primitives';

async function ProjectWorkspaceLoader({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ProjectWorkspaceClient projectId={id} />;
}

export default function ProjectWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<LoadingCards count={4} />}>
      <ProjectWorkspaceLoader params={params} />
    </Suspense>
  );
}
