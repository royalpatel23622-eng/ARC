export interface MicrophoneStatus {
  permissionGranted: boolean;
  monitoringStandby: boolean;
  recordingCommand: boolean;
  selectedDeviceId: string;
  cloudStreamingActive: false;
  persistingRawAudio: false;
}

export class MicrophoneManager {
  private status: MicrophoneStatus = {
    permissionGranted: false,
    monitoringStandby: false,
    recordingCommand: false,
    selectedDeviceId: 'default',
    cloudStreamingActive: false,
    persistingRawAudio: false,
  };

  getStatus(): MicrophoneStatus {
    return { ...this.status };
  }

  setPermission(granted: boolean): MicrophoneStatus {
    this.status.permissionGranted = granted;
    if (!granted) {
      this.status.monitoringStandby = false;
      this.status.recordingCommand = false;
    }
    return this.getStatus();
  }

  setDevice(deviceId: string): MicrophoneStatus {
    this.status.selectedDeviceId = deviceId || 'default';
    return this.getStatus();
  }

  setStandbyMonitoring(active: boolean): MicrophoneStatus {
    if (active && !this.status.permissionGranted) {
      throw new Error('Microphone permission must be explicitly granted before standby monitoring.');
    }
    this.status.monitoringStandby = active;
    return this.getStatus();
  }

  beginCommandCapture(): MicrophoneStatus {
    if (!this.status.permissionGranted) {
      throw new Error('Microphone permission denied.');
    }
    this.status.recordingCommand = true;
    return this.getStatus();
  }

  stopCommandCapture(): MicrophoneStatus {
    this.status.recordingCommand = false;
    return this.getStatus();
  }
}
