export function stageTimer(stage: string) {
  const start = performance.now();
  return () => {
    if (process.env.NODE_ENV === 'development') {
      console.debug('[ARC timing]', stage, Math.round(performance.now() - start), 'ms');
    }
  };
}
