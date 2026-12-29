import React, { Suspense } from 'react';
import { IdeaWorkspaceClient } from '@/components/ideas/IdeaWorkspaceClient';
import { LoadingCards } from '@/components/ui/Primitives';

async function IdeaWorkspaceLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <IdeaWorkspaceClient ideaId={id} />;
}

export default function IdeaWorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<LoadingCards count={4} />}>
      <IdeaWorkspaceLoader params={params} />
    </Suspense>
  );
}
