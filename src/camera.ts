export interface ZoomCaps { min: number; max: number; step: number }
export interface CameraInfo { id: string; label: string }

type ZoomCapabilities = MediaTrackCapabilities & { zoom?: { min: number; max: number; step?: number } };

/** Камера → <video>. По умолчанию задняя; можно выбрать конкретную (на телефонах их несколько). */
export class Camera {
  stream: MediaStream | null = null;
  track: MediaStreamTrack | null = null;
  zoomCaps: ZoomCaps | null = null;
  cameras: CameraInfo[] = [];
  deviceId = '';

  constructor(public video: HTMLVideoElement) {}

  async start(deviceId = ''): Promise<void> {
    this.stop();
    const base: MediaTrackConstraints = {
      width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 },
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }),
    };
    // Chrome даёт управлять зумом, только если попросить его явно (zoom: true).
    const attempts: MediaTrackConstraints[] = [{ ...base, zoom: true } as MediaTrackConstraints, base];
    if (deviceId) attempts.push({ facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } });
    let lastError: unknown = null;
    for (const video of attempts) {
      try { this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video }); break; }
      catch (e) {
        lastError = e;
        if ((e as Error)?.name === 'NotAllowedError') throw e; // нет разрешения — не перебираем
      }
    }
    if (!this.stream) throw lastError;
    this.track = this.stream.getVideoTracks()[0] ?? null;
    this.deviceId = this.track?.getSettings?.().deviceId ?? '';
    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();

    this.zoomCaps = null;
    try {
      const caps = this.track?.getCapabilities?.() as ZoomCapabilities | undefined;
      if (caps?.zoom && caps.zoom.max > caps.zoom.min) {
        this.zoomCaps = { min: caps.zoom.min, max: Math.min(caps.zoom.max, 10), step: caps.zoom.step || 0.1 };
      }
    } catch { /* нет getCapabilities */ }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const video = devices.filter(d => d.kind === 'videoinput' && d.deviceId);
      const kinds = video.map((d, i) => cameraLabel(d.label, i));
      // Одинаковые названия нумеруем: «Задняя 1», «Задняя 2».
      this.cameras = video.map((d, i) => {
        const k = kinds[i];
        const same = kinds.filter(x => x === k).length;
        const n = kinds.slice(0, i + 1).filter(x => x === k).length;
        return { id: d.deviceId, label: same > 1 ? `${k} ${n}` : k };
      });
    } catch { this.cameras = []; }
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

/** Короткое имя камеры для кнопки: «Задняя», «Широкая», «Фронт» или исходное имя. */
function cameraLabel(label: string, i: number): string {
  const l = label.toLowerCase();
  if (/back|rear|environment|задн|тыл/.test(l)) {
    if (/ultra|wide|широк/.test(l)) return 'Широкая';
    if (/tele/.test(l)) return 'Телевик';
    return 'Задняя';
  }
  if (/front|user|фронт|передн/.test(l)) return 'Фронт';
  return label ? (label.length > 18 ? label.slice(0, 17) + '…' : label) : `Камера ${i + 1}`;
}
