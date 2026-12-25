# T0 — исходная точка модернизации админки

25.12.2026 (Томск). Авторизована только локальная разработка T0–T8. Рабочий сайт, данные, MAX и инфраструктура не меняются. Текущий пакет T1/A1; остальные пакеты отдельные.

## Эталон

- Проверенный локальный HEAD `0035493`, родитель и актуальный remote main `ba9bab2e3df288b0d34364a9421e9433640023b4`, PR #93, чистое дерево до начала. Ветка `local/ffto-roadmap-t0-t1-20261225` в отдельном worktree. Открытых PR нет, последние три Cron Pages успешны, live fingerprint `3a0f29971e5eb59e20c5142aa939f5cfbedc669f4c45d08a2850bb9bdfbe9917`, совпал с опубликованным релизом.
- Read-only SQL 17 событий / 12 результатов / 403 строки / 12 новостей / 1 партнёр / 1 связка; по последнему релизу 6 альбомов / 120 фото. Полные контрольные суммы `jsonb_agg(... order by id)` результатов `49fc71b3f05dcadf47ee0afb173c017f`, строк `da7b2c5e8a1d44015b5a22915064cf8a`, событий `ba10faceba138d5cf9a66e3e51a842d1` совпадают с ранее проверенными. Личные данные не копировались.
- Исходные утверждённые решения: `FFTO-2027-Roadmap.html` SHA256 `bb5100c8a81e08fae78ede52a5f4b328e33b68ecb2e8089b0b06c0594c292de9`; экспорт `FFTO-decisions-2026-12-25.json` SHA256 `2561d0ac8935b159f670c03878315d68e1f5c2b6bdd6c9760bf8ca08a4088575`; MD `d87adb37188bba5846672bfea0a963659c3960bb37223daff4048c1ce176e6ac`. Комментарии приоритетны; исходники экспорта остаются вне Git.

## Существующие контракты (без переименований)

| Сущность / ID | Связь / версия / публикация | Защита |
| --- | --- | --- |
| `competition_events.id` | календарь, published; `competition_results.event_id`, `gallery_albums.event_id` | admin Auth, RLS |
| `competition_results.id` | event_id/news_id, published, result_scope, updated_at; legacy event_id nullable | `save_competition_result` атомарно, expected_updated_at, правило типа и архив |
| `competition_result_entries.id` | competition_result_id, participant_city, place, team_members, sort_order | точная RLS `result_is_tomsk_origin` для away, home/legacy как ранее |
| `competition_result_text_history.id` | competition_result_id, saved_at | private admin only |
| `news.id` | published, updated_at, `save_news_article` | Auth/admin RLS, будущая защита T2 |
| `gallery_albums.id` / `gallery_photos.id` | event_id, album_id, published, storage paths | RLS, права на Storage, T2/T5 отдельно |
| `competition_partners.id` | `competition_event_partners` event_id/partner_id, logo_path | admin RPC + Storage; public по event |
| `training_slots.id` / `training_exceptions.id` | день, исключение, batch; `training_day_batches`, уведомления | отдельные RPC, очередь MAX; T6 mock only |
| `home_content` | действующий canonical источник, без универсального CMS | admin RLS; T7 отдельно |

Не создавать новые person_id/кабинеты; предусматривать интерфейс только в будущих согласованных пакетах. Общий T2 контракт: revision/expected_updated_at и return ID, не ломать существующую атомарность, не реализовывать в T1. Топ-8 — представление уже допустимых away-строк (места 1–8 inclusive); ручное раскрытие/поиск раскрывает совпадения, все разрешённые 403 строки сохраняются. Место события не устанавливает происхождение или организатора.

## Синтетическая проверка / traceability

Baseline Node/PGlite: 29/30 успешно, 1 браузерный XLSX пропущен при отсутствующем env (будет отдельный прогон). CI существующие `calendar-browser.yml`, `public-pages.yml`; public build читает анонимно и отказывает при ошибке API. A1: (1) новый/повторный протокол без подтверждённого типа пустой, (2) наследование подтверждённого события, (3) конфликт блокируется сервером, (4) точный счёт публичных/скрытых и причины включая draft/foreign/mixed/unknown, (5) подтверждение затронутого архива отдельно (stale snapshot reject), (6) отсутствие утрат мест, состава, двух третьих и поиска, (7) миграция без backfill/применения на production, rollback rehearsal. Все записи/потенциальные уведомления только через синтетическую PGlite/mock, никакой реальной записи. T2–T8 отмечены в roadmap, не реализуются в T1.
