import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

/**
 * Optional, privacy-first local Windows activity tracker.
 *
 * HARD GUARANTEES:
 * - Disabled by default until explicitly enabled by the user.
 * - Never records keystrokes, clipboard contents, passwords, private messages, or screenshots.
 * - Auto-pauses when Windows is locked or the user is idle beyond idleThresholdSeconds.
 * - Stores sanitized app/duration metadata locally with atomic .bak crash recovery.
 * - Respects excludedApps, allowedProjectDirs, categoryPermissions, retentionDays, and ARC Emergency Stop.
 * - Uses a persistent PowerShell/Win32 worker (Add-Type compiled once) to keep CPU usage minimal.
 */

export type ActivityConfidence = 'high' | 'medium' | 'none';

export type ActivityCaptureState =
  | 'disabled'
  | 'paused'
  | 'emergency_stop'
  | 'locked'
  | 'idle'
  | 'capturing'
  | 'no_window'
  | 'probe_error'
  | 'waiting';

export interface LocalProjectRule {
  id: string;
  project_id: string;
  label?: string;
  app_names: string[];
  path_keywords: string[];
  window_keywords: string[];
  category?: string;
  enabled: boolean;
}

export interface LocalKnownProject {
  id: string;
  name: string;
}

export interface LocalActivitySample {
  appName: string;
  windowLabel: string;
  repoPathHint: string | null;
  idleSeconds: number;
  isLocked: boolean;
  timestampMs: number;
  hwnd?: number;
  sessionId?: number;
}

export interface LocalActivityEntry {
  id: string;
  appName: string;
  sanitizedLabel: string;
  repoPathHint: string | null;
  projectId?: string | null;
  projectName?: string | null;
  category?: string;
  confidence?: ActivityConfidence;
  matchReason?: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  isIdle: boolean;
  isLocked: boolean;
  sessionBoundary: 'app_switch' | 'idle' | 'lock' | 'pause' | 'shutdown' | 'open';
}

export interface LocalActivityConfig {
  trackingEnabled: boolean;
  paused: boolean;
  localOnly: boolean;
  idleThresholdSeconds: number;
  pollIntervalSeconds: number;
  retentionDays: number;
  excludedApps: string[];
  allowedProjectDirs: string[];
  categoryPermissions?: Partial<Record<string, boolean>>;
  projectRules?: LocalProjectRule[];
  knownProjects?: LocalKnownProject[];
}

export interface LocalActivityAggregate {
  appName: string;
  totalSeconds: number;
  isIdle: boolean;
  startedAt: string;
  endedAt: string;
  entryCount: number;
  projectId?: string | null;
  projectName?: string | null;
  category?: string;
  confidence?: ActivityConfidence;
  matchReason?: string;
}

export interface LocalActivityStats {
  trackingEnabled: boolean;
  paused: boolean;
  localOnly: boolean;
  isLocked: boolean;
  isIdle: boolean;
  captureState: ActivityCaptureState;
  workerMode: 'persistent_ps_win32' | 'custom_provider';
  workerRunning: boolean;
  sessionId: number | null;
  lastSampleAt: string | null;
  lastSuccessfulSampleAt: string | null;
  lastProbeReason: string | null;
  lastProbeElapsedMs: number | null;
  consecutiveProbeFailures: number;
  emptyAppStreak: number;
  lastError: string | null;
  bufferedCount: number;
  currentApp: string | null;
  currentSanitizedLabel: string | null;
  currentProjectId: string | null;
  currentProjectName: string | null;
  currentConfidence: ActivityConfidence;
  currentMatchReason: string | null;
  currentSessionDurationSeconds: number;
  todayActiveSeconds: number;
  todayIdleSeconds: number;
  memoryBytesEstimate: number;
  storeSizeBytes: number;
  idleThresholdSeconds: number;
  pollIntervalSeconds: number;
  retentionDays: number;
  excludedApps: string[];
  allowedProjectDirs: string[];
  categoryPermissions: Partial<Record<string, boolean>>;
  projectRuleCount: number;
}

export interface LocalProjectMatchResult {
  projectId: string | null;
  projectName: string | null;
  confidence: ActivityConfidence;
  matchReason: string;
  category?: string;
}

const DEFAULT_EXCLUDED = [
  '1password',
  'bitwarden',
  'keepass',
  'keychain',
  'lastpass',
  'signal',
  'telegram',
  'whatsapp',
  'banking',
];

const MAX_BUFFERED_ENTRIES = 2000;
const WRITE_BATCH_INTERVAL_MS = 30_000;
const WORKER_START_TIMEOUT_MS = 10_000;
const WORKER_SAMPLE_TIMEOUT_MS = 4_000;

export const DEFAULT_LOCAL_ACTIVITY_CONFIG: LocalActivityConfig = {
  trackingEnabled: false,
  paused: false,
  localOnly: true,
  idleThresholdSeconds: 300,
  pollIntervalSeconds: 15,
  retentionDays: 30,
  excludedApps: [...DEFAULT_EXCLUDED],
  allowedProjectDirs: [],
  projectRules: [],
  knownProjects: [],
};

/**
 * Persistent PowerShell worker loop: compiles Win32 P/Invoke ONCE per worker process
 * and responds to "SAMPLE" lines on stdin with a single compressed JSON line on stdout.
 * Collects ONLY process name, bounded window title (sanitized in Node), idle seconds,
 * lock state, hwnd, and Windows sessionId — NEVER keystrokes, clipboard, or screenshots.
 */
const PERSISTENT_WIN32_WORKER_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ArcWinProbe {
  [StructLayout(LayoutKind.Sequential)]
  public struct LASTINPUTINFO {
    public uint cbSize;
    public uint dwTime;
  }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
}
"@
$sessionId = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
$sb = New-Object System.Text.StringBuilder 512
$lii = New-Object ArcWinProbe+LASTINPUTINFO
$lii.cbSize = [uint32][System.Runtime.InteropServices.Marshal]::SizeOf($lii)
[Console]::Out.WriteLine('{"ready":true,"sessionId":' + $sessionId + '}')
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line -or $line -eq 'EXIT') { break }
  if ($line -ne 'SAMPLE') { continue }
  $locked = $null -ne (Get-Process -Name LogonUI -ErrorAction SilentlyContinue)
  $idleSec = 0
  if ([ArcWinProbe]::GetLastInputInfo([ref]$lii)) {
    $ticks = [uint32]([Environment]::TickCount)
    $diff = [uint32]($ticks - $lii.dwTime)
    $idleSec = [math]::Floor($diff / 1000)
  }
  $hwnd = [ArcWinProbe]::GetForegroundWindow()
  $app = ""
  $title = ""
  if (-not $locked -and $hwnd -ne [IntPtr]::Zero) {
    $pidOut = [uint32]0
    [void][ArcWinProbe]::GetWindowThreadProcessId($hwnd, [ref]$pidOut)
    if ($pidOut -gt 0) {
      $proc = Get-Process -Id $pidOut -ErrorAction SilentlyContinue
      if ($proc) { $app = $proc.ProcessName }
    }
    $sb.Length = 0
    [void][ArcWinProbe]::GetWindowText($hwnd, $sb, 512)
    $title = $sb.ToString()
  }
  $obj = @{
    appName = $app
    windowLabel = $title
    idleSeconds = $idleSec
    isLocked = $locked
    hwnd = $hwnd.ToInt64()
    sessionId = $sessionId
  }
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}
`;

export function classifyLocalAppCategory(appName: string, label: string): string {
  const app = normalizeApp(appName);
  const hay = `${app} ${label}`.toLowerCase();
  if (/(^|\b)(code|vscode|antigravity|cursor|windsurf|webstorm|intellij|pycharm|rider|goland|neovim|nvim|vim|zed|terminal|windowsterminal|powershell|pwsh|cmd|wt|git|postman|docker|pgadmin|dbeaver)(\b|$)/.test(app)) {
    return 'coding';
  }
  if (/(premiere|after effects|davinci|resolve|capcut|audacity|obs|photoshop|figma|blender|canva)/.test(app)) {
    return 'content';
  }
  if (/(zoom|teams|meet|webex|discord|skype)/.test(app)) return 'meeting';
  if (/(anki|obsidian|notion|pdf|acrobat|sumatra|coursera|udemy|khan|physics|chemistry|maths)/.test(hay)) {
    return 'study';
  }
  if (/(slack|whatsapp|telegram|signal|outlook|thunderbird|mail)/.test(app)) return 'communication';
  if (/(chrome|msedge|edge|firefox|brave|arc|opera|safari)/.test(app)) {
    if (/(meet\.google|zoom\.us)/.test(hay)) return 'meeting';
    if (/(youtube studio|studio\.youtube|figma|canva)/.test(hay)) return 'content';
    if (/(github|localhost|127\.0\.0\.1|vercel|supabase)/.test(hay)) return 'coding';
    return 'browsing';
  }
  return 'other';
}

function isWorkspaceEditorApp(appName: string): boolean {
  const app = normalizeApp(appName);
  return /(^|\b)(code|vscode|antigravity|cursor|windsurf|webstorm|intellij|pycharm|rider|goland|zed|premiere|adobe premiere pro|after effects|davinci|resolve)(\b|$)/.test(
    app
  );
}

function mergeMeasuredIntervals(intervals: Array<[number, number]>): number {
  if (intervals.length === 0) return 0;
  const sorted = intervals
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .sort((a, b) => a[0] - b[0]);
  if (sorted.length === 0) return 0;
  let totalMs = 0;
  let [curS, curE] = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    if (s <= curE) {
      if (e > curE) curE = e;
    } else {
      totalMs += curE - curS;
      curS = s;
      curE = e;
    }
  }
  totalMs += curE - curS;
  return Math.round(totalMs / 1000);
}

export function sanitizeLocalLabel(raw: string | null | undefined, maxLen = 72): string {
  if (!raw) return '';
  let s = raw.replace(/\s+/g, ' ').trim();
  s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]');
  s = s.replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, '$1');
  s = s.replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted-token]');
  if (s.length > maxLen) s = `${s.slice(0, maxLen - 1)}…`;
  return s;
}

function normalizeApp(name: string): string {
  return name.trim().toLowerCase().replace(/\.exe$/i, '');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesKeywordSafely(haystackLower: string, rawKeyword: string): boolean {
  const kw = rawKeyword.trim().toLowerCase();
  if (!kw) return false;
  // Short keywords (e.g. "ARC") MUST use word boundaries so "search" or "architecture" never match
  if (kw.replace(/[^a-z0-9]/g, '').length <= 4 && !kw.includes('/') && !kw.includes('\\')) {
    return new RegExp(`(^|[^a-z0-9])${escapeRegex(kw)}([^a-z0-9]|$)`).test(haystackLower);
  }
  return haystackLower.includes(kw);
}

/**
 * Extracts a safe workspace/project hint strictly from editor/IDE/creative apps or explicit Windows paths.
 * Never treats browser tab titles as repoPathHint.
 */
export function extractSafeRepoHint(
  appName: string,
  rawLabel: string,
  allowedDirs: string[]
): string | null {
  if (!rawLabel) return null;
  const winPath = rawLabel.match(/[a-zA-Z]:\\[^\s:*?"<>|]+/);
  const candidate = winPath?.[0] || null;
  if (candidate) {
    if (allowedDirs.length > 0) {
      const norm = candidate.replace(/\\/g, '/').toLowerCase();
      const ok = allowedDirs.some((dir) => {
        const d = dir.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
        return d && (norm === d || norm.startsWith(`${d}/`));
      });
      return ok ? candidate.slice(0, 120) : null;
    }
    return candidate.slice(0, 120);
  }

  // Only extract "file - WorkspaceName - AppName" segment for editors/IDEs/creative tools
  if (!isWorkspaceEditorApp(appName)) return null;

  const cleaned = rawLabel.replace(/^[●•*]\s+/, '').trim();
  const parts = cleaned.split(/\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 3) {
    const workspace = parts[parts.length - 2];
    if (workspace && workspace.length <= 60) {
      return workspace;
    }
  }
  // Single-folder editor window: "WorkspaceName - Visual Studio Code" / "ARC - Antigravity"
  if (parts.length === 2 && /visual studio code|cursor|windsurf|antigravity/i.test(parts[1])) {
    const workspace = parts[0];
    if (workspace && !/^(welcome|settings|extensions|getting started|visual studio code|antigravity|untitled|new tab)$/i.test(workspace)) {
      return workspace.slice(0, 60);
    }
  }
  return null;
}

/**
 * On-device conservative project matcher so aggregate-only sync preserves accurate
 * project attribution (e.g., ARC vs LeadSense in VS Code) without uploading raw titles or paths.
 */
export function matchLocalActivityToProject(params: {
  appName: string;
  repoPathHint: string | null;
  sanitizedLabel: string;
  rules: LocalProjectRule[];
  knownProjects: LocalKnownProject[];
}): LocalProjectMatchResult {
  const projectMap = new Map(params.knownProjects.map((p) => [p.id, p]));
  const app = normalizeApp(params.appName);
  const pathLower = (params.repoPathHint || '').replace(/\\/g, '/').toLowerCase();
  const labelLower = (params.sanitizedLabel || '').toLowerCase();
  const hintBaseName = pathLower ? pathLower.split('/').filter(Boolean).pop() || '' : '';

  for (const rule of params.rules) {
    if (!rule.enabled) continue;
    const projectName = projectMap.get(rule.project_id)?.name || rule.label || null;
    if (params.knownProjects.length > 0 && !projectMap.has(rule.project_id)) continue;

    const appMatch =
      rule.app_names.length === 0 ||
      rule.app_names.some((a) => {
        const clean = normalizeApp(a);
        return clean.length > 0 && (app === clean || app.includes(clean));
      });
    if (!appMatch) continue;

    const pathMatch =
      rule.path_keywords.length > 0 &&
      pathLower.length > 0 &&
      rule.path_keywords.some((kw) => {
        const normKw = kw.trim().replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
        if (!normKw) return false;
        const kwBase = normKw.split('/').filter(Boolean).pop() || normKw;
        return (
          pathLower.includes(normKw) ||
          (hintBaseName.length > 0 && !pathLower.includes('/') && hintBaseName === kwBase)
        );
      });

    if (pathMatch) {
      return {
        projectId: rule.project_id,
        projectName,
        confidence: 'high',
        matchReason: projectName
          ? `Matched configured workspace rule for ${projectName}`
          : 'Matched configured workspace path rule',
        category: rule.category,
      };
    }

    const hintKeywordMatch =
      rule.window_keywords.length > 0 &&
      hintBaseName.length > 0 &&
      rule.window_keywords.some((kw) => matchesKeywordSafely(hintBaseName, kw));

    if (hintKeywordMatch) {
      return {
        projectId: rule.project_id,
        projectName,
        confidence: 'high',
        matchReason: projectName
          ? `Matched configured workspace keyword for ${projectName}`
          : 'Matched configured workspace keyword',
        category: rule.category,
      };
    }

    const labelMatch =
      rule.window_keywords.length > 0 &&
      labelLower.length > 0 &&
      rule.window_keywords.some((kw) => matchesKeywordSafely(labelLower, kw));

    if (labelMatch) {
      return {
        projectId: rule.project_id,
        projectName,
        confidence: 'medium',
        matchReason: projectName
          ? `Matched configured window keyword for ${projectName}`
          : 'Matched configured window keyword',
        category: rule.category,
      };
    }

    if (
      rule.app_names.length > 0 &&
      rule.path_keywords.length === 0 &&
      rule.window_keywords.length === 0
    ) {
      return {
        projectId: rule.project_id,
        projectName,
        confidence: 'medium',
        matchReason: projectName
          ? `Matched configured application rule (${params.appName}) for ${projectName}`
          : `Matched configured application rule (${params.appName})`,
        category: rule.category,
      };
    }
  }

  // Conservative fallback: exact workspace folder segment match against known project names
  if (hintBaseName.length >= 3) {
    const cleanHint = hintBaseName.replace(/[^a-z0-9]+/g, '');
    for (const p of params.knownProjects) {
      const slug = p.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (slug.length >= 3 && (cleanHint === slug || matchesKeywordSafely(hintBaseName, p.name))) {
        return {
          projectId: p.id,
          projectName: p.name,
          confidence: 'high',
          matchReason: `Matched project workspace "${p.name}"`,
        };
      }
    }
  }

  return {
    projectId: null,
    projectName: null,
    confidence: 'none',
    matchReason: 'No matching project rule or workspace hint.',
  };
}

class Win32ProbeWorker {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private ready = false;
  private startPromise: Promise<void> | null = null;
  private pending: {
    resolve: (sample: LocalActivitySample | null) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  } | null = null;
  public sessionId: number | null = null;
  public lastError: string | null = null;

  public isRunning(): boolean {
    return Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null && this.ready);
  }

  private async ensureStarted(): Promise<void> {
    if (this.isRunning()) return;
    if (this.startPromise) return this.startPromise;

    this.startPromise = new Promise<void>((resolve, reject) => {
      if (process.platform !== 'win32') {
        reject(new Error('Win32 activity worker is only available on Windows.'));
        return;
      }
      this.dispose();
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
      );
      this.proc = child;
      let stderrBuf = '';
      let settled = false;

      const startTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.lastError = 'Persistent PowerShell Win32 worker timed out during startup.';
          this.dispose();
          reject(new Error(this.lastError));
        }
      }, WORKER_START_TIMEOUT_MS);

      child.stderr.on('data', (chunk) => {
        stderrBuf = (stderrBuf + String(chunk)).slice(-500);
      });

      child.on('error', (err) => {
        this.lastError = `Win32 worker spawn failed: ${err.message}`;
        if (!settled) {
          settled = true;
          clearTimeout(startTimer);
          reject(err);
        }
        if (this.pending) {
          clearTimeout(this.pending.timer);
          this.pending.reject(err);
          this.pending = null;
        }
        this.ready = false;
      });

      child.on('exit', (code) => {
        this.ready = false;
        const msg = stderrBuf.trim()
          ? `Win32 worker exited (${code}): ${stderrBuf.trim().slice(0, 180)}`
          : `Win32 worker exited unexpectedly (code ${code ?? 'unknown'}).`;
        if (!settled) {
          settled = true;
          clearTimeout(startTimer);
          this.lastError = msg;
          reject(new Error(msg));
        }
        if (this.pending) {
          clearTimeout(this.pending.timer);
          this.pending.reject(new Error(msg));
          this.pending = null;
        }
      });

      const rl = readline.createInterface({ input: child.stdout });
      this.rl = rl;
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('{')) return;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          return;
        }
        if (parsed.ready === true && !settled) {
          settled = true;
          clearTimeout(startTimer);
          this.ready = true;
          this.sessionId = typeof parsed.sessionId === 'number' ? parsed.sessionId : null;
          this.lastError = null;
          resolve();
          return;
        }
        if (this.pending) {
          const p = this.pending;
          this.pending = null;
          clearTimeout(p.timer);
          p.resolve({
            appName: String(parsed.appName || ''),
            windowLabel: String(parsed.windowLabel || ''),
            repoPathHint: null,
            idleSeconds: Math.max(0, Number(parsed.idleSeconds || 0)),
            isLocked: Boolean(parsed.isLocked),
            hwnd: typeof parsed.hwnd === 'number' ? parsed.hwnd : undefined,
            sessionId: typeof parsed.sessionId === 'number' ? parsed.sessionId : this.sessionId ?? undefined,
            timestampMs: Date.now(),
          });
        }
      });

      child.stdin.write(`${PERSISTENT_WIN32_WORKER_SCRIPT}\n`);
    }).finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  public async sample(): Promise<LocalActivitySample | null> {
    await this.ensureStarted();
    if (!this.proc || !this.ready) {
      throw new Error(this.lastError || 'Win32 worker is not ready.');
    }
    if (this.pending) {
      return null;
    }
    return new Promise<LocalActivitySample | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending) {
          this.pending = null;
          this.lastError = `Win32 sample timed out after ${WORKER_SAMPLE_TIMEOUT_MS}ms; restarting worker.`;
          this.dispose();
          reject(new Error(this.lastError));
        }
      }, WORKER_SAMPLE_TIMEOUT_MS);

      this.pending = { resolve, reject, timer };
      try {
        this.proc!.stdin.write('SAMPLE\n');
      } catch (err) {
        clearTimeout(timer);
        this.pending = null;
        this.lastError = err instanceof Error ? err.message : 'Failed writing to Win32 worker.';
        this.dispose();
        reject(new Error(this.lastError));
      }
    });
  }

  public dispose(): void {
    this.ready = false;
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending = null;
    }
    if (this.rl) {
      try {
        this.rl.close();
      } catch {
        // ignore
      }
      this.rl = null;
    }
    if (this.proc) {
      try {
        this.proc.stdin.write('EXIT\n');
      } catch {
        // ignore
      }
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
      this.proc = null;
    }
  }
}

export type SampleProvider = () => Promise<LocalActivitySample | null>;

export class LocalActivityTracker {
  private config: LocalActivityConfig;
  private entries: LocalActivityEntry[] = [];
  private activeEntry: LocalActivityEntry | null = null;
  private isLocked = false;
  private isIdle = false;
  private lastSampleAt: string | null = null;
  private lastSuccessfulSampleAt: string | null = null;
  private lastProbeReason: string | null = null;
  private lastProbeElapsedMs: number | null = null;
  private consecutiveProbeFailures = 0;
  private emptyAppStreak = 0;
  private lastError: string | null = null;
  private lastSessionId: number | null = null;
  private pollInFlight = false;
  private timer: NodeJS.Timeout | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  private readonly storePath: string | null;
  private readonly sampleProvider: SampleProvider;
  private readonly usesCustomProvider: boolean;
  private readonly winWorker: Win32ProbeWorker | null;
  private readonly isEmergencyStopped: () => boolean;

  constructor(options?: {
    storePath?: string | null;
    initialConfig?: Partial<LocalActivityConfig>;
    sampleProvider?: SampleProvider;
    isEmergencyStopped?: () => boolean;
  }) {
    this.storePath = options?.storePath ?? null;
    this.config = {
      ...DEFAULT_LOCAL_ACTIVITY_CONFIG,
      ...(options?.initialConfig || {}),
      excludedApps: options?.initialConfig?.excludedApps
        ? [...options.initialConfig.excludedApps]
        : [...DEFAULT_EXCLUDED],
      allowedProjectDirs: options?.initialConfig?.allowedProjectDirs
        ? [...options.initialConfig.allowedProjectDirs]
        : [],
      projectRules: options?.initialConfig?.projectRules
        ? [...options.initialConfig.projectRules]
        : [],
      knownProjects: options?.initialConfig?.knownProjects
        ? [...options.initialConfig.knownProjects]
        : [],
    };
    this.usesCustomProvider = Boolean(options?.sampleProvider);
    this.winWorker = this.usesCustomProvider ? null : new Win32ProbeWorker();
    this.sampleProvider =
      options?.sampleProvider ??
      (async () => {
        if (process.platform !== 'win32' || !this.winWorker) return null;
        return this.winWorker.sample();
      });
    this.isEmergencyStopped = options?.isEmergencyStopped ?? (() => false);

    if (this.storePath) {
      this.loadFromDisk();
    }
  }

  private isExcluded(appName: string): boolean {
    const norm = normalizeApp(appName);
    if (!norm) return false;
    return this.config.excludedApps.some((ex) => {
      const clean = normalizeApp(ex);
      return clean.length > 0 && (norm === clean || norm.includes(clean));
    });
  }

  private isCategoryDisallowed(appName: string, label: string): boolean {
    const perms = this.config.categoryPermissions;
    if (!perms || typeof perms !== 'object') return false;
    const cat = classifyLocalAppCategory(appName, label);
    return perms[cat] === false;
  }

  private loadFromDisk(): void {
    if (!this.storePath) return;
    const candidates = [this.storePath, `${this.storePath}.bak`];
    for (const file of candidates) {
      if (!fs.existsSync(file)) continue;
      try {
        const raw = fs.readFileSync(file, 'utf8');
        const parsed = JSON.parse(raw) as {
          config?: Partial<LocalActivityConfig>;
          entries?: LocalActivityEntry[];
        };
        if (parsed.config) {
          this.config = {
            ...this.config,
            ...parsed.config,
            // Never auto-enable tracking unexpectedly if missing; default localOnly to true if missing
            trackingEnabled: Boolean(parsed.config.trackingEnabled),
            paused: Boolean(parsed.config.paused),
            localOnly:
              typeof parsed.config.localOnly === 'boolean'
                ? parsed.config.localOnly
                : this.config.localOnly,
            excludedApps: Array.isArray(parsed.config.excludedApps)
              ? parsed.config.excludedApps.map(String)
              : this.config.excludedApps,
            allowedProjectDirs: Array.isArray(parsed.config.allowedProjectDirs)
              ? parsed.config.allowedProjectDirs.map(String)
              : this.config.allowedProjectDirs,
            projectRules: Array.isArray(parsed.config.projectRules)
              ? parsed.config.projectRules
              : this.config.projectRules,
            knownProjects: Array.isArray(parsed.config.knownProjects)
              ? parsed.config.knownProjects
              : this.config.knownProjects,
          };
        }
        if (Array.isArray(parsed.entries)) {
          this.entries = parsed.entries.slice(-MAX_BUFFERED_ENTRIES);
        }
        this.pruneRetention();
        return;
      } catch {
        // Fall through to .bak recovery
      }
    }
  }

  public flushToDisk(): void {
    if (!this.storePath) return;
    this.pruneRetention();
    const dir = path.dirname(this.storePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.storePath}.tmp-${process.pid}-${Date.now()}`;
    const payload = JSON.stringify({
      version: 2,
      updatedAt: new Date().toISOString(),
      config: this.config,
      entries: this.entries.slice(-MAX_BUFFERED_ENTRIES),
    });
    fs.writeFileSync(tmpPath, payload, 'utf8');
    if (fs.existsSync(this.storePath)) {
      try {
        fs.renameSync(this.storePath, `${this.storePath}.bak`);
      } catch {
        // Non-fatal backup rotation
      }
    }
    fs.renameSync(tmpPath, this.storePath);
    this.dirty = false;
  }

  private pruneRetention(nowMs = Date.now()): void {
    const cutoffMs = nowMs - Math.max(1, this.config.retentionDays) * 86_400_000;
    this.entries = this.entries.filter((e) => Date.parse(e.endedAt) >= cutoffMs);
    if (this.entries.length > MAX_BUFFERED_ENTRIES) {
      this.entries = this.entries.slice(-MAX_BUFFERED_ENTRIES);
    }
  }

  private closeActiveEntry(
    endedAtMs: number,
    boundary: LocalActivityEntry['sessionBoundary']
  ): void {
    if (!this.activeEntry) return;
    const startMs = Date.parse(this.activeEntry.startedAt);
    const durSec = Math.max(0, Math.round((endedAtMs - startMs) / 1000));
    this.activeEntry.endedAt = new Date(Math.max(startMs, endedAtMs)).toISOString();
    this.activeEntry.durationSeconds = durSec;
    this.activeEntry.sessionBoundary = boundary;
    if (durSec > 0) {
      this.entries.push({ ...this.activeEntry });
      if (this.entries.length > MAX_BUFFERED_ENTRIES) {
        this.entries = this.entries.slice(-MAX_BUFFERED_ENTRIES);
      }
      this.dirty = true;
    }
    this.activeEntry = null;
  }

  /**
   * Processes one activity sample deterministically (callable directly by unit tests).
   */
  public ingestSample(sample: LocalActivitySample): { recorded: boolean; reason: string } {
    this.lastSampleAt = new Date(sample.timestampMs).toISOString();
    if (typeof sample.sessionId === 'number') {
      this.lastSessionId = sample.sessionId;
    }

    if (this.isEmergencyStopped()) {
      this.closeActiveEntry(sample.timestampMs, 'pause');
      this.lastProbeReason = 'emergency_stop';
      return { recorded: false, reason: 'emergency_stop' };
    }
    if (!this.config.trackingEnabled) {
      this.closeActiveEntry(sample.timestampMs, 'pause');
      this.lastProbeReason = 'disabled';
      return { recorded: false, reason: 'disabled' };
    }
    if (this.config.paused) {
      this.closeActiveEntry(sample.timestampMs, 'pause');
      this.lastProbeReason = 'paused';
      return { recorded: false, reason: 'paused' };
    }

    // Auto-pause on Windows session lock
    if (sample.isLocked) {
      const wasLocked = this.isLocked;
      this.isLocked = true;
      this.emptyAppStreak = 0;
      this.lastSuccessfulSampleAt = this.lastSampleAt;
      this.lastProbeReason = 'locked';
      this.lastError = null;
      this.closeActiveEntry(sample.timestampMs, 'lock');
      if (!wasLocked) {
        this.entries.push({
          id: crypto.randomUUID(),
          appName: 'Windows Lock Screen',
          sanitizedLabel: 'Session locked (tracking auto-paused)',
          repoPathHint: null,
          projectId: null,
          projectName: null,
          category: 'idle',
          confidence: 'none',
          matchReason: 'Windows session locked',
          startedAt: new Date(sample.timestampMs).toISOString(),
          endedAt: new Date(sample.timestampMs).toISOString(),
          durationSeconds: 0,
          isIdle: true,
          isLocked: true,
          sessionBoundary: 'lock',
        });
        this.dirty = true;
      }
      return { recorded: false, reason: 'locked' };
    }
    this.isLocked = false;

    // Auto-pause on idle threshold
    if (sample.idleSeconds >= this.config.idleThresholdSeconds) {
      const wasIdle = this.isIdle;
      this.isIdle = true;
      this.emptyAppStreak = 0;
      this.lastSuccessfulSampleAt = this.lastSampleAt;
      this.lastProbeReason = 'idle';
      this.lastError = null;
      if (this.activeEntry && !this.activeEntry.isIdle) {
        const idleStartMs = Math.max(
          Date.parse(this.activeEntry.startedAt),
          sample.timestampMs - sample.idleSeconds * 1000
        );
        this.closeActiveEntry(idleStartMs, 'idle');
      }
      if (!wasIdle) {
        const startIso = new Date(sample.timestampMs - sample.idleSeconds * 1000).toISOString();
        this.activeEntry = {
          id: crypto.randomUUID(),
          appName: 'Idle',
          sanitizedLabel: `Idle (${sample.idleSeconds}s)`,
          repoPathHint: null,
          projectId: null,
          projectName: null,
          category: 'idle',
          confidence: 'none',
          matchReason: 'User idle past threshold',
          startedAt: startIso,
          endedAt: new Date(sample.timestampMs).toISOString(),
          durationSeconds: sample.idleSeconds,
          isIdle: true,
          isLocked: false,
          sessionBoundary: 'open',
        };
        this.dirty = true;
      } else if (this.activeEntry?.isIdle) {
        this.activeEntry.endedAt = new Date(sample.timestampMs).toISOString();
        this.activeEntry.durationSeconds = Math.max(
          0,
          Math.round((sample.timestampMs - Date.parse(this.activeEntry.startedAt)) / 1000)
        );
        this.activeEntry.sanitizedLabel = `Idle (${this.activeEntry.durationSeconds}s)`;
        this.dirty = true;
      }
      return { recorded: true, reason: 'idle' };
    }

    // Returning from idle closes the idle block
    if (this.isIdle) {
      this.isIdle = false;
      this.closeActiveEntry(sample.timestampMs, 'idle');
    }

    const appName = sample.appName.trim();
    if (!appName) {
      this.emptyAppStreak += 1;
      this.lastProbeReason = 'empty_app';
      if (this.emptyAppStreak >= 3) {
        this.lastError =
          'Foreground window returned empty (hwnd=0). Restart the Local Agent from your interactive Windows desktop (not a background service or detached shell).';
      }
      return { recorded: false, reason: 'empty_app' };
    }

    this.emptyAppStreak = 0;
    this.consecutiveProbeFailures = 0;
    this.lastError = null;
    this.lastSuccessfulSampleAt = this.lastSampleAt;

    // Privacy exclusion check (before any label/hint is retained)
    if (this.isExcluded(appName)) {
      this.closeActiveEntry(sample.timestampMs, 'app_switch');
      this.lastProbeReason = 'excluded_app';
      return { recorded: false, reason: 'excluded_app' };
    }

    const rawLabel = sample.windowLabel || '';
    const sanitizedLabel = sanitizeLocalLabel(rawLabel);
    if (this.isCategoryDisallowed(appName, sanitizedLabel)) {
      this.closeActiveEntry(sample.timestampMs, 'app_switch');
      this.lastProbeReason = 'excluded_category';
      return { recorded: false, reason: 'excluded_category' };
    }

    const repoPathHint =
      sample.repoPathHint !== null && sample.repoPathHint !== undefined
        ? sample.repoPathHint
        : extractSafeRepoHint(appName, rawLabel, this.config.allowedProjectDirs);

    const match = matchLocalActivityToProject({
      appName,
      repoPathHint,
      sanitizedLabel,
      rules: this.config.projectRules || [],
      knownProjects: this.config.knownProjects || [],
    });
    const category = match.category || classifyLocalAppCategory(appName, sanitizedLabel);

    const sameSession =
      this.activeEntry &&
      !this.activeEntry.isIdle &&
      normalizeApp(this.activeEntry.appName) === normalizeApp(appName) &&
      (this.activeEntry.repoPathHint || '') === (repoPathHint || '') &&
      (this.activeEntry.projectId || '') === (match.projectId || '');

    if (sameSession && this.activeEntry) {
      this.activeEntry.endedAt = new Date(sample.timestampMs).toISOString();
      this.activeEntry.durationSeconds = Math.max(
        0,
        Math.round((sample.timestampMs - Date.parse(this.activeEntry.startedAt)) / 1000)
      );
      this.activeEntry.sanitizedLabel = sanitizedLabel || this.activeEntry.sanitizedLabel;
      this.activeEntry.projectId = match.projectId;
      this.activeEntry.projectName = match.projectName;
      this.activeEntry.category = category;
      this.activeEntry.confidence = match.confidence;
      this.activeEntry.matchReason = match.matchReason;
      this.dirty = true;
      this.lastProbeReason = 'extended';
      return { recorded: true, reason: 'extended' };
    }

    // App or workspace/project context switched: close previous session cleanly
    this.closeActiveEntry(sample.timestampMs, 'app_switch');
    this.activeEntry = {
      id: crypto.randomUUID(),
      appName,
      sanitizedLabel,
      repoPathHint,
      projectId: match.projectId,
      projectName: match.projectName,
      category,
      confidence: match.confidence,
      matchReason: match.matchReason,
      startedAt: new Date(sample.timestampMs).toISOString(),
      endedAt: new Date(sample.timestampMs).toISOString(),
      durationSeconds: this.config.pollIntervalSeconds,
      isIdle: false,
      isLocked: false,
      sessionBoundary: 'open',
    };
    this.dirty = true;
    this.lastProbeReason = 'started';
    return { recorded: true, reason: 'started' };
  }

  public async pollOnce(): Promise<{ recorded: boolean; reason: string }> {
    if (this.isEmergencyStopped()) {
      this.lastProbeReason = 'emergency_stop';
      return { recorded: false, reason: 'emergency_stop' };
    }
    if (!this.config.trackingEnabled || this.config.paused) {
      this.lastProbeReason = this.config.paused ? 'paused' : 'disabled';
      return { recorded: false, reason: 'inactive' };
    }
    if (this.pollInFlight) {
      return { recorded: false, reason: 'poll_in_flight' };
    }
    this.pollInFlight = true;
    const t0 = Date.now();
    try {
      const sample = await this.sampleProvider();
      this.lastProbeElapsedMs = Date.now() - t0;
      if (!sample) {
        this.consecutiveProbeFailures += 1;
        this.lastProbeReason = 'probe_unavailable';
        this.lastError =
          this.winWorker?.lastError ||
          'Foreground window probe returned no sample.';
        return { recorded: false, reason: 'probe_unavailable' };
      }
      return this.ingestSample(sample);
    } catch (err) {
      this.lastProbeElapsedMs = Date.now() - t0;
      this.consecutiveProbeFailures += 1;
      this.lastProbeReason = 'probe_error';
      this.lastError = err instanceof Error ? err.message : 'Foreground window probe failed.';
      return { recorded: false, reason: 'probe_error' };
    } finally {
      this.pollInFlight = false;
    }
  }

  public start(): void {
    this.stopTimers();
    if (!this.config.trackingEnabled || this.config.paused || this.isEmergencyStopped()) return;
    // Run an immediate sample so diagnostics populate right away instead of waiting a full interval
    void this.pollOnce();
    const intervalMs = Math.max(5, this.config.pollIntervalSeconds) * 1000;
    this.timer = setInterval(() => {
      void this.pollOnce();
    }, intervalMs);
    this.timer.unref();
    this.flushTimer = setInterval(() => {
      if (this.dirty) this.flushToDisk();
    }, WRITE_BATCH_INTERVAL_MS);
    this.flushTimer.unref();
  }

  private stopTimers(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  public stop(): void {
    this.stopTimers();
    this.closeActiveEntry(Date.now(), 'shutdown');
    if (this.dirty) this.flushToDisk();
    this.winWorker?.dispose();
  }

  public configure(patch: Partial<LocalActivityConfig>): LocalActivityStats {
    if (patch.trackingEnabled === true && this.isEmergencyStopped()) {
      throw new Error('Cannot enable activity tracking while Emergency Stop is active.');
    }
    this.config = {
      ...this.config,
      trackingEnabled:
        typeof patch.trackingEnabled === 'boolean'
          ? patch.trackingEnabled
          : this.config.trackingEnabled,
      paused: typeof patch.paused === 'boolean' ? patch.paused : this.config.paused,
      localOnly:
        typeof patch.localOnly === 'boolean' ? patch.localOnly : this.config.localOnly,
      idleThresholdSeconds: Math.min(
        3600,
        Math.max(60, Number(patch.idleThresholdSeconds ?? this.config.idleThresholdSeconds))
      ),
      pollIntervalSeconds: Math.min(
        300,
        Math.max(5, Number(patch.pollIntervalSeconds ?? this.config.pollIntervalSeconds))
      ),
      retentionDays: Math.min(
        365,
        Math.max(1, Number(patch.retentionDays ?? this.config.retentionDays))
      ),
      excludedApps: Array.isArray(patch.excludedApps)
        ? patch.excludedApps.map((s) => String(s).trim()).filter(Boolean)
        : this.config.excludedApps,
      allowedProjectDirs: Array.isArray(patch.allowedProjectDirs)
        ? patch.allowedProjectDirs.map((s) => String(s).trim()).filter(Boolean)
        : this.config.allowedProjectDirs,
      categoryPermissions:
        patch.categoryPermissions && typeof patch.categoryPermissions === 'object'
          ? { ...(this.config.categoryPermissions || {}), ...patch.categoryPermissions }
          : this.config.categoryPermissions,
      projectRules: Array.isArray(patch.projectRules)
        ? patch.projectRules
        : this.config.projectRules,
      knownProjects: Array.isArray(patch.knownProjects)
        ? patch.knownProjects
        : this.config.knownProjects,
    };

    if (!this.config.trackingEnabled || this.config.paused) {
      this.closeActiveEntry(Date.now(), 'pause');
      this.stopTimers();
      this.winWorker?.dispose();
    } else {
      this.start();
    }
    this.flushToDisk();
    return this.getStatus();
  }

  private computeCaptureState(): ActivityCaptureState {
    if (this.isEmergencyStopped()) return 'emergency_stop';
    if (!this.config.trackingEnabled) return 'disabled';
    if (this.config.paused) return 'paused';
    if (this.isLocked) return 'locked';
    if (this.isIdle) return 'idle';
    if (this.consecutiveProbeFailures >= 2) return 'probe_error';
    if (this.emptyAppStreak >= 3) return 'no_window';
    if (this.activeEntry && !this.activeEntry.isIdle) return 'capturing';
    if (this.lastSuccessfulSampleAt) return 'capturing';
    return 'waiting';
  }

  private resolveEntryProject(e: LocalActivityEntry): LocalProjectMatchResult {
    // Re-evaluate against current rules when entry has no saved projectId or rules exist
    if (e.projectId && e.projectName) {
      return {
        projectId: e.projectId,
        projectName: e.projectName,
        confidence: e.confidence || 'medium',
        matchReason: e.matchReason || 'Matched local project rule',
        category: e.category,
      };
    }
    return matchLocalActivityToProject({
      appName: e.appName,
      repoPathHint: e.repoPathHint,
      sanitizedLabel: e.sanitizedLabel,
      rules: this.config.projectRules || [],
      knownProjects: this.config.knownProjects || [],
    });
  }

  public getStatus(): LocalActivityStats {
    let storeSizeBytes = 0;
    if (this.storePath && fs.existsSync(this.storePath)) {
      try {
        storeSizeBytes = fs.statSync(this.storePath).size;
      } catch {
        storeSizeBytes = 0;
      }
    }
    const approxBytes = Buffer.byteLength(JSON.stringify(this.entries), 'utf8');
    const now = new Date();
    const todayStartMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const all = [...this.entries, ...(this.activeEntry ? [this.activeEntry] : [])];
    const activeIntervals: Array<[number, number]> = [];
    const idleIntervals: Array<[number, number]> = [];
    for (const e of all) {
      const sMs = Date.parse(e.startedAt);
      const rawEnd = Date.parse(e.endedAt);
      const eMs = Math.max(rawEnd, sMs + Math.max(0, e.durationSeconds) * 1000);
      if (!Number.isFinite(sMs) || !Number.isFinite(eMs) || eMs <= todayStartMs) continue;
      const clippedS = Math.max(sMs, todayStartMs);
      if (eMs <= clippedS) continue;
      if (e.isIdle || e.isLocked) idleIntervals.push([clippedS, eMs]);
      else activeIntervals.push([clippedS, eMs]);
    }

    const active = this.activeEntry && !this.activeEntry.isIdle ? this.activeEntry : null;
    const activeProject = active ? this.resolveEntryProject(active) : null;

    return {
      trackingEnabled: this.config.trackingEnabled,
      paused: this.config.paused,
      localOnly: this.config.localOnly,
      isLocked: this.isLocked,
      isIdle: this.isIdle,
      captureState: this.computeCaptureState(),
      workerMode: this.usesCustomProvider ? 'custom_provider' : 'persistent_ps_win32',
      workerRunning: this.usesCustomProvider ? true : Boolean(this.winWorker?.isRunning()),
      sessionId: this.lastSessionId ?? this.winWorker?.sessionId ?? null,
      lastSampleAt: this.lastSampleAt,
      lastSuccessfulSampleAt: this.lastSuccessfulSampleAt,
      lastProbeReason: this.lastProbeReason,
      lastProbeElapsedMs: this.lastProbeElapsedMs,
      consecutiveProbeFailures: this.consecutiveProbeFailures,
      emptyAppStreak: this.emptyAppStreak,
      lastError: this.lastError,
      bufferedCount: all.length,
      currentApp: active ? active.appName : null,
      currentSanitizedLabel: active ? active.sanitizedLabel : null,
      currentProjectId: activeProject?.projectId || null,
      currentProjectName: activeProject?.projectName || null,
      currentConfidence: activeProject?.confidence || 'none',
      currentMatchReason: activeProject?.matchReason || null,
      currentSessionDurationSeconds: active ? active.durationSeconds : 0,
      todayActiveSeconds: mergeMeasuredIntervals(activeIntervals),
      todayIdleSeconds: mergeMeasuredIntervals(idleIntervals),
      memoryBytesEstimate: approxBytes,
      storeSizeBytes,
      idleThresholdSeconds: this.config.idleThresholdSeconds,
      pollIntervalSeconds: this.config.pollIntervalSeconds,
      retentionDays: this.config.retentionDays,
      excludedApps: [...this.config.excludedApps],
      allowedProjectDirs: [...this.config.allowedProjectDirs],
      categoryPermissions: { ...(this.config.categoryPermissions || {}) },
      projectRuleCount: (this.config.projectRules || []).length,
    };
  }

  public getEntries(options?: {
    sinceIso?: string;
    aggregatesOnly?: boolean;
    limit?: number;
  }): {
    entries: LocalActivityEntry[];
    aggregates: LocalActivityAggregate[];
    localOnly: boolean;
  } {
    const sinceMs = options?.sinceIso ? Date.parse(options.sinceIso) : 0;
    const all = [
      ...this.entries,
      ...(this.activeEntry ? [{ ...this.activeEntry }] : []),
    ]
      .filter((e) => !sinceMs || Date.parse(e.endedAt) > sinceMs)
      .map((e) => {
        if (e.isIdle || e.isLocked) return e;
        const match = this.resolveEntryProject(e);
        const computedCategory = classifyLocalAppCategory(e.appName, e.sanitizedLabel);
        const category =
          match.category ||
          (e.category && e.category !== 'other' ? e.category : computedCategory);
        return {
          ...e,
          projectId: match.projectId,
          projectName: match.projectName,
          confidence: match.confidence,
          matchReason: match.matchReason,
          category,
        };
      });

    const aggMap = new Map<
      string,
      {
        appName: string;
        isIdle: boolean;
        projectId: string | null;
        projectName: string | null;
        category: string;
        confidence: ActivityConfidence;
        matchReason: string;
        minStartMs: number;
        maxEndMs: number;
        entryCount: number;
        intervals: Array<[number, number]>;
      }
    >();
    for (const e of all) {
      const sMs = Date.parse(e.startedAt);
      const rawEndMs = Date.parse(e.endedAt);
      const durMs = Math.max(0, e.durationSeconds) * 1000;
      const eMs = Number.isFinite(rawEndMs) ? Math.max(rawEndMs, sMs + durMs) : sMs + durMs;
      if (!Number.isFinite(sMs) || !Number.isFinite(eMs) || eMs <= sMs) continue;

      const projectId = e.projectId || null;
      const category = e.isIdle ? 'idle' : e.category || classifyLocalAppCategory(e.appName, '');
      // Group by app + idle + projectId + category so ARC and LeadSense stay separated in aggregate-only sync
      const key = `${normalizeApp(e.appName)}|${e.isIdle}|${projectId || ''}|${category}`;
      const existing = aggMap.get(key) || {
        appName: e.appName,
        isIdle: e.isIdle,
        projectId,
        projectName: e.projectName || null,
        category,
        confidence: e.confidence || 'none',
        matchReason: e.matchReason || 'Aggregate measured block',
        minStartMs: sMs,
        maxEndMs: eMs,
        entryCount: 0,
        intervals: [],
      };
      if (sMs < existing.minStartMs) existing.minStartMs = sMs;
      if (eMs > existing.maxEndMs) existing.maxEndMs = eMs;
      existing.entryCount += 1;
      existing.intervals.push([sMs, eMs]);
      aggMap.set(key, existing);
    }

    const aggregates: LocalActivityAggregate[] = Array.from(aggMap.values())
      .map((bucket) => ({
        appName: bucket.appName,
        isIdle: bucket.isIdle,
        totalSeconds: mergeMeasuredIntervals(bucket.intervals),
        startedAt: new Date(bucket.minStartMs).toISOString(),
        endedAt: new Date(bucket.maxEndMs).toISOString(),
        entryCount: bucket.entryCount,
        projectId: bucket.projectId,
        projectName: bucket.projectName,
        category: bucket.category,
        confidence: bucket.confidence,
        matchReason: bucket.matchReason,
      }))
      .filter((a) => a.totalSeconds > 0)
      .sort((a, b) => b.totalSeconds - a.totalSeconds);

    const limit = Math.min(500, Math.max(1, options?.limit ?? 200));
    return {
      entries: options?.aggregatesOnly ? [] : all.slice(-limit),
      aggregates,
      localOnly: this.config.localOnly,
    };
  }

  /**
   * Safe on-device summary for local-only inspection (no raw window titles or private file paths).
   */
  public getLocalSummary(limit = 20): {
    aggregates: LocalActivityAggregate[];
    recentBlocks: Array<{
      id: string;
      appName: string;
      category: string;
      projectId: string | null;
      projectName: string | null;
      confidence: ActivityConfidence;
      matchReason: string;
      startedAt: string;
      endedAt: string;
      durationSeconds: number;
      isIdle: boolean;
      isLocked: boolean;
      sessionBoundary: LocalActivityEntry['sessionBoundary'];
    }>;
  } {
    const out = this.getEntries({ limit });
    return {
      aggregates: out.aggregates,
      recentBlocks: out.entries
        .slice()
        .reverse()
        .map((e) => ({
          id: e.id,
          appName: e.appName,
          category: e.category || classifyLocalAppCategory(e.appName, ''),
          projectId: e.projectId || null,
          projectName: e.projectName || null,
          confidence: e.confidence || 'none',
          matchReason: e.matchReason || 'Recorded locally',
          startedAt: e.startedAt,
          endedAt: e.endedAt,
          durationSeconds: e.durationSeconds,
          isIdle: e.isIdle,
          isLocked: e.isLocked,
          sessionBoundary: e.sessionBoundary,
        })),
    };
  }

  public clearHistory(): void {
    this.activeEntry = null;
    this.entries = [];
    this.dirty = true;
    this.flushToDisk();
  }
}
