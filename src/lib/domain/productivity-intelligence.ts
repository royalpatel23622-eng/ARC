import {
  addDaysToDateOnly,
  formatLocalDate,
} from '@/lib/domain/calculations';
import type {
  ActivityCategory,
  ActivityCategoryPermissions,
  ActivityConfidence,
  ActivityEventRecord,
  ActivitySource,
  ActivityTrackingSettingsRecord,
  Goal,
  GoogleCalendarEvent,
  Milestone,
  Project,
  ProjectMatchRule,
  StudySession,
  Task,
} from '@/lib/types';

export const DEFAULT_EXCLUDED_APPS = [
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

export const DEFAULT_CATEGORY_PERMISSIONS: ActivityCategoryPermissions = {
  coding: true,
  study: true,
  meeting: true,
  content: true,
  browsing: false,
  communication: false,
  other: false,
};

export const DEFAULT_FOCUS_MODE_SHORTCUT = 'Ctrl+Alt+F';

const FORBIDDEN_METADATA_KEYS = new Set([
  'keystroke',
  'keystrokes',
  'keys',
  'clipboard',
  'password',
  'passwd',
  'secret',
  'token',
  'cookie',
  'cookies',
  'screenshot',
  'image',
  'frame',
  'bitmap',
  'body',
  'message',
  'private_message',
  'privateMessage',
  'window_content',
  'windowContent',
  'content_text',
]);

export function createDefaultTrackingSettings(
  userId: string
): Omit<ActivityTrackingSettingsRecord, 'id' | 'created_at' | 'updated_at'> {
  return {
    user_id: userId,
    tracking_enabled: false, // STRICTLY disabled by default until user opts in
    paused: false,
    local_only: true, // Raw desktop activity stays local by default
    sync_aggregates_only: true,
    idle_threshold_seconds: 300,
    poll_interval_seconds: 15,
    retention_days: 30,
    excluded_apps: [...DEFAULT_EXCLUDED_APPS],
    allowed_project_dirs: [],
    category_permissions: { ...DEFAULT_CATEGORY_PERMISSIONS },
    project_rules: [],
    focus_mode_shortcut: DEFAULT_FOCUS_MODE_SHORTCUT,
    last_synced_at: null,
  };
}

/**
 * Strips any forbidden sensitive fields (keystrokes, clipboard, passwords, screenshots, etc.)
 * before activity data can be stored or returned.
 */
export function stripForbiddenActivityFields(
  input: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  if (!input || typeof input !== 'object') return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    const lower = k.toLowerCase();
    if (FORBIDDEN_METADATA_KEYS.has(k) || FORBIDDEN_METADATA_KEYS.has(lower)) {
      continue;
    }
    if (
      lower.includes('password') ||
      lower.includes('keystroke') ||
      lower.includes('clipboard') ||
      lower.includes('screenshot') ||
      lower.includes('cookie') ||
      lower.includes('token')
    ) {
      continue;
    }
    clean[k] = v;
  }
  return clean;
}

/**
 * Sanitizes a window label or repo hint to prevent leaking URLs with tokens, emails, or long private text.
 */
export function sanitizeActivityLabel(raw: string | null | undefined, maxLen = 80): string {
  if (!raw) return '';
  let s = raw.replace(/\s+/g, ' ').trim();
  // Redact email addresses
  s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]');
  // Redact query strings / URL tokens
  s = s.replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, '$1');
  // Redact long hex/base64-like tokens
  s = s.replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted-token]');
  if (s.length > maxLen) {
    s = `${s.slice(0, maxLen - 1)}…`;
  }
  return s;
}

export function normalizeAppName(appName: string): string {
  return appName
    .trim()
    .toLowerCase()
    .replace(/\.exe$/i, '');
}

export function classifyAppCategory(
  appName: string,
  hint?: string | null
): ActivityCategory {
  const app = normalizeAppName(appName);
  const ctx = `${app} ${(hint || '').toLowerCase()}`;

  if (
    /\b(code|vscode|antigravity|cursor|windsurf|webstorm|intellij|pycharm|goland|rider|neovim|nvim|vim|zed|git|github desktop|terminal|windowsterminal|powershell|pwsh|cmd|wt|iterm|warp|postman|docker|pgadmin|dbeaver)\b/.test(
      app
    )
  ) {
    return 'coding';
  }
  if (
    /\b(premiere|after effects|davinci|resolve|capcut|obs|audacity|lightroom|photoshop|illustrator|figma|blender|canva|descript)\b/.test(
      app
    )
  ) {
    return 'content';
  }
  if (
    /\b(zoom|teams|microsoft teams|google meet|meet|webex|facetime|huddle)\b/.test(app)
  ) {
    return 'meeting';
  }
  if (
    /\b(anki|obsidian|notion|acrobat|sumatrapdf|pdf|kindle|onenote|goodnotes)\b/.test(app) ||
    /\b(study|lecture|notes|ncert|jee|syllabus|physics|chemistry|math)\b/.test(ctx)
  ) {
    return 'study';
  }
  if (
    /\b(slack|discord|whatsapp|telegram|signal|outlook|thunderbird|mail|messages)\b/.test(app)
  ) {
    return 'communication';
  }
  if (/\b(chrome|msedge|edge|firefox|brave|arc|safari|opera)\b/.test(app)) {
    if (/\b(meet\.google|zoom\.us)\b/.test(ctx)) return 'meeting';
    if (/\b(github|localhost|127\.0\.0\.1|vercel|supabase|docs)\b/.test(ctx)) return 'coding';
    if (/\b(youtube studio|studio\.youtube|figma|canva)\b/.test(ctx)) return 'content';
    return 'browsing';
  }
  return 'other';
}

export function isCategoryAllowed(
  category: ActivityCategory,
  perms: ActivityCategoryPermissions
): boolean {
  if (category === 'idle' || category === 'break' || category === 'focus') return true;
  return perms[category] ?? false;
}

export function isAppExcluded(appName: string, excludedApps: string[]): boolean {
  const norm = normalizeAppName(appName);
  if (!norm) return false;
  return excludedApps.some((ex) => {
    const clean = normalizeAppName(ex);
    return clean.length > 0 && (norm === clean || norm.includes(clean));
  });
}

export function isPathInAllowedDirs(
  candidatePath: string | null | undefined,
  allowedDirs: string[]
): boolean {
  if (allowedDirs.length === 0) return true; // If user hasn't restricted dirs, allow matching without storing full raw path
  if (!candidatePath) return false;
  const normCandidate = candidatePath.replace(/\\/g, '/').toLowerCase().trim();
  return allowedDirs.some((dir) => {
    const normDir = dir.replace(/\\/g, '/').toLowerCase().trim().replace(/\/+$/, '');
    if (!normDir) return false;
    return normCandidate === normDir || normCandidate.startsWith(`${normDir}/`);
  });
}

export function shouldCaptureActivity(params: {
  appName: string;
  category: ActivityCategory;
  repoPathHint?: string | null;
  settings: Pick<
    ActivityTrackingSettingsRecord,
    'tracking_enabled' | 'paused' | 'excluded_apps' | 'category_permissions' | 'allowed_project_dirs'
  >;
}): { allow: boolean; reason: string } {
  if (!params.settings.tracking_enabled) {
    return { allow: false, reason: 'Activity tracking is disabled.' };
  }
  if (params.settings.paused) {
    return { allow: false, reason: 'Activity tracking is paused.' };
  }
  if (isAppExcluded(params.appName, params.settings.excluded_apps)) {
    return { allow: false, reason: `Application "${params.appName}" is excluded by privacy settings.` };
  }
  if (!isCategoryAllowed(params.category, params.settings.category_permissions)) {
    return { allow: false, reason: `Category "${params.category}" tracking permission is off.` };
  }
  if (
    params.repoPathHint &&
    /[a-zA-Z]:[\\/]|[/\\]/.test(params.repoPathHint) &&
    params.settings.allowed_project_dirs.length > 0 &&
    !isPathInAllowedDirs(params.repoPathHint, params.settings.allowed_project_dirs)
  ) {
    return { allow: false, reason: 'Directory is outside allowed project directories.' };
  }
  return { allow: true, reason: 'ok' };
}

function escapeKeywordRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesRuleKeyword(haystackLower: string, rawKeyword: string): boolean {
  const kw = rawKeyword.trim().toLowerCase();
  if (!kw) return false;
  if (kw.replace(/[^a-z0-9]/g, '').length <= 4 && !kw.includes('/') && !kw.includes('\\')) {
    return new RegExp(`(^|[^a-z0-9])${escapeKeywordRegex(kw)}([^a-z0-9]|$)`).test(haystackLower);
  }
  return haystackLower.includes(kw);
}

export interface ProjectMatchResult {
  projectId: string | null;
  confidence: ActivityConfidence;
  reason: string;
  category?: ActivityCategory;
}

/**
 * Deterministic, conservative project matcher.
 * Never guesses or assigns generic/uncertain activity to a project without concrete evidence.
 */
export function matchActivityToProject(params: {
  appName: string;
  repoPathHint?: string | null;
  sanitizedLabel?: string | null;
  activeFocusProjectId?: string | null;
  rules: ProjectMatchRule[];
  projects: Array<Pick<Project, 'id' | 'name' | 'repo_url'>>;
}): ProjectMatchResult {
  const projectMap = new Map(params.projects.map((p) => [p.id, p]));
  const app = normalizeAppName(params.appName);
  const pathLower = (params.repoPathHint || '').replace(/\\/g, '/').toLowerCase();
  const labelLower = (params.sanitizedLabel || '').toLowerCase();

  // 1. Explicit active Focus Mode session for a project
  if (params.activeFocusProjectId && projectMap.has(params.activeFocusProjectId)) {
    const p = projectMap.get(params.activeFocusProjectId)!;
    return {
      projectId: p.id,
      confidence: 'high',
      reason: `Active Focus Mode session linked to ${p.name}`,
    };
  }

  // 2. Explicit user-defined rules (highest priority after active focus session)
  for (const rule of params.rules) {
    if (!rule.enabled || !projectMap.has(rule.project_id)) continue;
    const project = projectMap.get(rule.project_id)!;

    const appMatch =
      rule.app_names.length === 0 ||
      rule.app_names.some((a) => {
        const clean = normalizeAppName(a);
        return clean.length > 0 && (app === clean || app.includes(clean));
      });
    if (!appMatch) continue;

    const hintBase = pathLower ? pathLower.split('/').filter(Boolean).pop() || '' : '';
    const pathMatch =
      rule.path_keywords.length > 0 &&
      pathLower.length > 0 &&
      rule.path_keywords.some((kw) => {
        const normKw = kw.trim().replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
        if (!normKw) return false;
        const kwBase = normKw.split('/').filter(Boolean).pop() || normKw;
        return (
          pathLower.includes(normKw) ||
          (hintBase.length > 0 && !pathLower.includes('/') && hintBase === kwBase)
        );
      });

    const hintKeywordMatch =
      rule.window_keywords.length > 0 &&
      hintBase.length > 0 &&
      rule.window_keywords.some((kw) => matchesRuleKeyword(hintBase, kw));

    const labelMatch =
      rule.window_keywords.length > 0 &&
      labelLower.length > 0 &&
      rule.window_keywords.some((kw) => matchesRuleKeyword(labelLower, kw));

    if (pathMatch || hintKeywordMatch) {
      return {
        projectId: project.id,
        confidence: 'high',
        reason: pathMatch
          ? `Matched configured path rule for ${project.name}`
          : `Matched configured workspace keyword for ${project.name}`,
        category: rule.category,
      };
    }
    if (labelMatch) {
      return {
        projectId: project.id,
        confidence: 'medium',
        reason: `Matched configured window keyword rule for ${project.name}`,
        category: rule.category,
      };
    }
    if (
      rule.app_names.length > 0 &&
      rule.path_keywords.length === 0 &&
      rule.window_keywords.length === 0
    ) {
      return {
        projectId: project.id,
        confidence: 'medium',
        reason: `Matched configured application rule (${params.appName}) for ${project.name}`,
        category: rule.category,
      };
    }
  }

  // 3. Conservative repo path segment match against actual project names / repo slugs
  if (pathLower.length > 0) {
    const segments = pathLower.split('/').filter(Boolean);
    for (const p of params.projects) {
      const slug = p.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (slug.length < 3) continue; // Avoid ambiguous short names
      const repoSlug = p.repo_url
        ? p.repo_url.toLowerCase().split('/').filter(Boolean).pop()?.replace(/\.git$/, '') || ''
        : '';
      const matched = segments.some((seg) => {
        const cleanSeg = seg.replace(/[^a-z0-9]+/g, '');
        return (
          cleanSeg === slug ||
          (repoSlug.length >= 3 && seg === repoSlug)
        );
      });
      if (matched) {
        return {
          projectId: p.id,
          confidence: 'high',
          reason: `Matched project directory name "${p.name}"`,
        };
      }
    }
  }

  // Never guess for generic app activity without concrete path/rule evidence
  return {
    projectId: null,
    confidence: 'none',
    reason: 'No matching project rule, focus session, or repository directory.',
  };
}

export interface TimelineEntry {
  id: string;
  title: string;
  subtitle: string;
  appName: string;
  projectId: string | null;
  projectName: string | null;
  category: ActivityCategory;
  source: ActivitySource;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  confidence: ActivityConfidence;
  matchReason: string;
  manualOverride: boolean;
  isIdle: boolean;
  isCalendarScheduled: boolean;
  isCompletedOutcome: boolean;
  isAggregate?: boolean;
  deviceId?: string | null;
  dateKey: string;
}

const SOURCE_PRIORITY: Record<ActivitySource, number> = {
  manual: 6,
  focus_session: 5,
  study_session: 4,
  local_agent: 3,
  task_completion: 2,
  github_event: 1,
  calendar_event: 0,
};

export interface DeduplicatedIntervalResult {
  totalActiveSeconds: number;
  rawActiveSeconds: number;
  overlapRemovedSeconds: number;
  focusedSeconds: number;
  idleSeconds: number;
  calendarScheduledSeconds: number;
  byProjectSeconds: Map<string, number>;
  byAppSeconds: Map<string, number>;
  byCategorySeconds: Map<string, number>;
  byDateSeconds: Map<string, number>;
}

/**
 * Prevents double-counting overlapping time across local_agent, focus_session, study_session, and manual entries.
 * Calendar events are strictly separated into `calendarScheduledSeconds` (never added to active work).
 * Idle events are strictly separated into `idleSeconds`.
 */
export function deduplicateActivityIntervals(
  entries: TimelineEntry[]
): DeduplicatedIntervalResult {
  let rawActiveSeconds = 0;
  let idleSeconds = 0;
  let calendarScheduledSeconds = 0;

  // Step 1: Collapse cumulative running-aggregate snapshots that share the same
  // (source='local_agent', normApp, projectId, category, isIdle, startedAt truncated to second).
  // Example: ChatGPT 04:12->04:13 (1m), 04:12->04:14 (2m), ..., 04:12->04:18 (6m) => single 6m record.
  const collapsedEntries: TimelineEntry[] = [];
  const aggSnapshotBest = new Map<string, TimelineEntry>();
  for (const e of entries) {
    const startMs = Date.parse(e.startedAt);
    if (!Number.isFinite(startMs)) continue;
    const isLocalAgg = e.source === 'local_agent';
    if (!isLocalAgg) {
      collapsedEntries.push(e);
      continue;
    }
    const startSecKey = Math.floor(startMs / 1000);
    // Keep separate paired devices distinct — never merge different device_id streams
    const devicePart = e.deviceId || 'legacy';
    const key = `${devicePart}|${normalizeAppName(e.appName)}|${e.projectId || ''}|${e.category}|${e.isIdle ? '1' : '0'}|${startSecKey}`;
    const prev = aggSnapshotBest.get(key);
    if (!prev) {
      aggSnapshotBest.set(key, e);
      continue;
    }
    const prevDur = Math.max(0, prev.durationSeconds);
    const nextDur = Math.max(0, e.durationSeconds);
    const prevEnd = Date.parse(prev.endedAt) || 0;
    const nextEnd = Date.parse(e.endedAt) || 0;
    if (nextDur > prevDur || (nextDur === prevDur && nextEnd > prevEnd)) {
      aggSnapshotBest.set(key, e);
    }
  }
  collapsedEntries.push(...aggSnapshotBest.values());

  const activeItems: Array<{
    startMs: number;
    endMs: number;
    priority: number;
    measuredSec: number;
    isWideAggregate: boolean;
    entry: TimelineEntry;
  }> = [];

  for (const e of collapsedEntries) {
    const startMs = Date.parse(e.startedAt);
    let endMs = Date.parse(e.endedAt);
    if (!Number.isFinite(startMs)) continue;
    if (!Number.isFinite(endMs) || endMs <= startMs) {
      endMs = startMs + Math.max(0, e.durationSeconds) * 1000;
    }
    const spanSec = Math.max(0, Math.round((endMs - startMs) / 1000));
    const reportedSec = Math.max(0, Math.round(e.durationSeconds || 0));
    // Never inflate an aggregate block to its bounding span (e.g. 3m spread across 7h21m)
    const isWideAggregate =
      e.source === 'local_agent' &&
      reportedSec > 0 &&
      (Boolean(e.isAggregate) || spanSec > reportedSec + 5);
    const durSec =
      e.isIdle || e.category === 'idle' || e.category === 'break' || isWideAggregate
        ? reportedSec > 0
          ? Math.min(spanSec > 0 ? spanSec : reportedSec, reportedSec)
          : spanSec
        : spanSec;
    if (durSec === 0) continue;

    if (e.isCalendarScheduled || e.source === 'calendar_event') {
      calendarScheduledSeconds += durSec;
      continue;
    }
    if (e.isIdle || e.category === 'idle' || e.category === 'break') {
      idleSeconds += durSec;
      continue;
    }
    // Instantaneous events (task completion / GitHub commit marker) do not add time duration
    if (e.source === 'task_completion' || e.source === 'github_event') {
      continue;
    }

    rawActiveSeconds += durSec;
    activeItems.push({
      startMs,
      endMs,
      priority: SOURCE_PRIORITY[e.source] ?? 1,
      measuredSec: durSec,
      isWideAggregate,
      entry: e,
    });
  }

  // Higher priority sources claim time first; lower priority sources only get uncovered slices
  activeItems.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.startMs - b.startMs;
  });

  // Maintain sorted non-overlapping claimed intervals
  const claimed: Array<[number, number]> = [];
  let totalActiveSeconds = 0;
  let focusedSeconds = 0;
  const byProjectSeconds = new Map<string, number>();
  const byAppSecondsNorm = new Map<string, { label: string; seconds: number }>();
  const byCategorySeconds = new Map<string, number>();
  const byDateSeconds = new Map<string, number>();

  const subtractClaimed = (start: number, end: number): Array<[number, number]> => {
    let slices: Array<[number, number]> = [[start, end]];
    for (const [cs, ce] of claimed) {
      const next: Array<[number, number]> = [];
      for (const [s, e] of slices) {
        if (ce <= s || cs >= e) {
          next.push([s, e]);
        } else {
          if (s < cs) next.push([s, cs]);
          if (ce < e) next.push([ce, e]);
        }
      }
      slices = next;
      if (slices.length === 0) break;
    }
    return slices;
  };

  const addClaimed = (start: number, end: number) => {
    claimed.push([start, end]);
    claimed.sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [];
    for (const seg of claimed) {
      const last = merged[merged.length - 1];
      if (!last || seg[0] > last[1]) merged.push([seg[0], seg[1]]);
      else last[1] = Math.max(last[1], seg[1]);
    }
    claimed.length = 0;
    claimed.push(...merged);
  };

  for (const item of activeItems) {
    let keptSec: number;
    if (item.isWideAggregate) {
      // Wide-span aggregate block (e.g. 5.5m spread over 6h15m): record its exact measured duration
      // without claiming the full 6h15m bounding span and masking unrelated apps in the gaps.
      keptSec = item.measuredSec;
    } else {
      const uncovered = subtractClaimed(item.startMs, item.endMs);
      let keptMs = 0;
      for (const [s, e] of uncovered) {
        keptMs += e - s;
        addClaimed(s, e);
      }
      keptSec = Math.round(keptMs / 1000);
    }
    if (keptSec <= 0) continue;

    totalActiveSeconds += keptSec;
    if (
      item.entry.source === 'focus_session' ||
      item.entry.source === 'study_session' ||
      item.entry.category === 'focus'
    ) {
      focusedSeconds += keptSec;
    }
    const projKey = item.entry.projectId || '__unassigned__';
    byProjectSeconds.set(projKey, (byProjectSeconds.get(projKey) || 0) + keptSec);
    if (item.entry.appName) {
      const rawLabel = item.entry.appName.trim();
      const normKey = normalizeAppName(rawLabel);
      if (normKey) {
        const existingApp = byAppSecondsNorm.get(normKey);
        const hasUpper = /[A-Z]/.test(rawLabel);
        const existingHasUpper = existingApp ? /[A-Z]/.test(existingApp.label) : false;
        const preferredLabel =
          !existingApp || (hasUpper && !existingHasUpper) ? rawLabel : existingApp.label;
        byAppSecondsNorm.set(normKey, {
          label: preferredLabel,
          seconds: (existingApp?.seconds || 0) + keptSec,
        });
      }
    }
    byCategorySeconds.set(
      item.entry.category,
      (byCategorySeconds.get(item.entry.category) || 0) + keptSec
    );
    byDateSeconds.set(item.entry.dateKey, (byDateSeconds.get(item.entry.dateKey) || 0) + keptSec);
  }

  const byAppSeconds = new Map<string, number>();
  for (const { label, seconds } of byAppSecondsNorm.values()) {
    byAppSeconds.set(label, seconds);
  }

  return {
    totalActiveSeconds,
    rawActiveSeconds,
    overlapRemovedSeconds: Math.max(0, rawActiveSeconds - totalActiveSeconds),
    focusedSeconds,
    idleSeconds,
    calendarScheduledSeconds,
    byProjectSeconds,
    byAppSeconds,
    byCategorySeconds,
    byDateSeconds,
  };
}

export interface ContextSwitchStats {
  totalSwitches: number;
  projectSwitches: number;
  appSwitches: number;
  switchesPerActiveHour: number;
}

export function computeContextSwitches(
  entries: TimelineEntry[],
  maxGapSeconds = 600
): ContextSwitchStats {
  const ordered = entries
    .filter(
      (e) =>
        !e.isIdle &&
        !e.isCalendarScheduled &&
        e.source !== 'calendar_event' &&
        e.source !== 'task_completion' &&
        e.source !== 'github_event' &&
        e.category !== 'idle' &&
        e.category !== 'break' &&
        e.durationSeconds >= 5
    )
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));

  let appSwitches = 0;
  let projectSwitches = 0;
  let totalSwitches = 0;
  let totalActiveSec = 0;

  let prev: TimelineEntry | null = null;
  for (const curr of ordered) {
    totalActiveSec += Math.max(0, curr.durationSeconds);
    if (prev) {
      const gapSec = (Date.parse(curr.startedAt) - Date.parse(prev.endedAt)) / 1000;
      if (gapSec <= maxGapSeconds) {
        const appChanged =
          curr.appName && prev.appName && normalizeAppName(curr.appName) !== normalizeAppName(prev.appName);
        const projChanged =
          curr.projectId && prev.projectId && curr.projectId !== prev.projectId;
        if (appChanged || projChanged) {
          totalSwitches += 1;
          if (appChanged) appSwitches += 1;
          if (projChanged) projectSwitches += 1;
        }
      }
    }
    prev = curr;
  }

  const activeHours = totalActiveSec / 3600;
  return {
    totalSwitches,
    projectSwitches,
    appSwitches,
    switchesPerActiveHour: activeHours >= 0.1 ? Math.round((totalSwitches / activeHours) * 10) / 10 : 0,
  };
}

export interface ProductivityCommandSnapshot {
  range: { from: string; to: string; days: number };
  todayStr: string;
  kpis: {
    activeMinutes: number;
    focusedMinutes: number;
    idleMinutes: number;
    plannedMinutes: number;
    calendarScheduledMinutes: number;
    completedTasksCount: number;
    overlapRemovedMinutes: number;
    goalAlignmentPercent: number | null;
    contextSwitches: ContextSwitchStats;
    dataOrigin: 'measured_and_logged' | 'logged_sessions_only';
  };
  projectAllocation: Array<{
    projectId: string | null;
    projectName: string;
    minutes: number;
    sharePercent: number;
    plannedMinutes: number;
    completedTasks: number;
  }>;
  appUsage: Array<{
    appName: string;
    minutes: number;
    sharePercent: number;
  }>;
  categoryBreakdown: Array<{
    category: ActivityCategory;
    minutes: number;
    sharePercent: number;
  }>;
  dailySeries: Array<{
    date: string;
    label: string;
    activeMinutes: number;
    focusedMinutes: number;
    plannedMinutes: number;
    completedTasks: number;
    calendarMinutes: number;
  }>;
  heatmap30: Array<{
    date: string;
    minutes: number;
    level: 0 | 1 | 2 | 3 | 4;
  }>;
  neglectedProjects: Array<{
    projectId: string;
    projectName: string;
    openTasksCount: number;
    daysSinceActivity: number | null;
    reason: string;
  }>;
  tasksOverEstimate: Array<{
    taskId: string;
    title: string;
    projectId: string | null;
    projectName: string | null;
    estimatedMinutes: number;
    actualMinutes: number;
    overrunMinutes: number;
  }>;
  recentSessions: TimelineEntry[];
  timeline: TimelineEntry[];
  scheduleRecommendations: ScheduleRecommendation[];
  workloadWarnings: string[];
}

export interface ScheduleRecommendation {
  id: string;
  title: string;
  date: string;
  durationMinutes: number;
  projectId: string | null;
  projectName: string | null;
  rationale: string;
  advisoryOnly: true;
}

export function buildUnifiedTimeline(params: {
  activityEvents: ActivityEventRecord[];
  studySessions: StudySession[];
  tasks: Task[];
  calendarEvents: GoogleCalendarEvent[];
  projects: Project[];
  timeZone: string;
  fromDate: string;
  toDate: string;
}): TimelineEntry[] {
  const {
    activityEvents,
    studySessions,
    tasks,
    calendarEvents,
    projects,
    timeZone,
    fromDate,
    toDate,
  } = params;
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const entries: TimelineEntry[] = [];

  for (const ev of activityEvents) {
    const dateKey = formatLocalDate(new Date(ev.started_at), timeZone);
    if (dateKey < fromDate || dateKey > toDate) continue;
    entries.push({
      id: `act-${ev.id}`,
      title: ev.sanitized_label || ev.app_name || ev.category,
      subtitle: ev.match_reason || (ev.is_idle ? 'Detected idle interval' : ev.source),
      appName: ev.app_name,
      projectId: ev.project_id,
      projectName: ev.project_id ? projectMap.get(ev.project_id)?.name || null : null,
      category: ev.category,
      source: ev.source,
      startedAt: ev.started_at,
      endedAt: ev.ended_at,
      durationSeconds: Math.max(0, ev.duration_seconds),
      confidence: ev.confidence,
      matchReason: ev.match_reason,
      manualOverride: ev.manual_override,
      isIdle: ev.is_idle,
      isCalendarScheduled: ev.is_calendar_scheduled,
      isCompletedOutcome: false,
      isAggregate: Boolean((ev.metadata as Record<string, unknown> | undefined)?.aggregateOnly),
      deviceId: ev.device_id || null,
      dateKey,
    });
  }

  for (const s of studySessions) {
    if (s.status !== 'completed' && s.status !== 'active' && s.status !== 'paused') continue;
    const dateKey = formatLocalDate(new Date(s.started_at), timeZone);
    if (dateKey < fromDate || dateKey > toDate) continue;
    const linkedTask = s.task_id ? taskMap.get(s.task_id) : undefined;
    const projectId = linkedTask?.project_id || null;
    const minutes =
      s.status === 'completed'
        ? Math.max(1, s.actual_minutes || s.planned_minutes || 0)
        : Math.max(0, s.actual_minutes || 0);
    const startMs = Date.parse(s.started_at);
    const parsedEndMs = s.ended_at ? Date.parse(s.ended_at) : NaN;
    const minEndMs = startMs + minutes * 60_000;
    const endedAt = new Date(
      Number.isFinite(parsedEndMs) ? Math.max(parsedEndMs, minEndMs) : minEndMs
    ).toISOString();
    const isFocusProject = Boolean(projectId);
    entries.push({
      id: `sess-${s.id}`,
      title: linkedTask?.title || (isFocusProject ? `${projectMap.get(projectId!)?.name} Focus Session` : `${s.mode === 'pomodoro' ? 'Pomodoro' : 'Focus'} Study Session`),
      subtitle: `${minutes}m ${s.status}${s.status === 'completed' ? ' · logged session' : ''}`,
      appName: 'ARC Focus Timer',
      projectId,
      projectName: projectId ? projectMap.get(projectId)?.name || null : null,
      category: isFocusProject ? 'focus' : 'study',
      source: isFocusProject ? 'focus_session' : 'study_session',
      startedAt: s.started_at,
      endedAt,
      durationSeconds: minutes * 60,
      confidence: projectId ? 'high' : 'none',
      matchReason: linkedTask ? `Linked task: ${linkedTask.title}` : projectId ? 'Project focus session' : 'Study session',
      manualOverride: false,
      isIdle: false,
      isCalendarScheduled: false,
      isCompletedOutcome: s.status === 'completed',
      dateKey,
    });
  }

  for (const t of tasks) {
    if (t.status !== 'done' || !t.completed_at) continue;
    const dateKey = formatLocalDate(new Date(t.completed_at), timeZone);
    if (dateKey < fromDate || dateKey > toDate) continue;
    entries.push({
      id: `task-${t.id}`,
      title: `Completed: ${t.title}`,
      subtitle: (t.actual_minutes || 0) > 0 ? `Outcome · ${t.actual_minutes}m logged` : 'Completed task outcome',
      appName: 'ARC Tasks',
      projectId: t.project_id,
      projectName: t.project_id ? projectMap.get(t.project_id)?.name || null : null,
      category: 'focus',
      source: 'task_completion',
      startedAt: t.completed_at,
      endedAt: t.completed_at,
      durationSeconds: 0, // Outcome marker; never double-counts time with sessions
      confidence: t.project_id ? 'high' : 'none',
      matchReason: t.project_id ? `Task in ${projectMap.get(t.project_id)?.name || 'project'}` : 'Completed task',
      manualOverride: false,
      isIdle: false,
      isCalendarScheduled: false,
      isCompletedOutcome: true,
      dateKey,
    });
  }

  for (const cal of calendarEvents) {
    if (!cal.start_at || cal.is_all_day || cal.status === 'cancelled') continue;
    const dateKey = formatLocalDate(new Date(cal.start_at), timeZone);
    if (dateKey < fromDate || dateKey > toDate) continue;
    const startMs = Date.parse(cal.start_at);
    const endMs = cal.end_at ? Date.parse(cal.end_at) : startMs + 30 * 60_000;
    const durSec = Math.max(0, Math.round((endMs - startMs) / 1000));
    if (durSec <= 0) continue;
    entries.push({
      id: `cal-${cal.id}`,
      title: cal.summary || 'Calendar event',
      subtitle: 'Calendar-scheduled (not confirmed active work)',
      appName: 'Google Calendar',
      projectId: null,
      projectName: null,
      category: 'meeting',
      source: 'calendar_event',
      startedAt: cal.start_at,
      endedAt: cal.end_at || new Date(endMs).toISOString(),
      durationSeconds: durSec,
      confidence: 'none',
      matchReason: 'Scheduled event from Google Calendar',
      manualOverride: false,
      isIdle: false,
      isCalendarScheduled: true,
      isCompletedOutcome: false,
      dateKey,
    });
  }

  return entries.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function buildProductivityCommandSnapshot(params: {
  activityEvents: ActivityEventRecord[];
  studySessions: StudySession[];
  tasks: Task[];
  projects: Project[];
  goals: Goal[];
  milestones: Milestone[];
  calendarEvents: GoogleCalendarEvent[];
  dailyStudyGoalMinutes: number;
  timeZone: string;
  todayStr: string;
  fromDate: string;
  toDate: string;
}): ProductivityCommandSnapshot {
  const {
    activityEvents,
    studySessions,
    tasks,
    projects,
    goals,
    milestones,
    calendarEvents,
    dailyStudyGoalMinutes,
    timeZone,
    todayStr,
    fromDate,
    toDate,
  } = params;

  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const goalLinkedProjectIds = new Set(
    goals.filter((g) => g.status === 'active').map((g) => g.id)
  );
  const projectHasGoal = new Set<string>();
  for (const t of tasks) {
    if (t.project_id && t.goal_id && goalLinkedProjectIds.has(t.goal_id)) {
      projectHasGoal.add(t.project_id);
    }
  }

  const timeline = buildUnifiedTimeline({
    activityEvents,
    studySessions,
    tasks,
    calendarEvents,
    projects,
    timeZone,
    fromDate,
    toDate,
  });

  const dedup = deduplicateActivityIntervals(timeline);
  const contextSwitches = computeContextSwitches(timeline);
  const hasMeasuredAgentData = activityEvents.some((e) => e.source === 'local_agent');

  // Planned minutes from tasks due in range + daily study goal
  const plannedByProject = new Map<string, number>();
  const completedByProject = new Map<string, number>();
  let plannedTaskMinutes = 0;
  let completedTasksCount = 0;
  const tasksOverEstimate: ProductivityCommandSnapshot['tasksOverEstimate'] = [];

  for (const t of tasks) {
    if (t.due_date && t.due_date >= fromDate && t.due_date <= toDate) {
      const est = Math.max(0, t.estimated_minutes || 0);
      plannedTaskMinutes += est;
      const pk = t.project_id || '__unassigned__';
      plannedByProject.set(pk, (plannedByProject.get(pk) || 0) + est);
    }
    if (t.status === 'done' && t.completed_at) {
      const cDate = formatLocalDate(new Date(t.completed_at), timeZone);
      if (cDate >= fromDate && cDate <= toDate) {
        completedTasksCount += 1;
        const pk = t.project_id || '__unassigned__';
        completedByProject.set(pk, (completedByProject.get(pk) || 0) + 1);
      }
    }
    const actualMins = t.actual_minutes || 0;
    if (
      t.estimated_minutes &&
      t.estimated_minutes > 0 &&
      actualMins > t.estimated_minutes
    ) {
      tasksOverEstimate.push({
        taskId: t.id,
        title: t.title,
        projectId: t.project_id,
        projectName: t.project_id ? projectMap.get(t.project_id)?.name || null : null,
        estimatedMinutes: t.estimated_minutes,
        actualMinutes: actualMins,
        overrunMinutes: actualMins - t.estimated_minutes,
      });
    }
  }
  tasksOverEstimate.sort((a, b) => b.overrunMinutes - a.overrunMinutes);

  // Range days count
  let days = 0;
  let cursor = fromDate;
  const dateKeys: string[] = [];
  while (cursor <= toDate && days < 366) {
    dateKeys.push(cursor);
    cursor = addDaysToDateOnly(cursor, 1);
    days += 1;
  }

  // Daily series using deduplicated active seconds per day
  const dailySeries = dateKeys.map((date) => {
    const dayEntries = timeline.filter((e) => e.dateKey === date);
    const dayDedup = deduplicateActivityIntervals(dayEntries);
    const dayTasksDone = tasks.filter(
      (t) =>
        t.status === 'done' &&
        t.completed_at &&
        formatLocalDate(new Date(t.completed_at), timeZone) === date
    ).length;
    const dayPlanned = Math.max(
      dailyStudyGoalMinutes,
      tasks
        .filter((t) => t.due_date === date)
        .reduce((sum, t) => sum + Math.max(0, t.estimated_minutes || 0), 0)
    );
    return {
      date,
      label: date.slice(5),
      activeMinutes: Math.round(dayDedup.totalActiveSeconds / 60),
      focusedMinutes: Math.round(dayDedup.focusedSeconds / 60),
      plannedMinutes: dayPlanned,
      completedTasks: dayTasksDone,
      calendarMinutes: Math.round(dayDedup.calendarScheduledSeconds / 60),
    };
  });

  // 30-day heatmap ending todayStr
  const heatStart = addDaysToDateOnly(todayStr, -29);
  const heatTimeline = buildUnifiedTimeline({
    activityEvents,
    studySessions,
    tasks: [],
    calendarEvents: [],
    projects,
    timeZone,
    fromDate: heatStart,
    toDate: todayStr,
  });
  const heatRaw: Array<{ date: string; minutes: number }> = [];
  let maxHeat = 0;
  for (let i = 0; i < 30; i += 1) {
    const d = addDaysToDateOnly(heatStart, i);
    const dd = deduplicateActivityIntervals(heatTimeline.filter((e) => e.dateKey === d));
    const m = Math.round(dd.totalActiveSeconds / 60);
    if (m > maxHeat) maxHeat = m;
    heatRaw.push({ date: d, minutes: m });
  }
  const heatDenom = Math.max(60, maxHeat);
  const heatmap30 = heatRaw.map((h) => ({
    date: h.date,
    minutes: h.minutes,
    level: (h.minutes === 0
      ? 0
      : h.minutes / heatDenom >= 0.75
        ? 4
        : h.minutes / heatDenom >= 0.5
          ? 3
          : h.minutes / heatDenom >= 0.25
            ? 2
            : 1) as 0 | 1 | 2 | 3 | 4,
  }));

  // Project allocation
  const totalActiveMinutes = Math.round(dedup.totalActiveSeconds / 60);
  const projectKeys = new Set<string>([
    ...dedup.byProjectSeconds.keys(),
    ...plannedByProject.keys(),
    ...completedByProject.keys(),
  ]);
  const projectAllocation = Array.from(projectKeys)
    .map((key) => {
      const pid = key === '__unassigned__' ? null : key;
      const mins = Math.round((dedup.byProjectSeconds.get(key) || 0) / 60);
      return {
        projectId: pid,
        projectName: pid ? projectMap.get(pid)?.name || 'Unknown Project' : 'Unassigned / Study',
        minutes: mins,
        sharePercent: totalActiveMinutes > 0 ? Math.round((mins / totalActiveMinutes) * 100) : 0,
        plannedMinutes: plannedByProject.get(key) || 0,
        completedTasks: completedByProject.get(key) || 0,
      };
    })
    .filter((p) => p.minutes > 0 || p.plannedMinutes > 0 || p.completedTasks > 0)
    .sort((a, b) => b.minutes - a.minutes || b.plannedMinutes - a.plannedMinutes);

  // App usage
  const appUsage = Array.from(dedup.byAppSeconds.entries())
    .map(([appName, secs]) => {
      const mins = Math.round(secs / 60);
      return {
        appName,
        minutes: mins,
        sharePercent: totalActiveMinutes > 0 ? Math.round((mins / totalActiveMinutes) * 100) : 0,
      };
    })
    .filter((a) => a.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);

  // Category breakdown
  const categoryBreakdown = Array.from(dedup.byCategorySeconds.entries())
    .map(([cat, secs]) => {
      const mins = Math.round(secs / 60);
      return {
        category: cat as ActivityCategory,
        minutes: mins,
        sharePercent: totalActiveMinutes > 0 ? Math.round((mins / totalActiveMinutes) * 100) : 0,
      };
    })
    .filter((c) => c.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);

  // Goal alignment (only when user has active goals)
  let goalAlignmentPercent: number | null = null;
  if (goals.some((g) => g.status === 'active') && dedup.totalActiveSeconds > 0) {
    let alignedSec = 0;
    for (const [key, secs] of dedup.byProjectSeconds.entries()) {
      if (key !== '__unassigned__' && projectHasGoal.has(key)) {
        alignedSec += secs;
      }
    }
    goalAlignmentPercent = Math.round((alignedSec / dedup.totalActiveSeconds) * 100);
  }

  // Neglected active projects (no recorded activity or completed task in 7+ days)
  const neglectedProjects: ProductivityCommandSnapshot['neglectedProjects'] = [];
  const todayMs = Date.parse(`${todayStr}T23:59:59Z`);
  for (const p of projects) {
    if (p.status !== 'active') continue;
    const openCount = tasks.filter((t) => t.project_id === p.id && t.status !== 'done').length;
    if (openCount === 0) continue;
    let latestMs = 0;
    for (const e of activityEvents) {
      if (e.project_id === p.id) latestMs = Math.max(latestMs, Date.parse(e.ended_at || e.started_at));
    }
    for (const t of tasks) {
      if (t.project_id === p.id && t.completed_at) {
        latestMs = Math.max(latestMs, Date.parse(t.completed_at));
      }
    }
    const daysSince =
      latestMs > 0 ? Math.max(0, Math.floor((todayMs - latestMs) / 86_400_000)) : null;
    if (daysSince === null || daysSince >= 7) {
      neglectedProjects.push({
        projectId: p.id,
        projectName: p.name,
        openTasksCount: openCount,
        daysSinceActivity: daysSince,
        reason:
          daysSince === null
            ? `${openCount} open task(s) with no recorded sessions yet.`
            : `No recorded activity in ${daysSince} days (${openCount} open task(s)).`,
      });
    }
  }

  // Advisory schedule recommendations (never auto-reschedules!)
  const { recommendations, warnings } = buildScheduleRecommendations({
    tasks,
    projects,
    milestones,
    calendarEvents,
    todayStr,
    dailyStudyGoalMinutes,
    contextSwitches,
    neglectedProjects,
  });

  const recentSessions = timeline.filter(
    (e) =>
      e.source === 'focus_session' ||
      e.source === 'study_session' ||
      e.source === 'manual'
  ).slice(0, 12);

  return {
    range: { from: fromDate, to: toDate, days },
    todayStr,
    kpis: {
      activeMinutes: totalActiveMinutes,
      focusedMinutes: Math.round(dedup.focusedSeconds / 60),
      idleMinutes: Math.round(dedup.idleSeconds / 60),
      plannedMinutes: Math.max(plannedTaskMinutes, dailyStudyGoalMinutes),
      calendarScheduledMinutes: Math.round(dedup.calendarScheduledSeconds / 60),
      completedTasksCount,
      overlapRemovedMinutes: Math.round(dedup.overlapRemovedSeconds / 60),
      goalAlignmentPercent,
      contextSwitches,
      dataOrigin: hasMeasuredAgentData ? 'measured_and_logged' : 'logged_sessions_only',
    },
    projectAllocation,
    appUsage,
    categoryBreakdown,
    dailySeries,
    heatmap30,
    neglectedProjects,
    tasksOverEstimate: tasksOverEstimate.slice(0, 10),
    recentSessions,
    timeline,
    scheduleRecommendations: recommendations,
    workloadWarnings: warnings,
  };
}

function buildScheduleRecommendations(params: {
  tasks: Task[];
  projects: Project[];
  milestones: Milestone[];
  calendarEvents: GoogleCalendarEvent[];
  todayStr: string;
  dailyStudyGoalMinutes: number;
  contextSwitches: ContextSwitchStats;
  neglectedProjects: ProductivityCommandSnapshot['neglectedProjects'];
}): { recommendations: ScheduleRecommendation[]; warnings: string[] } {
  const recommendations: ScheduleRecommendation[] = [];
  const warnings: string[] = [];
  const projectMap = new Map(params.projects.map((p) => [p.id, p]));
  const tomorrowStr = addDaysToDateOnly(params.todayStr, 1);

  const dueTodayTasks = params.tasks.filter(
    (t) => t.status !== 'done' && t.due_date === params.todayStr
  );
  const dueMinutesToday = dueTodayTasks.reduce(
    (sum, t) => sum + Math.max(30, t.estimated_minutes || 45),
    0
  );
  const calMinutesToday = params.calendarEvents
    .filter((c) => {
      if (c.is_all_day || !c.start_at) return false;
      return formatLocalDate(new Date(c.start_at), c.event_time_zone || 'UTC') === params.todayStr;
    })
    .reduce((sum, c) => {
      if (!c.start_at) return sum;
      const s = Date.parse(c.start_at);
      const e = c.end_at ? Date.parse(c.end_at) : s + 30 * 60_000;
      return sum + Math.max(0, Math.round((e - s) / 60_000));
    }, 0);

  if (dueMinutesToday + calMinutesToday + params.dailyStudyGoalMinutes > 14 * 60) {
    warnings.push(
      `Overbooked schedule today: ${Math.round((dueMinutesToday + calMinutesToday + params.dailyStudyGoalMinutes) / 60)}h combined tasks, calendar, and study goal.`
    );
  }
  if (params.contextSwitches.switchesPerActiveHour >= 8) {
    warnings.push(
      `High context switching detected (${params.contextSwitches.switchesPerActiveHour} switches/hr). Try batching work into 45–60m focus blocks.`
    );
  }
  if (params.neglectedProjects.length > 0) {
    warnings.push(
      `${params.neglectedProjects.length} active project(s) have had no recorded activity for 7+ days.`
    );
  }

  // Recommend top 3 practical blocks (advisory only)
  const urgentOpen = params.tasks
    .filter((t) => t.status !== 'done')
    .sort((a, b) => {
      const prioRank = { urgent: 0, high: 1, medium: 2, low: 3 };
      const pa = prioRank[a.priority] ?? 2;
      const pb = prioRank[b.priority] ?? 2;
      if (pa !== pb) return pa - pb;
      return (a.due_date || '9999-12-31').localeCompare(b.due_date || '9999-12-31');
    })
    .slice(0, 2);

  for (const t of urgentOpen) {
    const pName = t.project_id ? projectMap.get(t.project_id)?.name || null : null;
    recommendations.push({
      id: `rec-task-${t.id}`,
      title: `Focus block: ${t.title}`,
      date: t.due_date && t.due_date >= params.todayStr ? t.due_date : tomorrowStr,
      durationMinutes: Math.min(90, Math.max(25, t.estimated_minutes || 45)),
      projectId: t.project_id,
      projectName: pName,
      rationale:
        t.due_date && t.due_date < params.todayStr
          ? `Overdue (${t.due_date}) · ${t.priority} priority.`
          : `${t.priority} priority${pName ? ` in ${pName}` : ''}. Advisory suggestion — nothing rescheduled automatically.`,
      advisoryOnly: true,
    });
  }

  const upcomingMilestone = params.milestones
    .filter((m) => !m.completed && m.due_date && m.due_date >= params.todayStr)
    .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''))[0];
  if (upcomingMilestone) {
    const pName = upcomingMilestone.project_id
      ? projectMap.get(upcomingMilestone.project_id)?.name || null
      : null;
    recommendations.push({
      id: `rec-ms-${upcomingMilestone.id}`,
      title: `Milestone prep: ${upcomingMilestone.title}`,
      date: params.todayStr,
      durationMinutes: 60,
      projectId: upcomingMilestone.project_id,
      projectName: pName,
      rationale: `Due ${upcomingMilestone.due_date}. Suggested 60m uninterrupted review block.`,
      advisoryOnly: true,
    });
  }

  return { recommendations, warnings };
}

export interface ProjectProductivitySnapshot {
  projectId: string;
  recordedActiveMinutes: number;
  focusedMinutes: number;
  plannedMinutes: number;
  completedDeliverables: number;
  openDeliverables: number;
  sessionCount: number;
  recentSessions: TimelineEntry[];
  trend7d: Array<{ date: string; minutes: number }>;
  observations: string[];
}

export function buildProjectProductivitySnapshot(params: {
  project: Project;
  activityEvents: ActivityEventRecord[];
  studySessions: StudySession[];
  tasks: Task[];
  timeZone: string;
  todayStr: string;
}): ProjectProductivitySnapshot {
  const fromDate = addDaysToDateOnly(params.todayStr, -29);
  const timeline = buildUnifiedTimeline({
    activityEvents: params.activityEvents.filter((e) => e.project_id === params.project.id),
    studySessions: params.studySessions,
    tasks: params.tasks.filter((t) => t.project_id === params.project.id),
    calendarEvents: [],
    projects: [params.project],
    timeZone: params.timeZone,
    fromDate,
    toDate: params.todayStr,
  }).filter((e) => e.projectId === params.project.id);

  const dedup = deduplicateActivityIntervals(timeline);
  const projectTasks = params.tasks.filter((t) => t.project_id === params.project.id);
  const plannedMinutes = projectTasks.reduce(
    (sum, t) => sum + Math.max(0, t.estimated_minutes || 0),
    0
  );
  const completedDeliverables = projectTasks.filter((t) => t.status === 'done').length;
  const openDeliverables = projectTasks.length - completedDeliverables;
  const sessions = timeline.filter(
    (e) => e.source === 'focus_session' || e.source === 'study_session' || e.source === 'manual'
  );

  const trend7d: Array<{ date: string; minutes: number }> = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = addDaysToDateOnly(params.todayStr, -i);
    const dd = deduplicateActivityIntervals(timeline.filter((e) => e.dateKey === d));
    trend7d.push({ date: d, minutes: Math.round(dd.totalActiveSeconds / 60) });
  }

  const observations: string[] = [];
  const activeMins = Math.round(dedup.totalActiveSeconds / 60);
  if (activeMins === 0 && openDeliverables > 0) {
    observations.push(`No recorded time logged in the last 30 days across ${openDeliverables} open task(s).`);
  } else if (activeMins > 0) {
    observations.push(`Logged ${activeMins}m deduplicated active time (${Math.round(dedup.focusedSeconds / 60)}m focused) in the last 30 days.`);
  }
  if (plannedMinutes > 0 && activeMins > plannedMinutes) {
    observations.push(`Actual recorded time exceeds task estimates by ${activeMins - plannedMinutes}m.`);
  }
  if (dedup.overlapRemovedSeconds > 0) {
    observations.push(`Deduplicated ${Math.round(dedup.overlapRemovedSeconds / 60)}m of overlapping source records.`);
  }

  return {
    projectId: params.project.id,
    recordedActiveMinutes: activeMins,
    focusedMinutes: Math.round(dedup.focusedSeconds / 60),
    plannedMinutes,
    completedDeliverables,
    openDeliverables,
    sessionCount: sessions.length,
    recentSessions: sessions.slice(0, 8),
    trend7d,
    observations,
  };
}

export interface ProductivityReport {
  period: 'daily' | 'weekly' | 'monthly';
  from: string;
  to: string;
  generatedAt: string;
  summary: ProductivityCommandSnapshot['kpis'];
  timeByProject: ProductivityCommandSnapshot['projectAllocation'];
  completedTasks: number;
  unfinishedTasks: number;
  neglectedProjects: ProductivityCommandSnapshot['neglectedProjects'];
  recommendations: ScheduleRecommendation[];
  warnings: string[];
  csv: string;
}

export function buildProductivityReport(params: {
  period: 'daily' | 'weekly' | 'monthly';
  snapshot: ProductivityCommandSnapshot;
  tasks: Task[];
  nowIso?: string;
}): ProductivityReport {
  const { period, snapshot, tasks } = params;
  const unfinishedTasks = tasks.filter((t) => t.status !== 'done').length;

  const csvRows = [
    ['Project', 'Active Minutes', 'Planned Minutes', 'Completed Tasks', 'Share %'].join(','),
    ...snapshot.projectAllocation.map((p) =>
      [
        `"${p.projectName.replace(/"/g, '""')}"`,
        String(p.minutes),
        String(p.plannedMinutes),
        String(p.completedTasks),
        String(p.sharePercent),
      ].join(',')
    ),
  ];

  return {
    period,
    from: snapshot.range.from,
    to: snapshot.range.to,
    generatedAt: params.nowIso || new Date().toISOString(),
    summary: snapshot.kpis,
    timeByProject: snapshot.projectAllocation,
    completedTasks: snapshot.kpis.completedTasksCount,
    unfinishedTasks,
    neglectedProjects: snapshot.neglectedProjects,
    recommendations: snapshot.scheduleRecommendations,
    warnings: snapshot.workloadWarnings,
    csv: csvRows.join('\n'),
  };
}

export function answerProductivityQuestion(
  question: string,
  snapshot: ProductivityCommandSnapshot
): { answer: string; citations: string[]; mode: 'deterministic_grounded' } {
  const q = question.toLowerCase();
  const k = snapshot.kpis;
  const citations: string[] = [
    `Range: ${snapshot.range.from} to ${snapshot.range.to} (${snapshot.range.days}d)`,
    `Data origin: ${k.dataOrigin === 'measured_and_logged' ? 'Local agent activity + logged focus/study sessions' : 'Logged focus/study sessions only (desktop tracker not enabled or empty)'}`,
  ];

  const topProject = snapshot.projectAllocation[0];
  const topApp = snapshot.appUsage[0];

  if (/neglect|ignore|stale/.test(q)) {
    if (snapshot.neglectedProjects.length === 0) {
      return {
        answer: 'No active projects appear neglected based on recorded sessions and completed tasks in the last 7 days.',
        citations,
        mode: 'deterministic_grounded',
      };
    }
    const list = snapshot.neglectedProjects
      .map((p) => `${p.projectName} (${p.reason})`)
      .join('; ');
    return {
      answer: `Projects needing attention: ${list}.`,
      citations: [...citations, ...snapshot.neglectedProjects.map((p) => `Project: ${p.projectName}`)],
      mode: 'deterministic_grounded',
    };
  }

  if (/switch|context|distract|interrupt/.test(q)) {
    return {
      answer: `Recorded ${k.contextSwitches.totalSwitches} context switch(es) (${k.contextSwitches.appSwitches} app, ${k.contextSwitches.projectSwitches} project) — ${k.contextSwitches.switchesPerActiveHour} switches/active hour.${k.contextSwitches.switchesPerActiveHour >= 8 ? ' That is elevated; batching work into 45–60m focus blocks can reduce switching.' : ' Switching pace is within a manageable range.'}`,
      citations,
      mode: 'deterministic_grounded',
    };
  }

  if (/longer|estimate|overrun/.test(q)) {
    if (snapshot.tasksOverEstimate.length === 0) {
      return {
        answer: 'No tasks currently show actual logged minutes exceeding their estimates.',
        citations,
        mode: 'deterministic_grounded',
      };
    }
    const top = snapshot.tasksOverEstimate
      .slice(0, 4)
      .map((t) => `${t.title} (+${t.overrunMinutes}m over ${t.estimatedMinutes}m est)`)
      .join('; ');
    return {
      answer: `Tasks exceeding estimates: ${top}.`,
      citations: [...citations, ...snapshot.tasksOverEstimate.slice(0, 4).map((t) => `Task: ${t.title}`)],
      mode: 'deterministic_grounded',
    };
  }

  if (/planned|actual|plan vs/.test(q)) {
    const pct = k.plannedMinutes > 0 ? Math.round((k.activeMinutes / k.plannedMinutes) * 100) : 0;
    return {
      answer: `Planned ${k.plannedMinutes}m vs deduplicated active ${k.activeMinutes}m (${pct}% of planned; ${k.focusedMinutes}m focused). Calendar-scheduled events total ${k.calendarScheduledMinutes}m and are tracked separately from active work.`,
      citations,
      mode: 'deterministic_grounded',
    };
  }

  if (/tomorrow|schedule|improve|recommend/.test(q)) {
    const recs = snapshot.scheduleRecommendations
      .map((r) => `${r.title} (${r.durationMinutes}m on ${r.date})`)
      .join('; ');
    return {
      answer: recs
        ? `Advisory blocks for your upcoming schedule: ${recs}. ${snapshot.workloadWarnings.join(' ')}`.trim()
        : 'No urgent overdue tasks or upcoming milestones require extra blocks right now.',
      citations,
      mode: 'deterministic_grounded',
    };
  }

  if (/where.*time|most of my time|breakdown|allocat/.test(q)) {
    const projSummary = snapshot.projectAllocation
      .slice(0, 4)
      .map((p) => `${p.projectName}: ${p.minutes}m (${p.sharePercent}%)`)
      .join(', ');
    return {
      answer: `Total deduplicated active time: ${k.activeMinutes}m (${k.focusedMinutes}m focused, ${k.idleMinutes}m idle). ${projSummary ? `Allocation: ${projSummary}.` : 'No project-attributed time recorded in this range.'}${topApp ? ` Top app/source: ${topApp.appName} (${topApp.minutes}m).` : ''}`,
      citations,
      mode: 'deterministic_grounded',
    };
  }

  // Check if question mentions a specific project name dynamically
  const matchedProj = snapshot.projectAllocation.find(
    (p) => p.projectId && q.includes(p.projectName.toLowerCase())
  );
  if (matchedProj) {
    return {
      answer: `${matchedProj.projectName}: ${matchedProj.minutes}m active (${matchedProj.sharePercent}% of total), ${matchedProj.plannedMinutes}m planned, and ${matchedProj.completedTasks} completed task(s) from ${snapshot.range.from} to ${snapshot.range.to}.`,
      citations: [...citations, `Project: ${matchedProj.projectName}`],
      mode: 'deterministic_grounded',
    };
  }

  // Default executive/accomplishment summary
  return {
    answer: `From ${snapshot.range.from} to ${snapshot.range.to}: ${k.activeMinutes}m deduplicated active work (${k.focusedMinutes}m focused, ${k.idleMinutes}m idle), ${k.completedTasksCount} completed task(s), and ${k.contextSwitches.totalSwitches} context switch(es).${topProject ? ` Most time went to ${topProject.projectName} (${topProject.minutes}m).` : ''}${k.overlapRemovedMinutes > 0 ? ` Removed ${k.overlapRemovedMinutes}m of overlapping double-counted logs.` : ''}`,
    citations,
    mode: 'deterministic_grounded',
  };
}
