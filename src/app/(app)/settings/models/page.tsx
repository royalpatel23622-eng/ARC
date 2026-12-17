'use client';

import React, { useEffect, useState } from 'react';
import { Cpu } from 'lucide-react';
import { Badge, Button, Card, LoadingCards, Select } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';

interface ProviderStatus {
  provider: string;
  displayName: string;
  isLocal: boolean;
  configured: boolean;
  healthy: boolean;
  statusNote: string;
  defaultModel: string;
}

interface RegisteredModel {
  id: string;
  provider: string;
  displayName: string;
  capabilities: string[];
  latencyTier: string;
  costTier: string;
  isLocal: boolean;
}

export default function ModelSettingsPage() {
  const { showToast } = useToast();
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [registry, setRegistry] = useState<RegisteredModel[]>([]);
  const [defaultProvider, setDefaultProvider] = useState('groq');
  const [privacyMode, setPrivacyMode] = useState('hybrid');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch('/api/models')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json) return;
        setProviders(json.providers || []);
        setRegistry(json.registry || []);
        setDefaultProvider(json.preferences?.default_provider || 'groq');
        setPrivacyMode(json.preferences?.privacy_mode || 'hybrid');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const save = async () => {
    const res = await fetch('/api/models', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ default_provider: defaultProvider, privacy_mode: privacyMode }),
    });
    if (res.ok) showToast({ title: 'Model routing preferences saved.', tone: 'green' });
    else showToast({ title: 'Failed to save model routing preferences.', tone: 'red' });
  };

  if (loading) return <LoadingCards count={3} />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
          <Cpu className="h-5 w-5 text-[#FF6D1F]" />
          Model Providers & Intelligence Router
        </h1>
        <p className="text-xs text-[var(--arc-text-muted)]">
          Multi-provider routing across Groq, OpenAI, Anthropic, Gemini, Ollama, and local OpenAI-compatible servers. Keys live exclusively in server env vars.
        </p>
      </div>

      <Card className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
        <div>
          <label className="text-xs text-[var(--arc-text-muted)] block mb-1">Default Provider</label>
          <Select value={defaultProvider} onChange={(e) => setDefaultProvider(e.target.value)}>
            {providers.map((p) => (
              <option key={p.provider} value={p.provider}>{p.displayName}</option>
            ))}
          </Select>
        </div>
        <div>
          <label className="text-xs text-[var(--arc-text-muted)] block mb-1">Privacy Routing Mode</label>
          <Select value={privacyMode} onChange={(e) => setPrivacyMode(e.target.value)}>
            <option value="hybrid">Hybrid (Cloud + Local Fallback)</option>
            <option value="local_only">Local Only (Ollama / Loopback)</option>
            <option value="cloud_preferred">Cloud Preferred</option>
          </Select>
        </div>
        <Button onClick={() => void save()}>Save Routing Policy</Button>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {providers.map((p) => (
          <Card key={p.provider} className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">{p.displayName}</span>
              <Badge tone={p.healthy ? 'green' : p.configured ? 'amber' : 'neutral'}>
                {p.healthy ? 'Ready' : p.configured ? 'Configured' : 'Not Set'}
              </Badge>
            </div>
            <p className="text-[11px] text-[var(--arc-text-muted)]">{p.statusNote}</p>
            <p className="text-[11px] font-mono">Default: {p.defaultModel}</p>
          </Card>
        ))}
      </div>

      <Card className="space-y-2">
        <h2 className="text-sm font-semibold">Model Capability Registry</h2>
        <div className="space-y-1.5">
          {registry.map((m) => (
            <div key={`${m.provider}:${m.id}`} className="flex flex-wrap items-center justify-between gap-2 text-xs border border-[var(--arc-border)] rounded px-3 py-2">
              <div>
                <span className="font-semibold">{m.displayName}</span>
                <span className="ml-2 font-mono text-[11px] text-[var(--arc-text-muted)]">{m.id}</span>
              </div>
              <div className="flex gap-1.5">
                {m.capabilities.map((c) => <Badge key={c} tone="neutral">{c}</Badge>)}
                <Badge tone={m.isLocal ? 'green' : 'amber'}>{m.costTier}</Badge>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
