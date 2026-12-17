export const ARC_ORB_STATES = [
  'sleeping',
  'waking',
  'listening',
  'thinking',
  'executing',
  'awaiting_approval',
  'success',
  'error',
  'muted',
] as const;

export type ArcOrbState = (typeof ARC_ORB_STATES)[number];

export interface OrbVisualSpec {
  state: ArcOrbState;
  label: string;
  leftHue: string;
  rightHue: string;
  ringSpeedSeconds: number;
  glowOpacity: number;
  pulseScale: number;
  visibleInFloatingWindow: boolean;
}

export const ORB_VISUAL_SPECS: Record<ArcOrbState, OrbVisualSpec> = {
  sleeping: {
    state: 'sleeping',
    label: 'Standing by',
    leftHue: '#FF6D1F',
    rightHue: '#22D3EE',
    ringSpeedSeconds: 20,
    glowOpacity: 0.2,
    pulseScale: 0.96,
    visibleInFloatingWindow: false,
  },
  waking: {
    state: 'waking',
    label: 'Waking up...',
    leftHue: '#FF8A2B',
    rightHue: '#38BDF8',
    ringSpeedSeconds: 4.5,
    glowOpacity: 0.95,
    pulseScale: 1.08,
    visibleInFloatingWindow: true,
  },
  listening: {
    state: 'listening',
    label: 'Listening · Speak naturally',
    leftHue: '#FF6D1F',
    rightHue: '#22D3EE',
    ringSpeedSeconds: 6,
    glowOpacity: 0.85,
    pulseScale: 1.04,
    visibleInFloatingWindow: true,
  },
  thinking: {
    state: 'thinking',
    label: 'Thinking...',
    leftHue: '#F59E0B',
    rightHue: '#0EA5E9',
    ringSpeedSeconds: 2.8,
    glowOpacity: 0.8,
    pulseScale: 1.0,
    visibleInFloatingWindow: true,
  },
  executing: {
    state: 'executing',
    label: 'Executing authorized task',
    leftHue: '#FF6D1F',
    rightHue: '#06B6D4',
    ringSpeedSeconds: 1.9,
    glowOpacity: 0.9,
    pulseScale: 1.03,
    visibleInFloatingWindow: true,
  },
  awaiting_approval: {
    state: 'awaiting_approval',
    label: 'Confirmation required',
    leftHue: '#F59E0B',
    rightHue: '#FBBF24',
    ringSpeedSeconds: 5,
    glowOpacity: 0.92,
    pulseScale: 1.05,
    visibleInFloatingWindow: true,
  },
  success: {
    state: 'success',
    label: 'Completed',
    leftHue: '#22D3EE',
    rightHue: '#34D399',
    ringSpeedSeconds: 8,
    glowOpacity: 0.9,
    pulseScale: 1.02,
    visibleInFloatingWindow: true,
  },
  error: {
    state: 'error',
    label: 'Action failed or blocked',
    leftHue: '#EF4444',
    rightHue: '#F97316',
    ringSpeedSeconds: 10,
    glowOpacity: 0.85,
    pulseScale: 1.0,
    visibleInFloatingWindow: true,
  },
  muted: {
    state: 'muted',
    label: 'Microphone monitoring disabled',
    leftHue: '#6B675E',
    rightHue: '#4B5563',
    ringSpeedSeconds: 0,
    glowOpacity: 0.25,
    pulseScale: 0.98,
    visibleInFloatingWindow: true,
  },
};
