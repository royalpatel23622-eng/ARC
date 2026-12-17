import type { ArcOrbState } from '@/presence/orb-state';

export interface OverlayWindowState {
  visible: boolean;
  expanded: boolean;
  orbState: ArcOrbState;
  greeting: string;
  detailText: string;
  pendingApprovalTitle: string | null;
  errorMessage: string | null;
}

export class OverlayController {
  private state: OverlayWindowState = {
    visible: false,
    expanded: false,
    orbState: 'sleeping',
    greeting: '',
    detailText: '',
    pendingApprovalTitle: null,
    errorMessage: null,
  };

  getState(): OverlayWindowState {
    return { ...this.state };
  }

  wake(greeting = "I'm awake. What should I do?"): OverlayWindowState {
    this.state = {
      visible: true,
      expanded: false,
      orbState: 'waking',
      greeting,
      detailText: 'Speak or type your command.',
      pendingApprovalTitle: null,
      errorMessage: null,
    };
    return this.getState();
  }

  setOrbState(orbState: ArcOrbState, detailText?: string): OverlayWindowState {
    this.state = {
      ...this.state,
      visible: orbState !== 'sleeping',
      orbState,
      detailText: detailText ?? this.state.detailText,
      ...(orbState !== 'error' ? { errorMessage: null } : {}),
    };
    return this.getState();
  }

  showApproval(title: string, summary: string): OverlayWindowState {
    this.state = {
      ...this.state,
      visible: true,
      expanded: true,
      orbState: 'awaiting_approval',
      pendingApprovalTitle: title,
      detailText: summary,
    };
    return this.getState();
  }

  showError(message: string): OverlayWindowState {
    this.state = {
      ...this.state,
      visible: true,
      orbState: 'error',
      errorMessage: message,
      detailText: message,
    };
    return this.getState();
  }

  dismissEscape(): OverlayWindowState {
    this.state = {
      ...this.state,
      visible: false,
      expanded: false,
      orbState: 'sleeping',
      pendingApprovalTitle: null,
    };
    return this.getState();
  }
}
