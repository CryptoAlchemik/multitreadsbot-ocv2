---
title: Инвентаризация числовых ограничений в src/
type: module
tags: [limits, inventory, proof, telegram, timeouts, audio, numeric]
updated: 2026-12-14
sources: [AGENTS.md, src/book/artifact-render.ts, src/book/artifact-explain.ts, src/telegram/render/chunker.ts, src/book/topic-name.ts, src/bot/telegram-rate-limiter.ts, src/transcribe/audio-chunking.ts, src/stt/google-client.ts, src/transcribe/mcp-media.ts]
---

# Инвентаризация числовых ограничений в src/

Страница перечисляет числовые ограничения (лимиты, таймауты, размеры, TTL, счётчики повторов), найденные в `src/` на `main`. Для каждого указано, есть ли доказательство и почему значение выбрано.

## Правило

Из `AGENTS.md`, раздел «Numeric Limits»: число допускается в коде, тестах и документации только если оно берётся из официального источника (с URL) или из измерения, записанного в commit message или документации. Иначе ограничение удаляется, а не заменяется другим выдуманным числом.

Любое сохраняемое число (с источником или с измерением) должно быть явно согласовано с пользователем до слияния или релиза (правило от 2026-12-04). **Ни одно значение на этой странице не является окончательным, пока пользователь не согласует его.**

## Согласовано оператором (2026-12-04)

Пользователь согласовал список сохраняемых числовых значений на этой странице (действие `keep` и `keep-needs-source`), включая `TELEGRAM_NOT_ACCEPTED_STATUSES = {400, 413, 429}` и параметры тестов 60 с и 300 с. Версия, в которой зафиксировано согласование: 0.68.1.

Построчные действия `remove` в таблицах и разделе «CANDIDATE REMOVE» этим изменением **не выполняются**: для каждой строки нужен отдельный change.

## Согласовано пользователем (2026-12-12)

| # | где (file:line) | значение | что ограничивает | proof | открыт в этой задаче | почему выбрано | действие |
|---|---|---|---|---|---|---|---|
| A1 | src/book/menu.ts:23 (`TRANSLATOR_MODEL_CHOICE_LIMIT`) | 15 кнопок | число кнопок выбора модели переводчика в меню книги | NO URL; Telegram отклоняет слишком длинную reply markup («reply markup is too long»), точный предел не открывался | нет | согласовано пользователем 2026-12-12 («3. 15»), status agreed; порядок отбора: избранные, недавние, каталог, текущая модель; дубликаты убираются | keep (agreed) |

## Ожидают согласования пользователем (translator-provider, 2026-12-13)

| # | где (file:line) | значение | что ограничивает | proof | почему выбрано | статус |
|---|---|---|---|---|---|---|
| T1 | src/book/translate-google.ts (`GOOGLE_TRANSLATE_TIMEOUT_MS`) | 30 000 мс | время ожидания одного запроса к неофициальному веб-эндпоинту Google Translate | NO PROOF: эндпоинт не документирован (undocumented endpoint), официального значения нет | зависший запрос считается неуспехом (fail-closed); число выбрано как рабочее, не из источника | agreed (2026-12-22) |
| T2 | src/book/translate-google.ts | 0 автоматических повторов | число повторов запроса к Google Translate | NO PROOF: эндпоинт не документирован (undocumented endpoint) | повтор не вводится: сбой фрагмента отдаётся в существующий механизм повтора книги, число не изобретается | agreed (2026-12-22) |
| T3 | src/book/translate-google.ts (режим `key`, один `q` на запрос) | 128 строк в `q` (документированный максимум) | число строк в одном запросе Cloud Translation v2 | PROOF-SOURCED: https://cloud.google.com/translate/docs/reference/rest/v2/translate (поле `q`: «The maximum number of strings is 128»); страница открыта в этой задаче | в коде не используется как лимит: отправляется ровно 1 строка за запрос, поэтому предел не достигается; лимит символов на запрос на странице не указан | записано для справки, source official |
| T4 | src/book/running-lines.ts (`RUNNING_LINE_PAGE_FRACTION`) | 0.15 | доля страниц PDF, на которых краевая строка повторяется, чтобы считаться колонтитулом | измерение 2026-12-14 на 3 реальных PDF (wiki/modules/audiobook.md, раздел 8): настоящие колонтитулы 0.19–0.50, прочие краевые повторы не выше 0.10; официального источника нет | значение между 0.10 и 0.19; ложные срабатывания дороже, чем пропуск, поэтому порог не ниже | agreed (2026-12-22) |
| T5 | src/book/running-lines.ts (`RUNNING_LINE_MIN_PAGES`) | 40 страниц | минимум страниц, с которого правило применяется | измерение: наименьшая измеренная книга с колонтитулами имеет 48 страниц; при 40 страницах и доле 0.15 нужно не менее 6 страниц повтора; официального источника нет | в коротких книгах доля слишком груба; книги короче остаются нетронутыми (fail-safe) | agreed (2026-12-22) |
| T6 | src/book/running-lines.ts (`RUNNING_LINE_EDGE_LINES`) | 2 строки сверху и снизу | сколько первых и последних строк страницы проверяются | измерение: при 1 строке BCG теряет 2 из 48 колонтитулов, при 2 и 3 результат тот же для 063cbff0 и d02865cc, 3 захватывает лишние строки BCG (51 против 48); официального источника нет | минимальное значение, покрывающее измеренные колонтитулы; середина страницы не затрагивается | agreed (2026-12-22) |
| T7 | src/book/figure-blocks.ts (`TABLE_BLOCK_MIN_LINES`) | 4 строки подряд | минимум идущих подряд числовых строк страницы, чтобы блок считался таблицей или графиком и вырезался из озвучки | измерение 2026-12-14 на 3 реальных PDF (wiki/modules/audiobook.md, раздел 9): блоки из 4+ строк — BCG 27 блоков / 180 строк, 063cbff0 и d02865cc 0; блоки из 3 строк — ещё 6 в BCG и список «12. Бизнес-девелопмент / 13. …» в двух других при пороге числовой доли 0.5; официального источника нет | 4 — наименьшее значение, при котором в измеренных книгах без графиков удаляется 0 строк; одиночная числовая строка в тексте не затрагивается никогда | agreed (2026-12-22) |
| T8 | src/book/figure-blocks.ts (`TABLE_LINE_NUMERIC_SHARE`) | 0.7 | доля числовых токенов в строке, начиная с которой строка считается числовой | измерение: при 0.5 в 063cbff0 и d02865cc находится по одному блоку из 3 строк нумерованного списка («32. Faster.»); при 0.7 таких блоков 0, в BCG остаётся 33 блока из 3+ строк против 34; официального источника нет | значение выше 0.5 исключает нумерованные списки, где половина токенов — слова; ложное удаление дороже пропуска | agreed (2026-12-22) |
| T9 | src/book/figure-blocks.ts (`FIGURE_BLOCK_TEXT_MAX_CHARS`) | 2000 символов | максимум текста блока в записи таблицы или графика (то, что позже уйдёт в модель) | измерение 2026-12-14 на 3 реальных PDF: записей 25 (все в BCG), длина текста среднее 36, максимум 98, p90 52; официального источника нет | потолок в ~20 раз выше измеренного максимума защищает от огромной таблицы в ещё не измеренной книге и не режет ни одну измеренную запись | agreed (2026-12-22) |
| T10 | src/book/figure-blocks.ts (`FIGURE_BLOCK_NEARBY_MAX_CHARS`) | 2000 символов | максимум текста до блока и максимум текста после блока (каждая сторона отдельно) в записи | измерение 2026-12-14 на тех же PDF: 50 сторон, среднее 498, p50 267, p90 1912, максимум 2103; официального источника нет | 2000 покрывает 90% измеренных сторон целиком; самые длинные абзацы обрезаются с дальнего от блока края | agreed (2026-12-22) |

| T11 | src/book/artifact-render.ts (`ARTIFACT_IMAGE_MAX_EDGE_PX`) | 1568 px | длинная сторона картинки страницы PDF для объяснения графика | PROOF-SOURCED: https://platform.claude.com/docs/en/build-with-claude/vision (standard tier: длинная сторона до 1568 px; больше — API сам уменьшает); открыт в этой задаче | больше пикселей модель не видит; A4 → примерно 1109×1568; страница 6 BCG — 150 760 байт (измерено 2026-12-14) | agreed (2026-12-22) |
| T12 | src/book/artifact-render.ts (`ARTIFACT_JPEG_QUALITY`) | 80 | качество JPEG картинки страницы | измерение 2026-12-14 (спека book-figure-describe): страница 6 BCG при q80 — 56 993 / 107 451 / 174 293 / 295 820 байт для масштаба 1 / 1.5 / 2 / 3; другие значения не измерялись; официального источника нет | единственное измеренное значение; на нём живой прогон прочитал все числа графика | agreed (2026-12-22) |
| T13 | src/book/artifact-render.ts (`ARTIFACT_IMAGE_MAX_BYTES`) | 3 750 000 байт | максимум JPEG страницы; больше — объяснение идёт по тексту | PROOF-SOURCED: та же страница Claude vision: 5 MB base64 на картинку (Amazon Bedrock, самый строгий; API — 10 MB); base64 ×4/3, поэтому 5 000 000 × 3/4; измеренный кандидат 295 820 байт (масштаб 3) и 150 760 (1568 px) | самый строгий документированный предел провайдера, далеко выше измеренного | agreed (2026-12-22) |
| T14 | src/book/artifact-explain.ts (`ARTIFACT_EXPLAIN_TIMEOUT_MS`) | 300 000 мс | ожидание ответа модели на одно объяснение (вместо общего таймаута задач 120 мин) | NO PROOF: значение взято у существующего `CHAPTER_REQUEST_TIMEOUT_MS` (src/book/synthesize.ts); живой прогон 2026-12-14 занял 7 831 мс; официального источника нет | зависший вызов не держит книгу 2 часа; запас ~38× к измеренному | agreed (2026-12-22) |
| T15 | src/book/artifact-explain.ts (`ARTIFACT_EXPLAIN_MAX_SENTENCES`) | 5 предложений | длина объяснения, которую просит промпт | PROOF-SOURCED (часть): подпись аудио в Telegram до 1024 символов (https://core.telegram.org/bots/api#sendaudio); измерение 2026-12-14 на BCG: 702 предложения, среднее 160 символов → 5 ≈ 800; живой ответ — 836 символов | объяснение целиком помещается в подпись; длиннее обрезается с «…» | agreed (2026-12-22) |
| T16 | src/book/artifact-delivery.ts:15 (`TELEGRAM_CAPTION_MAX_CHARS`) | 1024 символа | длина подписи к аудио с объяснением графика | PROOF-SOURCED: https://core.telegram.org/bots/api#sendaudio (caption: 0–1024 characters after entities parsing); подтверждено оператором 2026-12-22 | официальный лимит Telegram; длиннее обрезается с «…» | agreed (2026-12-22) |

Квот Telegram или Google для этой функции в коде нет и не вводилось.

## Легенда статусов

- **PROOF-SOURCED**: указан официальный URL. Колонка «Открыт в этой задаче» показывает, открывал ли я страницу сам. Если «нет», URL не проверялся.
- **PROOF-MEASURED**: в репозитории записано измерение. На `main` таких записей нет.
- **NO PROOF**: доказательства не записано. Это не значит, что значение неверно, только что оно не подтверждено.
- **CANDIDATE REMOVE**: по договорённости удалить, если пользователь не возразит.

Колонка «действие»: `keep` (оставить), `keep-needs-source` (оставить, но нужен источник), `remove` (удалить).

Колонка «где» проверяется `rg` на `main`. Если строки сдвинулись, номер обновлён. Если строки на `main` нет, указано `not found on main (<проверка>)`, строка не удалена.

## PROOF-SOURCED

| # | где (file:line) | значение | что ограничивает | proof | открыт в этой задаче | почему выбрано | действие |
|---|---|---|---|---|---|---|---|
| 1 | src/telegram/render/chunker.ts:6; src/summary/formatter.ts:11; src/bot/commands/goal.ts:28; src/bot/commands/last.ts:24; src/bot/commands/all-books.ts:8 | 4096 символов | длина одного сообщения | https://core.telegram.org/bots/api/methods/sendmessage (text 1-4096 после парсинга entities) | да, 2026-12-04 | официальный лимит Telegram | keep |
| 2 | src/topic/title-constants.ts:1; src/book/topic-name.ts:3 | 128 | длина имени темы | https://core.telegram.org/bots/api/methods/createforumtopic (name 1-128) | да, 2026-12-04 | официальный лимит Telegram | keep |
| 3 | src/book/audio-join.ts:7; src/book/chapter-audio.ts:42 | 50 MiB (50 × 1024 × 1024) | размер аудио для отправки файлом | https://core.telegram.org/bots/api (раздел «Sending files»: 50 MB для файлов, загруженных multipart) | да, 2026-12-04 | официальный лимит Telegram. Порог 50 MB в chapter-audio.ts:42 — без комментария о связи с этим лимитом, нужно сверить | keep |
| 4 | src/bot/telegram-rate-limiter.ts:5; src/book/samples.ts:42 | 1100 мс | интервал между сообщениями в одном чате | https://core.telegram.org/bots/faq (не более одного сообщения в секунду в одном чате) | да, 2026-12-04 | FAQ говорит «avoid more than one per second», число 1100 с запасом это соблюдает. Точное значение 1100 не подтверждено, берётся «больше 1 с» | keep-needs-source (уточнить, что 1100 — выбор запаса над 1 с) |
| 5 | src/book/final-album.ts:53-54 | 10 элементов в батче | размер альбома `sendMediaGroup` | https://core.telegram.org/bots/api/methods/sendmediagroup (media: 2-10 элементов) | да, 2026-12-04 | официальный лимит Telegram. Этой строки не было в исходной инвентаризации, добавлена при проверке | keep |
## PROOF-MEASURED

Записанных измерений для ограничений на `main` нет. Событие 413 на `sendMediaGroup` описано в разделе «Измеренные события», это не ограничение.

## NO PROOF

Для каждой строки «почему выбрано» указан введший коммит (короткий SHA, по `git log -S`) и записанная в нём причина. Если причины в теле коммита нет, написано `reason not recorded`. Колонка «действие» отражает предложение, итоговое решение за пользователем.

| # | где (file:line) | значение | что ограничивает | proof | почему выбрано | действие |
|---|---|---|---|---|---|---|
| 7 | src/topic/title-sync.ts:25-27; src/pinned/manager.ts:62; src/book/samples.ts:100; src/bot/telegram-rate-limiter.ts:381,409 | 3 повтора, 30 с, +100 мс | повтор при 429 (`retry_after`) | NO PROOF на число 3 и 30 с; `retry_after` документирован в https://core.telegram.org/bots/api#making-requests (не открывался отдельно) | reason not recorded (`MAX_RATE_LIMIT_RETRIES` в title-sync.ts, введён отдельным коммитом) | keep-needs-source |
| 8 | src/bot/telegram-rate-limiter.ts:22; src/bot/text-utils.ts (не найден на main: `rg` по `attempt < 3` дал только src/book/text-utils.ts:98) | `MAX_429_RETRIES = 3` | число повторов 429 | NO PROOF | reason not recorded | keep-needs-source |
| 9 | src/transcribe/audio-extraction.ts:4 | 14 MiB | извлечённое аудио для Google | NO PROOF (в google-client.ts:6-7 написано «14 MiB raw ... под лимитом Gemini 20 MB base64 с JSON», ссылки нет) | введён e3130e6 (`feat(transcribe): download large media via MCP`), причина в теле коммита не записана | keep-needs-source |
| 10 | src/transcribe/audio-extraction.ts:7 | 128 MiB | извлечённое аудио для локального STT | NO PROOF (в комментарии: «bounds memory to roughly 512 MiB», измерения нет) | e3130e6, reason not recorded | keep-needs-source (нужно измерение пика RSS) |
| 11 | src/stt/google-client.ts:5 | 600 с | длина аудио для Google STT | NO PROOF (комментария без ссылки нет) | 1dd10c1 `feat(stt): add opt-in Google Gemini speech-to-text provider`, reason not recorded | keep-needs-source |
| 12 | src/transcribe/audio-transcription.ts:52,57,81 (дубль 600) | 600 | дублирует 11 | — | — | remove (импортировать константу) |
| 13 | src/transcribe/audio-chunking.ts:1 | 570 с | длина чанка | NO PROOF; 570 = 600 − 30 не объяснено | 8aa454f `feat(stt): add bounded audio chunk planning`, reason not recorded | keep-needs-source |
| 14 | src/transcribe/audio-chunking.ts:2 | 5 с | перехлёст чанков | NO PROOF | 8aa454f, reason not recorded | keep-needs-source |
| 15 | src/transcribe/audio-chunking.ts:3 | 10000 чанков | верхняя граница числа чанков | NO PROOF | 8aa454f, reason not recorded | remove (заменить проверкой прогресса `endSeconds > startSeconds`) |
| 16 | src/transcribe/audio-transcription.ts:101,107; src/transcribe/audio-chunk-transcription.ts:98 | ffprobe 10000 мс | таймаут ffprobe | NO PROOF | reason not recorded | keep-needs-source |
| 17 | src/transcribe/audio-extraction.ts:8; src/transcribe/audio-chunk-transcription.ts:105 | ffmpeg 5 мин (`5 * 60_000`) | таймаут ffmpeg | NO PROOF | bfd02e6 (`feat(tts): convert synthesized audio ... via ffmpeg`), reason not recorded | keep-needs-source |
| 18 | src/book/audio-join.ts:6 | ffmpeg 120 с | таймаут склейки | NO PROOF | 8faa153 `feat(book): add /whisper_book audiobook flow`, reason not recorded | keep-needs-source |
| 19 | src/book/audio-join.ts:8; src/tts/audio-converter.ts:5 | 500 символов stderr | хвост stderr в ошибке | NO PROOF | reason not recorded | remove (показывать весь stderr) |
| 20 | src/transcribe/mcp-media.ts:31 | 512 MiB | лимит скачивания MCP | NO PROOF; источник — лимит сервера mcp-telegram, в этом репо его нет | e3130e6, reason not recorded | keep-needs-source |
| 21 | src/transcribe/mcp-media.ts:32; src/transcribe/handler.ts:32,35 | 1 GiB | подтверждённый лимит | NO PROOF; должен совпадать с возможностями сервера `LARGE_MEDIA_CAPABILITY.confirmed_large_max_bytes` (src/transcribe/mcp-client.ts:35) | c9bfcde `fix(transcribe): harden large media confirmation flow`, reason not recorded | keep-needs-source |
| 22 | src/transcribe/mcp-media.ts:33,35,36 | опрос 250–5000 мс; дедлайн 10 мин; вызов 30 с | ожидание MCP | NO PROOF | e3130e6, reason not recorded | keep-needs-source |
| 23 | src/transcribe/handler.ts:173 | 60 с | окно подтверждения крупного файла | NO PROOF (продуктовый выбор) | reason not recorded | keep-needs-source |
| 24 | src/transcribe/token-store.ts:3-4 | 200 записей, TTL 24 ч | кэш транскриптов | NO PROOF | d638733 `feat(transcribe): add /transcribe topic`, причина: «in-memory token store ... 24h TTL» без обоснования числа | keep-needs-source |
| 25 | src/transcribe/confirmation-store.ts:6-8 | TTL 15 мин, хранение 24 ч, 500 записей | подтверждения | NO PROOF | 81b623b, reason not recorded | keep-needs-source |
| 26 | src/bot/commands/whisper-model-download.ts:17-18 | опрос 3 с, 30 мин | загрузка модели Whisper | NO PROOF | e1b0244, reason not recorded | keep-needs-source |
| 27 | src/bot/commands/whisper-model-state.ts:6-7 | 5 мин, 30 мин | таймауты ввода | NO PROOF (продуктовый выбор) | bf3bac3, причина в теле коммита не про эти числа | keep-needs-source |
| 28 | src/stt/model.ts:31,42 | 0–1000 мин, по умолчанию 100 | idle-TTL STT | NO PROOF (продуктовый выбор) | bf3bac3: «idle TTL (0-1000 minutes)», число по умолчанию без обоснования | keep-needs-source |
| 29 | src/stt/client.ts:6,46 | 120 с fallback и `duration*2+30` | таймаут STT | NO PROOF | 8094c97 `feat(stt): scale transcription timeout with audio duration`, reason not recorded | remove формулу, оставить одну границу |
| 30 | src/stt/service-client.ts:4 | 10 с | таймаут сервиса STT | NO PROOF | введён 1c00840 (`feat(goal): add /goal command ...`, по `git log -S`), reason not recorded | remove (использовать signal вызывающего) |
| 31 | src/tts/retry-registry.ts:4-7 | 16 KiB, 1 MiB, 100 операций, TTL 15 мин | реестр повторов TTS | NO PROOF | e53f2ea, reason not recorded | keep-needs-source |
| 32 | src/tts/session-state.ts:7 | 300 ответов | ожидающие ответы | NO PROOF | 1b4e4c6, reason not recorded | keep-needs-source |
| 33 | src/tts/session-state.ts:8 | 30 дней | TTL ожидающих ответов | NO PROOF | 6c38aae, reason not recorded | keep-needs-source |
| 34 | src/tts/session-state.ts:9; src/book/progress.ts:11 | 1 с debounce | сохранение состояния | NO PROOF | 1b4e4c6 / 6c38aae, reason not recorded | remove debounce |
| 35 | src/tts/client.ts:17 | 120 с | таймаут TTS | NO PROOF; CHANGELOG 814619c описывает исправление, а не измерение | 814619c `fix(tts): ... raise request timeout`, reason: исправление, не измерение | keep-needs-source |
| 36 | src/tts/piper-service.ts:8-10 | 1 с, 30 с, 250 мс | запуск Piper | NO PROOF | c835735, reason not recorded | keep-needs-source |
| 37 | src/tts/selection.ts:70 | 3 с | проверка выбора | NO PROOF | reason not recorded | keep-needs-source |
| 38 | src/tts/provider-retry.ts:4,9 | `slice(0,120)` | длина фрагмента ошибки | NO PROOF | reason not recorded | remove (regex уже ограничивает вывод) |
| 39 | src/book/types.ts:130-134 | 25k/20k/30k, подблоки 4k/5k, мин. разрез 600 | размер главы и подблоков | NO PROOF на Gemini TTS input limit (заявлено, не проверено) | 4f1526d `chore(book): add parser dependencies and shared types`, reason not recorded | keep-needs-source |
| 40 | src/book/types.ts:136; src/book/chapter-audio.ts:14-15 | 15 симв/с, 1500, 0.6 | оценка длительности, проверка главы | NO PROOF; измерения не записано | 99bd69e `fix(book): persist sub-chunk audio ... validate chapter length`, reason not recorded | keep-needs-source |
| 41 | src/book/synthesize.ts:39,93 | 300 с; backoff 2 с / 5 с; 3 попытки | синтез главы | NO PROOF | 8faa153, reason not recorded | keep-needs-source |
| 42 | src/book/parse/epub.ts:9-10; src/book/parse/fb2.ts:9-10 | 200 MiB, 2000 файлов / 1000 записей | защита от zip-bomb | NO PROOF | 8faa153, reason not recorded | keep-needs-source |
| 43 | src/book/key-pool.ts:7 | 4096 байт | размер файла ключей | NO PROOF | 5507f26, reason not recorded | remove (проверять тип и права файла) |
| 44 | src/book/progress.ts:365 | 30 дней | TTL застоявшейся книги | NO PROOF | 8faa153, reason not recorded | keep-needs-source |
| 45 | src/book/error-format.ts:6 | 300 символов | обрезка деталей ошибки | NO PROOF | bfa9848 `fix(book): show error code and sanitized detail`, reason not recorded | remove (показывать полный текст в пределах 4096) |
| 46 | src/book/progress.ts:400 | `os.tmpdir()` | fallback каталога | не число; tmpfs fallback, см. «Известные риски» | — | не лимит, отмечено для полноты |
| 47 | src/service/manager.ts:18; src/process/manager.ts:142,173,189,201,211; src/service/stack-status.ts:37,77; src/service/stack-services.ts:94,106; src/bot/commands/status.ts:43,77,134 | 5 с, 1 с, 2 с, 7 с, 4 с | ожидание остановки процесса и статусов | NO PROOF | reason not recorded | keep-needs-source |
| 48 | src/utils/bot-version.ts:58; src/app/start-bot-app.ts:32 | 2 с; 5 с | проверка версии; shutdown | NO PROOF | reason not recorded | keep-needs-source |
| 49 | src/server-monitor/index.ts:33; src/server-monitor/failover.ts:22-23; src/server-monitor/runtime.ts:11-13 | 10 с, 20 с, 10 с, 60 с, 12 ч | мониторинг серверов | NO PROOF | ecf6e2c, d03d881, reason not recorded | keep-needs-source |
| 50 | src/orchestrator/manager.ts:51-52,53; src/orchestrator/digest.ts:32 | 10 с, 5 с; 3900 символов; 3500 символов | оркестратор | NO PROOF; 3900 в `MAX_CARD_LENGTH` — не то же, что 3500 в digest | 104e841, reason not recorded | keep-needs-source |
| 51 | src/bot/commands/orchestrator.ts:21 | 1440 мин | максимальный интервал дайджеста | не с официального источника; диапазон 5–1440 в i18n (en.ts:1283, ru.ts:1294) | 104e841 / 9addb0b, reason not recorded | keep-needs-source (продуктовый диапазон) |
| 52 | src/scheduled-task/next-run.ts:4 | `60*24*366*2` минут | горизонт поиска cron | NO PROOF; не покрывает 29 февраля в восьмилетнем цикле: кандидат на ошибку | e3eb4de, reason not recorded | keep-needs-source (проверить как баг) |
| 53 | src/scheduled-task/executor.ts:18,20; src/scheduled-task/runtime.ts:17; src/scheduled-task/session-ignore.ts:7 | 2 с, 500 мс, мин. 5 с, 24 ч | опрос задачи | NO PROOF | e3eb4de, reason not recorded | keep-needs-source |
| 54 | src/config.ts:260-348 | по умолчанию: 10, 1000 мс, 128, 120 мин, 300 с, 3600000 мс, 100 KB | переменные окружения | NO PROOF по каждому | b756940 и др., reason not recorded | keep-needs-source |
| 55 | src/session/cache-manager.ts:29-32; src/session/periods.ts:5 | 60 с, 200, 5 мин | кэш сессий | NO PROOF | 0b0e74a, 28fc917, reason not recorded | keep-needs-source |
| 56 | src/opencode/events.ts:20-23 | 100 мс, 15 с, 1000/2000 | переподключение SSE | NO PROOF | 0096655, 4de987f, c07e21f, reason not recorded | keep-needs-source |
| 57 | src/model/manager.ts:16-17; src/pinned/manager.ts:284 | 10 мин, 10 результатов; debounce 1500 мс | кэш моделей | NO PROOF | e8a67e1, 08d5299, reason not recorded | keep-needs-source |
| 58 | src/pinned/manager.ts:435,450,454 | 200000 токенов | контекст по умолчанию | NO PROOF | reason not recorded | remove (не показывать неизвестный контекст) |
| 59 | src/summary/aggregator.ts:312-313; src/keyboard/manager.ts:21 | 100 мс, 200, 2 с | debounce и история | NO PROOF | d397330, c85d9c1, b756940, reason not recorded | keep-needs-source |
| 60 | src/utils/logger.ts:16-17 | 5 MiB, 5 ротаций | ротация логов | NO PROOF | a08ab7c, reason not recorded | keep-needs-source |
| 61 | src/devops/client.ts:25-28,47 | 30 с, 180 с, 120 с, 600 с; maxBuffer 4 MiB | CLI DevOps | NO PROOF; значение Node по умолчанию (1 MiB) по https://nodejs.org/api/child_process.html не открывалось | e444013, 1dc1d19, fa5efcd, b6946a9, reason not recorded | keep-needs-source |
| 62 | src/git/worktree.ts:7 | 1 MiB | буфер git worktree | Node default | e13bfd5, reason not recorded | remove (явное значение совпадает с Node default) |
| 63 | src/devops/scheduler.ts:149,194; src/devops/model-research-actions.ts:9; src/devops/model-research-actions.ts:145,148; src/devops/triage-actions.ts:233 | TTL 15 мин, 30 мин; busy_timeout 5 с | DevOps SQLite | NO PROOF | reason not recorded | keep-needs-source |
| 64 | src/goal/service.ts:15-16; src/goal/openchamber-client.ts:4-5 | 5000 символов, 500, 10 с, 4–128 | цели | NO PROOF | 1c00840, reason not recorded | keep-needs-source |
| 65 | src/quotas/cliproxy.ts:9-11 | 10 с, 60 с, 80 | квоты | NO PROOF | b6946a9, reason not recorded | keep-needs-source |
| 66 | src/bot/commands/new.ts:60,199,252,279,307; src/project/manager.ts:60 | 2 с, 10 с, 5 с | таймауты команд | NO PROOF | reason not recorded | keep-needs-source |
| 67 | src/bot/commands/tasklist.ts:18; src/transcribe/media-input.ts:17; src/model/types.ts:35-37 | 160, 120, 20/17, 15/12 | обрезка отображения | NO PROOF | reason not recorded | remove (не обрезать, если помещается в Telegram) |
| 68 | src/bot/handlers/question.ts:27,28,34,39 | порог 60; текст 3500; 15 с; 180 с | кнопки вопроса | NO PROOF (продуктовый выбор) | b756940, reason not recorded | keep-needs-source |
| 69 | src/book/text-utils.ts:17,36,47 | 120, 64, 180 | длина имени | NO PROOF; для имени файла вместо 180 использовать NAME_MAX 255 байт (POSIX; не открывалось) | reason not recorded | remove 180 |

## CANDIDATE REMOVE

Удалить, если пользователь не возразит: строки 12, 15, 19, 29, 30, 34, 38, 43, 45, 58, 62, 67, а из строки 69 — только значение 180.

## Измеренные события (не ограничения)

- 413 Request Entity Too Large на `sendMediaGroup` при альбоме ~200 МБ M4A (10 глав, 2026-12-03) привело к удалению выдуманного лимита 45 MB (коммит 3231bcf). На `main` этого коммита нет (`git branch --contains` пуст), поэтому лимит 45 MB в `src` не найден (`rg "45 \* 1024"` пусто), а удаление сейчас не в `main`.
- Таймаут ffmpeg 60 с удалён в adebafb (на `main`).
- Таймаут ffprobe 10 с удалён в 45b9e65. На `main` этого коммита нет, и `ffprobe` с 10000 мс там ещё есть.

## Протокольные значения

- `TELEGRAM_NOT_ACCEPTED_STATUSES = {400, 413, 429}`: только ветка `feat/album-delivery-determinism` (**branch only**, в `src/book/chapter-send.ts:119`, коммит 7f48954 на ветке не трогает этот файл; введён на ветке в d1202a6). На `main` константы нет. Это коды HTTP-статуса; предположение, что они означают «не принято», не проверено против реального Telegram.

## Исключено

Единицы измерения, форматы, порты, энтропия, окна чтения, повторы 0/1, константа стоимости `0.003` USD/мин в `src/bot/commands/whisper-model-provider-keyboard.ts:20`.

## Известные несоответствия документации

- `wiki/modules/audio-and-transcription.md:110` — `MAX_CONCURRENT_MCP_TRANSCRIPTIONS = 2`, в коде на `main` значение 1 (`src/transcribe/handler.ts:41` даёт `activeConfirmedMediaJobs >= 1`). Имени `MAX_CONCURRENT_MCP_TRANSCRIPTIONS` в коде нет.
- `wiki/modules/audio-and-transcription.md:109` называет `MAX_TELEGRAM_MEDIA_BYTES`, а в коде `MAX_MCP_MEDIA_BYTES` (`src/transcribe/mcp-media.ts:31`).
- `wiki/modules/audiobook.md:128-130` — `MAX_MERGE_CHAPTERS`, `MAX_MERGE_INPUT_BYTES`, `MAX_MERGE_AUDIO_SECONDS` в `src` не найдены (`rg` пусто).
- `wiki/modules/audio-and-transcription.md:126` — документирован `FFMPEG_TIMEOUT_MS = 300_000`. В коде это `5 * 60 * 1000` (`src/transcribe/audio-extraction.ts:8`), то же значение, другая запись.
- CHANGELOG 814619c: «chunks of up to 1000 characters» (CHANGELOG.md:671) в `src` не найдено.

## Не проверено

- Число повторов в `src/book/samples.ts:100` (проверено только `MAX_TELEGRAM_ATTEMPTS = 3`).
- Размеры страниц в `src/bot/commands/ls.ts` и `src/bot/commands/sessions-list.ts` (файлы есть, значения не сверены).
- `src/skills.ts:123` — файла на `main` нет.
- `src/config.ts:268` — проверено только общее группирование, не построчно.

## Решения, которые нужны от пользователя

1. Оставить или удалить каждую группу из «CANDIDATE REMOVE».
2. Нужно ли удалять строки `keep-needs-source` (без источника), если источник не будет найден.
3. Подтвердить, что 1100 мс (строка 4) — допустимый запас над 1 с из FAQ.
4. Подтвердить, что строка 52 (горизонт cron) — баг, а не выбор.
