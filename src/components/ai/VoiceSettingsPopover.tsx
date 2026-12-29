'use client';

import React, { useEffect, useRef } from 'react';
import {
  Pause,
  Play,
  Radio,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { BrowserSpeechSetting } from '@/components/BrowserSpeechSetting';
import { cn } from '@/components/ui/Primitives';

interface VoiceSettingsPopoverProps {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  speechSupported: boolean;
  sending: boolean;
  wakeOwner: string;
  wakeLabel: string;
  onToggleWake: () => void;
  hindi: boolean;
  cloudSpeech: boolean;
  onChangeLanguage: (val: 'en' | 'hi' | 'groq') => void;
  continuousMode: boolean;
  consoleState: string;
  onToggleContinuous: () => void;
  onPauseContinuous: () => void;
  onResumeContinuous: () => void;
  voiceSpeakEnabled: boolean;
  onToggleReadback: () => void;
  voices: SpeechSynthesisVoice[];
  voiceURI: string;
  onChangeVoiceURI: (uri: string) => void;
  speed: number;
  onChangeSpeed: (next: number) => void;
}

export function VoiceSettingsPopover({
  open,
  onToggle,
  onClose,
  speechSupported,
  sending,
  wakeOwner,
  wakeLabel,
  onToggleWake,
  hindi,
  cloudSpeech,
  onChangeLanguage,
  continuousMode,
  consoleState,
  onToggleContinuous,
  onPauseContinuous,
  onResumeContinuous,
  voiceSpeakEnabled,
  onToggleReadback,
  voices,
  voiceURI,
  onChangeVoiceURI,
  speed,
  onChangeSpeed,
}: VoiceSettingsPopoverProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const langValue = cloudSpeech ? 'groq' : hindi ? 'hi' : 'en';
  const hasActiveVoice = Boolean(wakeOwner) || continuousMode;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-label="Voice settings"
        title="Voice settings"
        className={cn(
          'flex h-10 w-10 items-center justify-center rounded-full border transition-colors cursor-pointer',
          open || hasActiveVoice
            ? 'border-[var(--arc-accent)]/60 bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
            : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)] hover:border-[var(--arc-border-strong)] hover:text-[var(--arc-text)]'
        )}
      >
        <SlidersHorizontal className="h-4 w-4" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Voice settings"
          className="arc-voice-settings-dialog absolute bottom-12 right-0 sm:left-auto sm:right-0 z-50 w-[min(23.5rem,calc(100vw-2rem))] max-h-[min(36rem,78dvh)] overflow-y-auto rounded-2xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] p-3 text-[var(--arc-text)] shadow-2xl space-y-2"
        >
          <div className="flex items-center justify-between border-b border-[var(--arc-border)] pb-1.5">
            <div>
              <h2 className="text-sm font-semibold">Voice settings</h2>
              <p className="text-[11px] text-[var(--arc-text-muted)]">
                Wake phrase, language, readback &amp; privacy
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close voice settings"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--arc-text-muted)] hover:bg-[var(--arc-surface-elevated)] hover:text-[var(--arc-text)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Language */}
          <div className="space-y-1">
            <label htmlFor="arc-voice-lang" className="block text-[11px] font-medium text-[var(--arc-text-secondary)]">
              Wake command language
            </label>
            <select
              id="arc-voice-lang"
              disabled={Boolean(wakeOwner)}
              value={langValue}
              onChange={(e) => onChangeLanguage(e.target.value as 'en' | 'hi' | 'groq')}
              className="w-full rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2 text-xs text-[var(--arc-text)] focus:border-[var(--arc-accent)] focus:outline-none disabled:opacity-50"
            >
              <option value="en">English</option>
              <option value="hi">Hindi / Hinglish · experimental</option>
              <option value="groq">Send command audio to Groq · multilingual</option>
            </select>
          </div>

          {/* Wake phrase */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2.5">
            <div className="min-w-0">
              <div className="text-xs font-medium">Wake phrase (&ldquo;ARC arise&rdquo;)</div>
              <div className="text-[10px] text-[var(--arc-text-muted)]">
                {wakeOwner ? `Active · ${wakeLabel}` : 'Recognition runs locally'}
              </div>
            </div>
            <button
              type="button"
              aria-pressed={Boolean(wakeOwner)}
              disabled={continuousMode}
              onClick={onToggleWake}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40',
                wakeOwner
                  ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                  : 'border-[var(--arc-border-strong)] bg-[var(--arc-surface)] text-[var(--arc-text)] hover:border-[var(--arc-accent)]'
              )}
            >
              {wakeOwner ? 'Stop mic' : 'Enable'}
            </button>
          </div>

          {/* Continuous mode */}
          {speechSupported && (
            <div className="space-y-2 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <Radio className="h-3.5 w-3.5 text-[var(--arc-accent-text)]" />
                    Continuous mode
                  </div>
                  <div className="text-[10px] text-[var(--arc-text-muted)]">
                    Auto-pauses after 3 min silence
                  </div>
                </div>
                <button
                  type="button"
                  disabled={sending || Boolean(wakeOwner)}
                  aria-pressed={continuousMode}
                  onClick={onToggleContinuous}
                  className={cn(
                    'shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40',
                    continuousMode
                      ? 'border-[var(--arc-accent)] bg-[var(--arc-accent-soft)] text-[var(--arc-accent-text)]'
                      : 'border-[var(--arc-border-strong)] bg-[var(--arc-surface)] text-[var(--arc-text)] hover:border-[var(--arc-accent)]'
                  )}
                >
                  {continuousMode ? 'On' : 'Off'}
                </button>
              </div>
              {continuousMode && (
                consoleState === 'paused' ||
                consoleState === 'paused_inactivity' ||
                consoleState === 'error' ? (
                  <button
                    type="button"
                    onClick={onResumeContinuous}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--arc-success)]/50 bg-[var(--arc-success-soft)] px-3 py-1.5 text-[11px] font-semibold text-[var(--arc-success)] cursor-pointer"
                  >
                    <Play className="h-3 w-3" /> Resume Listening
                  </button>
                ) : (
                  consoleState === 'listening' && (
                    <button
                      type="button"
                      onClick={onPauseContinuous}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--arc-warning)]/50 bg-[var(--arc-warning-soft)] px-3 py-1.5 text-[11px] font-semibold text-[var(--arc-warning)] cursor-pointer"
                    >
                      <Pause className="h-3 w-3" /> Pause Voice
                    </button>
                  )
                )
              )}
            </div>
          )}

          {/* Readback + Voice + Speed */}
          <div className="space-y-2.5 rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium">
                {voiceSpeakEnabled ? (
                  <Volume2 className="h-3.5 w-3.5 text-[var(--arc-success)]" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5 text-[var(--arc-text-muted)]" />
                )}
                Spoken readback
              </div>
              <button
                type="button"
                aria-pressed={voiceSpeakEnabled}
                onClick={onToggleReadback}
                className={cn(
                  'rounded-full border px-3 py-1 text-[11px] font-semibold cursor-pointer transition-colors',
                  voiceSpeakEnabled
                    ? 'border-[var(--arc-success)]/55 bg-[var(--arc-success-soft)] text-[var(--arc-success)]'
                    : 'border-[var(--arc-border-strong)] bg-[var(--arc-surface)] text-[var(--arc-text-muted)]'
                )}
              >
                {voiceSpeakEnabled ? 'On' : 'Off'}
              </button>
            </div>

            {voiceSpeakEnabled && (
              <>
                {voices.length > 0 && (
                  <div className="space-y-1">
                    <label htmlFor="arc-local-voice" className="block text-[10px] text-[var(--arc-text-muted)]">
                      Voice
                    </label>
                    <select
                      id="arc-local-voice"
                      value={voiceURI}
                      onChange={(e) => onChangeVoiceURI(e.target.value)}
                      className="w-full rounded-lg border border-[var(--arc-border)] bg-[var(--arc-surface)] px-2.5 py-1.5 text-xs text-[var(--arc-text)] focus:border-[var(--arc-accent)] focus:outline-none"
                    >
                      <option value="">Kokoro with local fallback</option>
                      {voices.map((v) => (
                        <option key={v.voiceURI} value={v.voiceURI}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-[var(--arc-text-muted)]">
                    <label htmlFor="arc-speech-speed">Speech speed</label>
                    <span className="arc-mono font-medium text-[var(--arc-text-secondary)]">
                      {speed.toFixed(1)}×
                    </span>
                  </div>
                  <input
                    id="arc-speech-speed"
                    type="range"
                    min="0.7"
                    max="1.5"
                    step="0.1"
                    value={speed}
                    onChange={(e) => onChangeSpeed(Number(e.target.value))}
                    className="w-full accent-[var(--arc-accent)] cursor-pointer"
                  />
                </div>
              </>
            )}
          </div>

          {/* Cloud speech toggle with full disclosure text preserved verbatim */}
          <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] px-3 py-2 text-[var(--arc-text-secondary)] [&_input]:mr-1.5 [&_input]:accent-[var(--arc-accent)] [&_span]:mt-0.5 [&_span]:text-[11px] [&_span]:leading-snug [&_span]:text-[var(--arc-text-muted)]">
            <BrowserSpeechSetting />
          </div>
        </div>
      )}
    </div>
  );
}
