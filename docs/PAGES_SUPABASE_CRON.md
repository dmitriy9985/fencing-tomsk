# Автоматическая пересборка Pages через Supabase

1. В GitHub откройте Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.
2. Назовите токен FFTO Pages Cron. Выберите срок действия и запишите дату окончания. Resource owner — dmitriy9985. Repository access — Only select repositories → fencing-tomsk. Repository permissions → Actions → Read and write. Остальные права оставьте по умолчанию.
3. Сохраните значение непосредственно в Supabase Vault проекта ФФТО как секрет `ffto_pages_github_token`. Создайте второй секрет `ffto_pages_github_expires_on` со значением даты окончания в формате YYYY-MM-DD. Значение токена не нужно отправлять в чат.
4. После установки `supabase/pages-dispatch.sql` и `supabase/pages-dispatch-serialise-input.sql` и проверки токена объедините PR с удалением штатного schedule. Только после этого создайте одно задание `ffto-pages-dispatch` с расписанием `2,17,32,47 * * * *` и командой `select ffto_pages.dispatch();`, от postgres. Ручной запуск и push сохраняются.
5. Убедитесь, что один запуск Cron получил статус accepted в `ffto_pages.health` и соответствующий запуск workflow_dispatch с источником supabase-cron завершился в GitHub. При неизменном отпечатке развёртывание пропускается.
6. Проверяйте `ffto_pages.health` на ошибки HTTP и остаток срока. При остатке 30 дней или меньше сборка показывает предупреждение в GitHub Actions. Замените оба секрета в Vault до даты окончания. Текущий срок — 3 декабря 2027 года, первое предупреждение ожидается 3 ноября 2027 года. При 401 проверьте срок и значение токена, при 403 — права и выбранный репозиторий. Для остановки резерва отключите только задание ffto-pages-dispatch. Задания MAX к этому механизму не относятся.

Журнал хранит время, состояние и HTTP-код. Токен используется закрытой SQL-функцией напрямую, без очереди pg_net. Содержимое ответов и заголовки не записываются в журнал. Диспетчер блокирует повтор одного 15-минутного окна и пропускает запуск, если workflow уже работает. Очередь GitHub сериализует сборки, сравнение отпечатков предотвращает повторную публикацию.

Проверено на рабочей системе 4 декабря 2026 года: Supabase Cron №23699 запустил [GitHub Actions](https://github.com/dmitriy9985/fencing-tomsk/actions/runs/47242071382) в 08:17 по Томску. Один принятый запрос с HTTP 204, одна сборка в проверенном окне.
