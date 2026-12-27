'use client';

import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Headphones,
  Pause,
  Play,
  Square,
} from 'lucide-react';
import { Select, cn } from '@/components/ui/Primitives';

const WAVE_HEIGHTS = [
  24, 42, 68, 36, 82, 54, 96, 48, 72, 34, 88, 60, 44, 78, 52, 92, 64, 38, 76, 46,
  84, 58, 40, 66, 30, 56, 36, 22,
];

/**
 * Compact podcast-style inline briefing player matching the reference desk layout.
 * - Preserves all 6 real briefing chapters and existing voice engine controls.
 * - Waveform animates strictly while `isSpeaking === true` and is explicitly labelled as
 *   a decorative speaking indicator (never fabricates audio duration or fake progress).
 */
export function BriefingPodcastPlayer({
  chapters,
  activeChapterIdx,
  isSpeaking,
  voiceRate,
  rateOptions,
  activeProviderLabel,
  ttsEngineChoice,
  cartesiaConfigured,
  googleCloudConfigured,
  onPlayPause,
  onPrev,
  onNext,
  onStop,
  onSelectChapter,
  onChangeRate,
  onChangeEngine,
}: {
  chapters: Array<{ id: string; label: string }>;
  activeChapterIdx: number;
  isSpeaking: boolean;
  voiceRate: number;
  rateOptions: readonly number[];
  activeProviderLabel: string;
  ttsEngineChoice: 'auto' | 'cartesia' | 'google' | 'browser';
  cartesiaConfigured: boolean;
  googleCloudConfigured: boolean;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onStop: () => void;
  onSelectChapter: (idx: number) => void;
  onChangeRate: (rate: string) => void;
  onChangeEngine: (engine: 'auto' | 'cartesia' | 'google' | 'browser') => void;
}) {
  const safeIdx = Math.max(0, Math.min(activeChapterIdx, Math.max(0, chapters.length - 1)));

  return (
    <section
      role="region"
      aria-label="Briefing audio player"
      className="arc-bento-card p-4 sm:p-5 space-y-3.5"
    >
      {/* Top Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 min-w-0">
          <Headphones className="h-4 w-4 text-[var(--arc-accent-text)] shrink-0" />
          <h3 className="text-sm font-bold text-[var(--arc-text)] truncate">
            Listen to your briefing
          </h3>
        </div>
        <span className="arc-mono rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)]/80 px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--arc-text-secondary)] shrink-0">
          {chapters.length} chapter{chapters.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Play Button + Decorative Speaking Indicator Waveform */}
      <div className="flex items-center gap-3.5">
        <button
          type="button"
          onClick={onPlayPause}
          aria-label={isSpeaking ? 'Pause briefing playback' : 'Play briefing playback'}
          className="arc-spring-btn flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--arc-accent)] text-[#222222] shadow-[0_10px_22px_-8px_rgba(255,109,31,0.82)] cursor-pointer"
        >
          {isSpeaking ? (
            <Pause className="h-5 w-5 fill-current" />
          ) : (
            <Play className="h-5 w-5 fill-current ml-0.5" />
          )}
        </button>

        <div
          className="flex-1 flex items-center justify-between gap-[3px] h-11 min-w-0"
          role="img"
          aria-label={
            isSpeaking
              ? 'Decorative speaking indicator active'
              : 'Decorative speaking indicator idle'
          }
          title={
            isSpeaking
              ? `Speaking (${activeProviderLabel}) — decorative level indicator`
              : 'Press play to hear your briefing'
          }
        >
          {WAVE_HEIGHTS.map((h, i) => (
            <span
              key={i}
              className={cn(
                'flex-1 max-w-[4px] rounded-full transition-all duration-300',
                isSpeaking
                  ? i % 3 === 0
                    ? 'bg-[var(--arc-accent)] arc-wave-bar'
                    : 'bg-[#ffa870] dark:bg-[#ff6d1f]/65 arc-wave-bar'
                  : 'bg-[var(--arc-border-strong)]/45'
              )}
              style={{
                height: isSpeaking ? `${h}%` : `${Math.max(18, Math.round(h * 0.42))}%`,
                animationDelay: isSpeaking ? `${(i % 7) * 90}ms` : undefined,
              }}
            />
          ))}
        </div>
      </div>

      {/* Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            aria-label="Previous chapter"
            disabled={safeIdx <= 0}
            onClick={onPrev}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] text-[var(--arc-text-secondary)] hover:border-[var(--arc-accent)] disabled:opacity-40 cursor-pointer shrink-0"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>

          <Select
            aria-label="Select briefing chapter"
            value={String(safeIdx)}
            onChange={(e) => onSelectChapter(Number(e.target.value))}
            className="h-7 min-h-[28px] w-auto max-w-[138px] rounded-full py-0 pl-2.5 pr-6 text-[11px] font-semibold"
          >
            {chapters.map((ch, idx) => (
              <option key={ch.id} value={String(idx)}>
                {idx + 1}/{chapters.length} · {ch.label}
              </option>
            ))}
          </Select>

          <button
            type="button"
            aria-label="Next chapter"
            disabled={safeIdx >= chapters.length - 1}
            onClick={onNext}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] text-[var(--arc-text-secondary)] hover:border-[var(--arc-accent)] disabled:opacity-40 cursor-pointer shrink-0"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          {isSpeaking && (
            <button
              type="button"
              aria-label="Stop playback"
              onClick={onStop}
              className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--arc-border)] bg-[var(--arc-bg)] text-[var(--arc-danger)] hover:border-[var(--arc-danger)] cursor-pointer shrink-0"
            >
              <Square className="h-3 w-3 fill-current" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Select
            aria-label="Player speed"
            value={String(voiceRate)}
            onChange={(e) => onChangeRate(e.target.value)}
            className="h-7 min-h-[28px] w-[62px] rounded-full py-0 pl-2 pr-5 text-[10.5px] tabular-nums"
          >
            {rateOptions.map((r) => (
              <option key={r} value={String(r)}>
                {r}×
              </option>
            ))}
          </Select>

          {(cartesiaConfigured || googleCloudConfigured) && (
            <Select
              aria-label="Player voice engine"
              value={ttsEngineChoice}
              onChange={(e) =>
                onChangeEngine(e.target.value as 'auto' | 'cartesia' | 'google' | 'browser')
              }
              className="h-7 min-h-[28px] w-auto max-w-[104px] rounded-full py-0 pl-2 pr-5 text-[10.5px] font-medium"
            >
              <option value="auto">Auto</option>
              {cartesiaConfigured && <option value="cartesia">Cartesia</option>}
              {googleCloudConfigured && <option value="google">Kore</option>}
              <option value="browser">Free</option>
            </Select>
          )}
        </div>
      </div>
    </section>
  );
}
