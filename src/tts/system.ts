export type VoiceLang = 'ru' | 'uk';

const locale = (l: VoiceLang) => (l === 'uk' ? 'uk-UA' : 'ru-RU');
const quality = (v: SpeechSynthesisVoice) => (/premium/i.test(v.name) ? 0 : /enhanced|улучш|покращ/i.test(v.name) ? 1 : 2);

/** Системный синтез речи (Web Speech API). Фразы встают в очередь браузера, текущая не обрывается. */
export class SystemSpeaker {
  lang: VoiceLang = 'ru';
  rate = 1.3;
  voiceName = '';
  /** Сообщение для статуса (нет голоса языка) или ''. */
  message = '';
  // iOS теряет обработчики, если объект фразы собран сборщиком мусора.
  private alive = new Set<SpeechSynthesisUtterance>();

  constructor(private onSpeechStart: (latencyMs: number) => void, private onChange: () => void) {
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.addEventListener?.('voiceschanged', () => { this.check(); this.onChange(); });
    this.check();
  }

  get supported() { return 'speechSynthesis' in window; }

  /** Голоса языка: сначала Premium/Enhanced, затем локальные, затем по имени. */
  voices(): SpeechSynthesisVoice[] {
    if (!this.supported) return [];
    const pre = this.lang;
    return speechSynthesis.getVoices()
      .filter(v => v.lang.toLowerCase().replace('_', '-').startsWith(pre))
      .sort((a, b) => quality(a) - quality(b) || Number(b.localService) - Number(a.localService) || a.name.localeCompare(b.name));
  }

  voice(): SpeechSynthesisVoice | null {
    const vs = this.voices();
    return vs.find(v => v.name === this.voiceName) ?? vs.find(v => v.localService) ?? vs[0] ?? null;
  }

  check() {
    if (!this.supported) { this.message = 'Синтез речи не поддерживается'; return; }
    // Список голосов на iOS может прийти позже: пустой список ещё не значит «нет голоса».
    const all = speechSynthesis.getVoices();
    this.message = all.length > 0 && this.voices().length === 0 ? `Нет голоса ${locale(this.lang)} в этом движке` : '';
  }

  /** Разблокировка синтеза жестом пользователя (iOS). */
  unlock() {
    if (!this.supported) return;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  }

  /** Озвучить; промис завершается, когда фраза договорена (или не смогла начаться). */
  speak(text: string, firstSeenMs: number): Promise<void> {
    if (!this.supported || !text.trim()) return Promise.resolve();
    return new Promise(resolve => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = locale(this.lang);
      const v = this.voice();
      if (v) u.voice = v;
      u.rate = this.rate;
      const done = () => { this.alive.delete(u); resolve(); };
      u.onstart = () => this.onSpeechStart(Date.now() - firstSeenMs);
      u.onend = done;
      u.onerror = done;
      this.alive.add(u);
      speechSynthesis.speak(u);
    });
  }

  stop() {
    if (!this.supported) return;
    speechSynthesis.cancel();
    this.alive.clear();
  }
}
