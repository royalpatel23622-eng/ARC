'use client';

import React, { useEffect, useState } from 'react';
import { Mic, Shield, Sliders } from 'lucide-react';
import { Badge, Button, Card, Input, LoadingCards, Select } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import type { AgentPreferenceRecord } from '@/lib/types';

export default function AgentSettingsPage() {
  const { showToast } = useToast();
  const [prefs, setPrefs] = useState<AgentPreferenceRecord | null>(null);
  const [diag, setDiag] = useState<{
    localAgent?: { reachable: boolean; freefallInstalled: boolean };
    freefall?: { windowsPreviewNote: string };
    leadsense?: { configured: boolean; reachable: boolean; statusNote: string };
  } | null>(null);
  const [modelReady, setModelReady] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => fetch('/api/wake', {signal: controller.signal})
      .then(res => res.ok ? res.json() : null)
      .then(data => setModelReady(Boolean(data?.localAgent?.wakeModelReady)))
      .catch(() => { if (!controller.signal.aborted) setModelReady(false); });
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => { controller.abort(); clearInterval(timer); };
  }, []);
  const [testTranscript, setTestTranscript] = useState('ARC arise');
  const [testResult, setTestResult] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch('/api/agent/preferences')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json) return;
        setPrefs(json.preferences);
        setDiag(json.diagnostics);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prefs) return;
    const res = await fetch('/api/agent/preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        wake_enabled: prefs.wake_enabled,
        wake_engine: prefs.wake_engine,
        wake_phrases: prefs.wake_phrases,
        wake_sensitivity: prefs.wake_sensitivity,
        wake_hotkey: prefs.wake_hotkey,
        standby_timeout_seconds: prefs.standby_timeout_seconds,
        launch_on_startup: prefs.launch_on_startup,
        orb_preferences: prefs.orb_preferences,
        allowed_directories: prefs.allowed_directories,
        max_actions_per_task: prefs.max_actions_per_task,
        task_timeout_seconds: prefs.task_timeout_seconds,
        leadsense_base_url: prefs.leadsense_base_url,
      }),
    });
    if (res.ok) {
      const sync = await fetch('/api/wake', {method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({action:'sync_local'})}).catch(() => null);
      showToast(sync?.ok ? {title:'Agent settings saved.', tone:'green'} : {title:'Settings saved. Wake settings could not reach the paired agent.', tone:'red'});
    }
    else showToast({ title: 'Failed to save agent settings.', tone: 'red' });
  };

  const runPhraseTest = async () => {
    const res = await fetch('/api/wake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'test_phrase', transcript: testTranscript }),
    });
    if (res.ok) {
      const j = await res.json();
      setTestResult(
        j.wakeMatched
          ? `Wake Matched: "${j.matchedWakePhrase}"`
          : j.sleepMatched
            ? `Sleep Matched: "${j.matchedSleepPhrase}"`
            : 'No wake or sleep phrase matched (ignored in standby).'
      );
    }
  };

  if (loading || !prefs) return <LoadingCards count={3} />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
          <Sliders className="h-5 w-5 text-[#FF6D1F]" />
          Agent, Wake Word, Orb & LeadSense Settings
        </h1>
        <p className="text-xs text-[var(--arc-text-muted)]">
          Configure local Windows wake-word privacy, global hotkey fallback, floating orb behavior, ARC Guard limits, and LeadSense API URL.
        </p>
      </div>

      <Card className="flex flex-wrap gap-2">
        <Badge tone={diag?.localAgent?.reachable ? 'green' : 'amber'}>
          Windows Local Agent: {diag?.localAgent?.reachable ? 'Online (127.0.0.1)' : 'Offline'}
        </Badge>
        <Badge tone={diag?.localAgent?.freefallInstalled ? 'green' : 'neutral'}>
          Freefall MCP: {diag?.localAgent?.freefallInstalled ? 'Installed' : 'Not Installed'}
        </Badge>
        <Badge tone={diag?.leadsense?.reachable ? 'green' : 'neutral'}>
          LeadSense: {diag?.leadsense?.statusNote || 'Unconfigured'}
        </Badge>
      </Card>

      <form onSubmit={save} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold flex items-center gap-1.5">
            <Mic className="h-4 w-4 text-[#FF6D1F]" /> Wake Word & Companion
          </h2>
          <p className="text-xs">{modelReady ? 'Wake microphone ready. Test the installed phrase aloud.' : 'Model-based wake unavailable. Use Ctrl+Shift+A or the companion tray.'}</p>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={prefs.wake_enabled}
              onChange={(e) => setPrefs({ ...prefs, wake_enabled: e.target.checked })}
            />
            Enable local standby wake detection (off by default for privacy)
          </label>
          <div>
            <label className="text-xs text-[var(--arc-text-muted)] block mb-1">Wake Engine</label>
            <Select
              value={prefs.wake_engine}
              onChange={(e) =>
                setPrefs({ ...prefs, wake_engine: e.target.value as AgentPreferenceRecord['wake_engine'] })
              }
            >
              <option value="hotkey">Global Hotkey Fallback (Offline)</option>
              <option value="openwakeword">openWakeWord (Local ONNX)</option>
              <option value="porcupine">Picovoice Porcupine</option>
              <option value="disabled">Disabled</option>
            </Select>
          </div>
          <div>
            <label className="text-xs text-[var(--arc-text-muted)] block mb-1">Global Hotkey</label>
            <Input
              value={prefs.wake_hotkey}
              onChange={(e) => setPrefs({ ...prefs, wake_hotkey: e.target.value })}
            />
          </div>
          <div>
            <label className="text-xs text-[var(--arc-text-muted)] block mb-1">Standby Timeout (seconds)</label>
            <Input
              type="number"
              min={10}
              max={300}
              value={prefs.standby_timeout_seconds}
              onChange={(e) =>
                setPrefs({ ...prefs, standby_timeout_seconds: Number(e.target.value) || 30 })
              }
            />
          </div>
          <div>
            <label className="text-xs text-[var(--arc-text-muted)] block mb-1">Orb Screen Corner</label>
            <Select
              value={prefs.orb_preferences.position}
              onChange={(e) =>
                setPrefs({
                  ...prefs,
                  orb_preferences: {
                    ...prefs.orb_preferences,
                    position: e.target.value as AgentPreferenceRecord['orb_preferences']['position'],
                  },
                })
              }
            >
              <option value="bottom-right">Bottom Right</option>
              <option value="bottom-left">Bottom Left</option>
              <option value="top-right">Top Right</option>
              <option value="top-left">Top Left</option>
            </Select>
          </div>
        </Card>

        <Card className="space-y-3">
          <h2 className="text-sm font-semibold flex items-center gap-1.5">
            <Shield className="h-4 w-4 text-[#FF6D1F]" /> ARC Guard & LeadSense
          </h2>
          <div>
            <label className="text-xs text-[var(--arc-text-muted)] block mb-1">Allowed Directories (comma-separated)</label>
            <Input
              value={prefs.allowed_directories.join(', ')}
              onChange={(e) =>
                setPrefs({
                  ...prefs,
                  allowed_directories: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                })
              }
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-[var(--arc-text-muted)] block mb-1">Max Actions / Task</label>
              <Input
                type="number"
                min={1}
                max={100}
                value={prefs.max_actions_per_task}
                onChange={(e) => setPrefs({ ...prefs, max_actions_per_task: Number(e.target.value) || 20 })}
              />
            </div>
            <div>
              <label className="text-xs text-[var(--arc-text-muted)] block mb-1">Timeout (seconds)</label>
              <Input
                type="number"
                min={10}
                max={900}
                value={prefs.task_timeout_seconds}
                onChange={(e) => setPrefs({ ...prefs, task_timeout_seconds: Number(e.target.value) || 120 })}
              />
            </div>
          </div>
          <div>
            <label className="text-xs text-[var(--arc-text-muted)] block mb-1">LeadSense API URL</label>
            <Input
              value={prefs.leadsense_base_url}
              onChange={(e) => setPrefs({ ...prefs, leadsense_base_url: e.target.value })}
              placeholder="http://127.0.0.1:3001"
            />
          </div>
          <Button type="submit">Save Agent & Guard Configuration</Button>
        </Card>
      </form>

      <Card className="space-y-2">
        <h2 className="text-sm font-semibold">Wake / Sleep Phrase Verification</h2>
        <div className="flex gap-2">
          <Input value={testTranscript} onChange={(e) => setTestTranscript(e.target.value)} />
          <Button type="button" variant="secondary" onClick={() => void runPhraseTest()}>Test Phrase</Button>
        </div>
        {testResult ? <p className="text-xs text-[#FF6D1F]">{testResult}</p> : null}
      </Card>
    </div>
  );
}
