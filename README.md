# Voice (веб-версия)

Озвучка субтитров с экрана телевизора: камера iPhone → OCR (PaddleOCR в браузере) → голос.
**Открыть: https://dilkon.github.io/voice-web/** (обновляется автоматически при каждом push в main).

Веб-порт Android-приложения из `../AndroidStuio/Voice` по спецификации `HANDOFF.md`.

## Запуск для разработки (iPhone в той же Wi-Fi сети)

```
npm install
npm run dev
```

Vite покажет адрес вида `https://192.168.x.x:5173`. Открыть его в Safari на iPhone →
«Подробнее» → «Посетить веб-сайт» (сертификат самоподписанный) → разрешить камеру.
С самоподписанным сертификатом не работает офлайн-кэш (Service Worker), остальное работает.

## Постоянная установка (PWA, офлайн)

```
npm run build
```

Папку `dist/` выложить на любой статический HTTPS-хостинг (GitHub Pages, Netlify, Cloudflare Pages —
пути относительные, подпапка тоже подходит). В Safari: «Поделиться» → «На экран „Домой“».
Модели и словари (~15 МБ) кэшируются после первого запуска.

## Проверки

- `npm test` — эталонные тесты из HANDOFF §12 (TextCleaner, LineTracker, PhraseJoiner, Characters,
  Lexicon на реальных словарях) + обрезка тишины/SSML Azure.
- `npm run e2e` — сквозной прогон в headless Chrome: поддельная камера с субтитрами → OCR → речь.
  Путь к Chrome задаётся переменной `CHROME`. `DEBUG=1` печатает вывод OCR каждую секунду,
  `AZURE_BAD=1` проверяет ошибку ключа Azure и переход на системный голос.

## Устройство

| Файл | Что делает |
|---|---|
| `src/app.ts` | главный цикл (§5): подпись полосы, пропуск неизменных кадров, воркеры, устаревшие результаты |
| `src/ocr/ocr.worker.ts`, `detect.ts` | PaddleOCR PP-OCRv5 (det + eslav rec) на onnxruntime-web (WASM) |
| `src/ocr/pool.ts` | 2 воркера на iPhone, до 3 на других устройствах |
| `src/pipeline/*` | TextCleaner, Lexicon, LineTracker, PhraseJoiner, Characters — порт 1:1 с Kotlin |
| `src/tts/system.ts` | Web Speech API |
| `src/tts/azure.ts` | Azure TTS: потоковый PCM → Web Audio, обрезка тишины, ускорение, фолбек |
| `src/main.ts`, `styles.css` | интерфейс (портрет/альбом, рамка зоны, настройки, отладка) |
| `public/models`, `public/lexicon` | модели и словари из Android-проекта |

## Отличия от Android-версии

- Tesseract не перенесён (Paddle точнее; HANDOFF §7.3 разрешает).
- Фокуса в точку нет: Safari не даёт такого API. Зум — только если камера его поддерживает.
- Ускорение Azure, чтобы догнать субтитры, задаётся через `prosody rate` в момент запроса
  (Web Audio `playbackRate` менял бы высоту голоса), с той же формулой `catchUpSpeed`.
- Ключ Azure вводится в настройках и хранится только в `localStorage` этого устройства.
- Режим «Отладка» в настройках: полоса, рамки найденных строк и сырой текст OCR.
