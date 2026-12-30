/** Display helpers only. Keep analytics math authoritative in the productivity API. */
export function formatInsightMinutes(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes)) return '—';
  const n = Math.max(0, Math.round(minutes));
  if (!n) return '0m';
  return n < 60 ? `${n}m` : `${Math.floor(n / 60)}h ${String(n % 60).padStart(2, '0')}m`;
}

export function formatSharePercent(
  part: number | null | undefined,
  total: number | null | undefined
): string {
  if (
    part == null ||
    total == null ||
    !Number.isFinite(part) ||
    !Number.isFinite(total) ||
    total <= 0
  ) {
    return '—';
  }
  if (part <= 0) return '0%';
  const pct = (part / total) * 100;
  if (pct < 1) return '<1%';
  return `${Math.min(100, Math.round(pct))}%`;
}

export function insightAppLabel(raw: string): string {
  const key = raw.toLowerCase().trim().replace(/\.exe$/, '').replace(/[^a-z0-9]/g, '');
  const labels: Record<string, string> = {
    code: 'VS Code', vscode: 'VS Code', visualstudiocode: 'VS Code',
    chrome: 'Chrome', googlechrome: 'Chrome', msedge: 'Microsoft Edge', microsoftedge: 'Microsoft Edge',
    firefox: 'Firefox', brave: 'Brave', opera: 'Opera', explorer: 'File Explorer',
    windowsexplorer: 'File Explorer', chatgpt: 'ChatGPT', antigravity: 'Antigravity',
    windowsterminal: 'Windows Terminal', powershell: 'PowerShell', pwsh: 'PowerShell', cmd: 'Command Prompt',
    arcfocustimer: 'ARC Focus Timer', arctasks: 'ARC Tasks',
  };
  return labels[key] ?? raw;
}

export function groupInsightApps(rows: { appName: string; minutes: number }[]) {
  const grouped = new Map<string, { name: string; minutes: number }>();
  for (const row of rows) {
    const name = insightAppLabel(row.appName);
    const key = name.toLowerCase();
    const previous = grouped.get(key);
    grouped.set(key, { name: previous?.name ?? name, minutes: (previous?.minutes ?? 0) + Math.max(0, row.minutes) });
  }
  return [...grouped.values()].sort((a, b) => b.minutes - a.minutes);
}
