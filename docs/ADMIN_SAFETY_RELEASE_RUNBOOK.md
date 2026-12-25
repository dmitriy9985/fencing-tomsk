# ФФТО — регламент выпуска A1 → A2 (подготовлен локально)

**Статус:** владелец утвердил объединённый локальный пакет интерфейса и защиты. Это не разрешение на production migration, резервное копирование production, запись, публикацию или перенос закрытых данных. Ниже готовый протокол для отдельного согласования ответственным администратором и владельцем. Никакие рабочие данные/бакеты в ходе подготовки не копировались и не изменялись; Work/Codex не запускались.

## 1. Перед применением — контроль и безопасная точка

1. Назначить одного исполнителя и короткое окно без редактирования админки. Проверить production SHA, GitHub Pages fingerprint, актуальные migrations, текущий Supabase проект и роли. Сверить фактически применённые SQL-объекты с исходниками, а не предполагать, что файлы в Git были применены. Если A1 уже применён, не запускать его повторно (особенно backfill). Проверить, что A2 ещё не применён. Сверить версии `pg_dump`, `pg_restore`, `psql`; использовать версию PostgreSQL, совместимую с фактическим сервером.
2. Зафиксировать свежий read-only эталон количества, ID, содержимого и видимости; старые цифры T0 лишь контрольная точка: 12 протоколов, 403 строки, 17 событий, 12 новостей, 6 альбомов, 120 фото, 1 партнёр/связь. Если новые записи легитимны, новый эталон важнее старых цифр. Проверить exact строки/составы/места/регионы, ID связей, историю, публикации, storage path и URL. Полные строки/дампы не выводить в чат, не помещать в Git; для сверки использовать закрытый локальный экспорт и контрольные суммы. Отдельно зафиксировать ожидаемую публичную проекцию anon и admin-доступ, top-8, поисковый раскрываемый архив, две третьих позиции, точное написание Томска/Томской области. В T1 только event.result_scope backfill из существующей непротиворечивой классификации; сами исторические результаты и строки не меняются миграцией. В T2 возможна только новая метадата партнёра updated_at; старые поля и ID неизменны.
3. Под отдельным разрешением сделать согласованную резервную копию до первого изменения, одной транзакционно согласованной логической копией. Затронутые таблицы: `competition_events`, `competition_results`, `competition_result_entries`, `competition_result_text_history`, `news`, `news_photos`, `gallery_albums`, `gallery_photos`, `competition_partners`, `competition_event_partners`, `home_content`, `admin_users`; включить последовательности, FKs/checks/indexes, схемы функций и триггеров. Снимок метаданных storage.buckets/objects и действующих политик/грантов для четырёх существующих bucket — отдельно, read-only. Резервирование реальных файлов/полной Auth и перенос реальных ПД — отдельный разрешённый и проверенный безопасный процесс; метаданные Storage не являются резервной копией файлов. A1/A2 физические файлы не удаляют.
4. Сохранить фактические DDL/ACL до изменения: `pg_dump --schema-only` для public и метаданных storage (управляемые схемы не восстанавливать вслепую в production); сигнатуры, owner, `SECURITY DEFINER/INVOKER`, search_path, EXECUTE ACL, `pg_get_functiondef` соответствующих RPC/trigger functions, `pg_get_triggerdef`, `pg_policies` включая permissive/restrictive и WITH CHECK, `pg_class.relrowsecurity/relforcerowsecurity`, `relacl`, `pg_default_acl`, grants таблиц/колонок и membership ролей anon/authenticated/admin. Хранить рядом с копией, зашифрованно, с контролем SHA256. Копия должна быть доступна уполномоченному администратору и проверена на восстановление. Имена/отпечатки ролей сохранять, секреты и реальные access tokens не извлекать в открытый текст.

### Пример локальных команд для будущего отдельно согласованного backup

Ни одна команда не выполнена на production. Указатели окружений задаёт уполномоченный владелец, не агент; в логе/команде нельзя хранить URL с паролем. Ниже `production-readonly` и `isolated-restore` — заранее проверенные **разные** pg_service (libpq/pgpass защищены chmod 0600, не Git); доступ production — только read-only для backup. Папка на локальном зашифрованном носителе. Не пользоваться командой восстановления, пока адрес/роль staging не проверены явно.

```sh
umask 077
# Папка вне Git, только зашифрованное локальное хранилище.
mkdir -p "$BACKUP_DIR"
pg_dump --dbname='service=production-readonly' --format=custom --schema=public \
  --file="$BACKUP_DIR/public-before-A1.dump"
pg_dump --dbname='service=production-readonly' --schema-only --schema=storage \
  --file="$BACKUP_DIR/storage-ddl-before-A1.sql"
pg_restore --list "$BACKUP_DIR/public-before-A1.dump" > "$BACKUP_DIR/public-before-A1.list"
shasum -a 256 "$BACKUP_DIR/public-before-A1.dump" "$BACKUP_DIR/storage-ddl-before-A1.sql" \
  > "$BACKUP_DIR/SHA256SUMS"
shasum -a 256 -c "$BACKUP_DIR/SHA256SUMS"
```

Пример не заменяет отдельный фактический снимок ACL/role membership и inventory. Проверить, что public dump включает указанные таблицы, sequence setval, функции, политики, grants и триггеры. Если провайдер ограничивает право read-only dump, остановиться и согласовать доступ, не использовать секретный ключ в браузере. `--schema-only --schema=storage` — метаданные, не реальный backup объектов. При необходимости копии самих файлов использовать утверждённый закрытый источник/адрес хранения, отдельную проверку хэшей; никакой загрузки неопубликованных материалов в новый контур.

## 2. Проверка восстановления и репетиция

- В отдельной контролируемой локальной PostgreSQL/Supabase-совместимой среде, никогда на адресе production, с версиями, совпадающими с actual schema. Создать тестовые роли anon/authenticated и необходимую инфраструктуру; восстановление зависимых Auth/Storage ролей и идентификаторов — только в согласованной защищённой среде, не выгружать реальные credentials. Если политика запрещает дублирование фактических закрытых данных, использовать обезличенную фикстуру для функционального прогона, а полное восстановление проверяет уполномоченный администратор в разрешённом контуре. Пока restore фактической копии не подтверждён, выпуск заблокирован. Убедиться, что isolated endpoint не имеет рабочих токенов, сетевого выхода, cron/MAX, вебхуков или публикаций.
- Восстановить из копии в чистую isolated DB с ролями/зависимостями, соответствующими факту. Не использовать `--clean` на production; в isolated DB допустимо только после отдельного контроля назначения. Пример:

```sh
# Только verified isolated-restore service:
psql -X 'service=isolated-restore' -v ON_ERROR_STOP=1 \
  -c 'select current_database(), current_user, inet_server_addr(), inet_server_port()'
pg_restore --dbname='service=isolated-restore' --exit-on-error --verbose \
  "$BACKUP_DIR/public-before-A1.dump"
```

Восстановить также фактические нужные ACL/roles и Storage metadata/test stubs. Убедиться, что контрольные суммы, полный набор ID/полей, связи, последовательности, RLS и функции совпадают. Проверить не только строки, но и отрицательные действия anon/не-админа. Сравнить дочерние строки и историческую видимость; убедиться, что файл резервной копии читается и что реальная проверка не заменена только `pg_restore --list`. Не считать PGlite с синтетической БД восстановлением фактической production-копии.
- Проверить обе миграции в транзакционном dry-run на восстановленной среде: заменить только финальный `COMMIT;` на `ROLLBACK;`, убедиться, что после отката прежние объекты, значения, grants и политики совпали. Затем применить **точные исходники** A1 и A2 в порядке ниже. Запустить функциональный и негативный тесты с синтетическими записями; не переписывать сохранённые исторические записи. В локальном PGlite тестах rollback-before-COMMIT каждой миграции, idempotent retry, сравнение фикстур, RLS и повреждённые запросы уже пройдены, но настоящая проверка restore production и PostgREST/Storage ещё необходимы перед release.

## 3. Точный порядок применения

Сначала подтвердить наличие всех ранее применённых зависимостей: `setup.sql`, `site-admin-extension.sql`, `results-structured-data.sql`, `results-other-participants.sql`, `results-atomic-save.sql`, `results-scope-import.sql`, `results-away-region.sql`, гибкие календарные даты/детали/участники/расписание/метастатусы (`calendar-flexible-dates.sql`, `calendar-event-details.sql`, `calendar-participants.sql`, `competition-schedule.sql`, `calendar-public-status.sql` если действующая версия их поддерживает), `news-multiple-photos.sql`, `cover-position.sql`, `news-blocks.sql`, `news-cover-fit.sql`, `gallery-event-link.sql`, `competition-partners.sql`. Эти файлы не запускать повторно вслепую. При расхождении фактической схемы остановиться.

1. Сохранить точный hash двух SQL из интегрированного коммита. В согласованное окно применить `supabase/results-organizer-preview.sql` (A1) в собственной транзакции. Если любая ошибка до COMMIT — transaction rollback; проверить исходный эталон. После A1 сверить exact counts, все исторические строки и протоколы, только разрешённый nullable event scope; preview RPC и 6-аргументный guarded save, запрет прямого изменения scope, отсутствие доступа к unchecked RPC, прежняя публичная RLS. Не проводить реальные записи между этапами. Если A1 gate пройден — отдельно сохранить контрольный read-only эталон/A1 checkpoint и новую копию затронутого состояния перед A2 (с тем же разрешением/процессом).
2. Применить `supabase/admin-safety.sql` (A2) отдельной транзакцией. Она использует T1 защищённую six-argument `save_competition_result(p_id,p_expected_updated_at,p_result,p_entries,p_removed_ids,p_scope_confirmation)`, а не unchecked. Проверить, что A2 grants/политики закрыты, private schema receipts/retired assets не в expose list, anon/nonadmin без доступа, actor/UUID/payload и revision проверяются, связанные записи и referenced media нельзя удалить, нет физического Storage DELETE в UI. Коммит A2 не перезаписывает старые rows и значения, кроме добавленной partner revision. При ошибке **A2 rollback оставляет A1**; не повторять A1. Проверить PostgREST schema cache (оба SQL отправляют NOTIFY pgrst reload schema), реальный API read-only предохранители и опубликованную проекцию.
3. Только отдельным явным разрешением выпустить соответствующий клиент (push/Pages). A2 сохранение намеренно fail-closed без новой RPC; не переключать на старый небезопасный прямой write. Между SQL и публикацией editing window остаётся закрыт. После публикации проверить точный fingerprint, SPA/static страницы, публичные ID и содержимое архива, news/results/gallery links, no duplicate, роли; подтвердить локальные synthetic сценарии ещё раз. Реальные тест-записи в рабочую БД, если нужны, согласовать отдельно; не публиковать тестовую карточку/фото и не запускать MAX. Следующий backup/контрольные суммы после release.

Пример команд **для отдельно одобренной isolated репетиции**, не production:

```sh
psql -X -v ON_ERROR_STOP=1 'service=isolated-restore' -f supabase/results-organizer-preview.sql
# Сверка эталона A1 и gate до второго этапа.
psql -X -v ON_ERROR_STOP=1 'service=isolated-restore' -f supabase/admin-safety.sql
```

Production команды специально не автоматизированы. Не менять database URL внутри этого preview, не использовать API production из fixture.

## 4. Откат без потери промежуточных записей

- До COMMIT текущей migration: остановить выполнение, rollback, exact сверка с непосредственно предшествующим эталоном. A1 и A2 независимы. Если A1 успешно применился, а A2 нет — сохранить A1, устранить ошибку на isolated restore и повторить только A2 после проверки. Не повторять A1 DDL/backfill.
- Если ошибка после COMMIT и **доказано отсутствие любых реальных записей после соответствующей точки**, возможно по отдельному согласованию восстановить только DDL/ACL этой последней migration в новой транзакции. Сначала проверить count receipts, сравнить fresh hashes/IDs/sequence/revisions, убедиться, что после checkpoint не было write; при сомнении считать записи существующими. Проверить обратную миграцию на isolated restore, не использовать blanket DROP CASCADE, не удалять резервную копию.
- Для A2 до первой записи: снять только A2 restrictive policies на storage.objects и competition_results, A2 news listing policy; снять A2 parent/child/link/guard triggers, вернуть **фактические** предыдущие определения `set_*_updated_at` и 7-arg `save_news_article`, снять только новые wrapper functions (`save_admin_operation`, `admin_operation_receipt`, `admin_revision_write`, `admin_partner_write`, `admin_gallery_cover`, `admin_retired_asset_candidates`, `admin_asset_referenced`, A2 trigger functions), восстановить grants из A1 checkpoint. Если private schema создана A2 и пуста, убрать только новые таблицы/схему; partner.updated_at убрать лишь если до A2 его действительно не было. Сверить сохранность T1 6-arg guarded RPC, scope/archive guards, исторических данных и ACL. Не удалять пользовательские данные или фото. Для A1 до первой записи: см. проверенный [T1 rollback contract](FFTO_ROADMAP_T0_T1_2026-12-25.md), вернуть прежние RPC/grants и технически добавленный event scope только после isolated rehearsal. Исполняемый обратный DDL зависит от фактической схемы, поэтому строится из резервного фактического снимка, а не из усреднённого шаблона.
- **После хотя бы одной реальной подтверждённой или потенциально завершившейся операции после migration**: запрещено восстановить старый dump поверх живой БД либо понизить guard. Сначала закрыть запись клиентом/админ-доступом с отдельным разрешением, сохранить новый контрольный снимок и отдельную post-change копию. Сопоставить UUID receipts, updated_at, ID истории/публикаций и связи, провести replay-review; неизвестный исход не считать отказом. Исправить вперёд отдельной транзакцией или выпустить совместимый исправленный клиент, всё время сохраняя A1 guarded writer и A2 receipts/CAS. Если нужны точечные восстановления, восстановить backup в отдельной БД, сравнить по ID/revision, подготовить diff только для подтверждённых повреждённых полей, не перезаписывать промежуточные корректные изменения без отдельного согласования. Затем повторить negative/positive проверки и зафиксировать новый эталон.
- При любом откате Storage: физические файлы A2 не удаляет; записанные кандидаты cleanup и receipts — ценные следы, сохранять после любых изменений. Не чистить сироты автоматически и не удалять подозрительные пути; только отдельный утверждённый orphan dry-run, проверка всех ссылок (БД, static/photos, URL, внешние публикации) и точный backup/restore. Ограничение cross-device: черновик только sessionStorage конкретной вкладки/аккаунта; синхронизация между устройствами относится T5 после подтверждённого контура.

## 5. Стоп-условия и статус фактической проверки

Немедленно остановиться при несоответствии actual schema, неуспешной проверке restore/ACL, потере хотя бы одного исторического ID/строки/связи, неизвестном outcome SQL или API, непредусмотренном изменении публичной видимости, недоступном guarded RPC, обнаружении обработки закрытых данных вне разрешённого контура. Пользовательские сообщения об успехе только после фактической проверки.

Локальная подготовка T1+T2 и synthetic PGlite/Chromium проверки завершены. Фактический production backup, его restore, DDL/revoke/role сверка факта, actual PostgREST/Storage и публикация не выполнялись. Следующая стадия: отдельное разрешение владельца на backup и репетицию на разрешённой isolated среде. Никаких Work/Codex, MAX, оплат, серверов, внешнего хранения или миграций production в текущем этапе.

## 6. Приложение A8 (после A1+A2)

См. [интеграционный отчёт A8](FFTO_ROADMAP_A8_INTEGRATED_2026-12-25.md). Перед A8 добавлять к фактическому защищённому снимку training_slots, training_exceptions, training_day_batches, max_notifications/max_dispatch_control, определения и grants функций training, действующую конфигурацию Edge/Cron без секретов. Сверить действующую migration training-notification-format.sql (не применять повторно автоматически), отдельно репетировать `training-multi-day-preview.sql` в восстановленной среде с искусственной очередью; проверять A1/A2 guards, историю и неизменность всех данных. До новых операций обратный DDL восстанавливает фактическое прежнее определение training_day_change и удаляет только новую status RPC, сверка прав обязательна. После любых возможных записей сохранять обе версии и исправлять вперёд, не перезаписывать рабочую очередь и не повторять delivery. Для реального backup/restore, migration и публикации требуется отдельное явное разрешение.

### A9 после принятого A1+A2+A8 — интеграционная оговорка

См. [FFTO_ROADMAP_A9_INTEGRATED_2026-12-25.md](FFTO_ROADMAP_A9_INTEGRATED_2026-12-25.md). В текущем синтетическом rehearsal локально проверены A1→A2→A8→A9 `admin-home-review.sql`; прямая запись home_content запрещается, сохраняется A2 receipt+CAS. T3 ещё не включён: при общей интеграции в актуальный router `admin_revision_write` перенести только ранний `home_content` dispatch к A9 helper, не возвращать прежний generic router поверх T3. Перед реальной записью нужна отдельная backup/restore репетиция, factual legacy URL/path/alt и текущего статического fallback; не применять legacy alt автоматически. A9 transaction rollback и inverse до первой записи прошли synthetic gate (общие snapshots, ACL, definition). После нового реального сохранения не восстанавливать старую небезопасную запись и не удалять прежние медиа. Owner A1+A2+A8 принял, checkbox correction `35be8a7` прошла 4 ширины; единый owner preview только после полного T8 по согласованию.

### T3 после A9 — проверенная совместная локальная точка

[FFTO_ROADMAP_T3_INTEGRATED_2026-12-25.md](FFTO_ROADMAP_T3_INTEGRATED_2026-12-25.md): exact `tournament-workspace.sql` after A9 сохраняет `admin_revision_write` home helper и расширяет только `save_admin_operation` event_link + optional news context, сохраняет T1 scope и A2 receipt. Общий PGlite sequence A1→A2→A8→A9→T3 прошёл data/guard/ACL equality, rollback/inverse/reapply. Inverse до первого использования junction только на проверенной копии; после реальных links/версий не удалять данные, исправлять вперёд. T4/T5 расширяют актуальный T3 wrapper, не восстанавливают P0/старые generic paths; private `competition_event_news` не публиковать автоматически. Общий release только после T8 и отдельного разрешения фактического backup/restore, миграции и деплоя.

### T4/A4 после T3 — сохранение истории протоколов

[FFTO_ROADMAP_T4_INTEGRATED_2026-12-26.md](FFTO_ROADMAP_T4_INTEGRATED_2026-12-26.md). Exact synthetic sequence A1→A2→A8→A9→T3→T4, all snapshots/old guards/ACL equal except intended wrapper extension. T4 `protocol-versions.sql` append-only admin history, FK RESTRICT, existing T1 scope and A2 receipt preserved; T5 должен расширить актуальный T4 wrapper, не возвращать T3/P0. Транзакционный rollback и inverse до первых версий проверены; после real versions нельзя удалять history or restore old rows over new writes. Actual legal gate/localization and backup/restore/preflight separate approval; local Vision OCR misread `3` as Cyrillic `З` — ручная сверка обязательна, не автозапись. Реальные данные/CI/MAX/Storage/PostgREST и deploy не проверялись. Не считать текущий пакет 9/9 production-ready, A5/A6 и T8 остаются отдельно.

## Приложение T5/A5+A6

[NEWS_MEDIA_DRAFTS_T5.md](NEWS_MEDIA_DRAFTS_T5.md): после T4 `protocol-versions.sql` — `news-protocol-acknowledgements.sql` с единым T4 receipt hook, отдельная `news-private-drafts.sql` с disabled gate. Backup/isolated restore фактической схемы, ACL, news/results/link/history/receipt и новых private таблиц после записи только на отдельное разрешение; T5 inverse до первой записи проверен. Не перезаписывать живые данные после новых операций, сохранять историю и исправлять вперёд. Реальные закрытые черновики/неопубликованные фото и новые Storage workflows строго default-off до отдельного подтверждения российского/соответствующего контура, правовой модели и отказобезопасной private→public выдачи; существующий публичный bucket не обеспечивает скрытость orphan при сбое. Реальные файлы, секреты и ПД не выводить в логи/Git.


### T8: единый интеграционный кандидат, не разрешение публикации

См. [FFTO_ROADMAP_T8_FINAL_2026-12-26.md](FFTO_ROADMAP_T8_FINAL_2026-12-26.md). Проверен порядок A1→A2→A8→A9→T3→T4→news-private-drafts.sql (disabled)→news-protocol-acknowledgements.sql. Историческая training схема только в clean fixture. T5 rollback/inverse/reapply и старый wrapper/ACL сохранены; inverse исключительно до первой записи и на проверенной копии. Actual backup/restore и правовой допуск перед реальным выпуском отдельно, синтетический стенд не доказывает production-ready. Не включать real draft/media gates.
