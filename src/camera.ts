export interface ZoomCaps { min: number; max: number; step: number }

/** Задняя камера → <video>. */
export class Camera {
  stream: MediaStream | null = null;
  track: MediaStreamTrack | null = null;
  zoomCaps: ZoomCaps | null = null;

  constructor(public video: HTMLVideoElement) {}

  async start(): Promise<void> {
    this.stop();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
    });
    this.track = this.stream.getVideoTracks()[0] ?? null;
    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();
    this.zoomCaps = null;
    try {
      const caps = this.track?.getCapabilities?.() as (MediaTrackCapabilities & { zoom?: { min: number; max: number; step?: number } }) | undefined;
      if (caps?.zoom && caps.zoom.max > 1) {
        this.zoomCaps = { min: Math.max(1, caps.zoom.min), max: Math.min(caps.zoom.max, 10), step: 0.1 };
      }
    } catch { /* нет getCapabilities */ }
  }

  async setZoom(z: number) {
    if (!this.track || !this.zoomCaps) return;
    const v = Math.min(this.zoomCaps.max, Math.max(this.zoomCaps.min, z));
    try { await this.track.applyConstraints({ advanced: [{ zoom: v } as MediaTrackConstraintSet] }); } catch (e) { console.warn('zoom', e); }
  }

  stop() {
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.track = null;
  }
}
