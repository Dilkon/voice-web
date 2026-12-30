import type { OcrLang } from './pipeline/textCleaner';
import type { VoiceLang } from './tts/system';

export interface Settings {
  zoneTop: number;
  zoneBottom: number;
  speechRate: number;
  ocrLang: OcrLang;
  voiceLang: VoiceLang;
  zoom: number;
  cameraId: string;
  ttsVoice: string;
  useAzure: boolean;
  azureKey: string;
  azureRegion: string;
  azureVoiceRu: string;
  azureVoiceUk: string;
  debug: boolean;
}

const num = (k: string, d: number) => { const v = parseFloat(localStorage.getItem(k) ?? ''); return Number.isFinite(v) ? v : d; };
const str = (k: string, d: string) => localStorage.getItem(k) ?? d;

export function loadSettings(): Settings {
  const azureKey = str('azure_key', '');
  const ocr = str('ocr_lang', 'rus');
  const voice = str('voice_lang', 'ru');
  return {
    zoneTop: num('zone_top', 0.70),
    zoneBottom: num('zone_bottom', 0.95),
    speechRate: num('speech_rate', 1.3),
    ocrLang: (['rus', 'ukr', 'eng'].includes(ocr) ? ocr : 'rus') as OcrLang,
    voiceLang: (voice === 'uk' ? 'uk' : 'ru'),
    zoom: num('zoom', 1),
    cameraId: str('camera_id', ''),
    ttsVoice: str('tts_voice', ''),
    useAzure: localStorage.getItem('use_azure') != null ? localStorage.getItem('use_azure') === 'true' : azureKey !== '',
    azureKey,
    azureRegion: str('azure_region', 'westeurope'),
    azureVoiceRu: str('azure_voice_ru', ''),
    azureVoiceUk: str('azure_voice_uk', ''),
    debug: localStorage.getItem('debug') === 'true',
  };
}

const KEYS: Record<keyof Settings, string> = {
  zoneTop: 'zone_top', zoneBottom: 'zone_bottom', speechRate: 'speech_rate', ocrLang: 'ocr_lang',
  voiceLang: 'voice_lang', zoom: 'zoom', cameraId: 'camera_id', ttsVoice: 'tts_voice', useAzure: 'use_azure', azureKey: 'azure_key',
  azureRegion: 'azure_region', azureVoiceRu: 'azure_voice_ru', azureVoiceUk: 'azure_voice_uk', debug: 'debug',
};

export function saveSetting<K extends keyof Settings>(s: Settings, k: K, v: Settings[K]) {
  s[k] = v;
  localStorage.setItem(KEYS[k], String(v));
}
