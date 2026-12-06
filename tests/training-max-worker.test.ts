import assert from "node:assert/strict";
import { drain, type Job, notificationText } from "../supabase/functions/max-training-notifications/worker.ts";

const job: Job = {
  id: "fixture", attempts: 1, status: "cancelled",
  before_start: "2035-01-01T08:00:00", before_end: "2035-01-01T09:15:00",
  after_start: null, after_end: null, reason: "Выходной после соревнований",
};

Deno.test("single cancellations keep the reason, weekday and time", () => {
  assert.equal(notificationText(job), [
    "❌ Тренировка отменена", "Занятие: Понедельник, 1 января, 08:00–09:15",
    "Причина: Выходной после соревнований", "Расписание: https://fencing-tomsk.ru/training/",
  ].join("\n"));
});

Deno.test("transfers retain both periods, including a finish on the next day", () => {
  const text = notificationText({ ...job, status: "moved", after_start: "2035-01-02T23:30",
    after_end: "2035-01-03T00:45" });
  assert.match(text, /Было: Понедельник, 1 января, 08:00–09:15/);
  assert.match(text, /Стало: Вторник, 2 января, 23:30–Среда, 3 января, 00:45/);
  assert.doesNotMatch(text, /Время Томска|снова по расписанию/);
  assert.match(notificationText({ ...job, status: "regular", reason: null }), /снова по расписанию/);
});

Deno.test("MAX delivery sends the confirmed grouped text once", async () => {
  const message = "❌ Все тренировки отменены\n\nПонедельник, 1 января.\n"
    + "Причина: Выходной после соревнований\n\nРасписание: https://fencing-tomsk.ru/training/";
  const grouped = { ...job, reason: "FFTO-DAY-V1\n" + message };
  const sent: string[] = [];
  let pending = true;
  await drain({
    claim: async () => pending ? grouped : undefined,
    finish: async (item, delivery) => {
      assert.equal(item.id, job.id);
      assert.equal(delivery.result, "sent");
      pending = false;
      return true;
    },
  }, async text => {
    sent.push(text);
    return { result: "sent" };
  }, async () => {});
  assert.deepEqual(sent, [message]);
  assert.throws(() => notificationText({ ...grouped, reason: "FFTO-DAY-V1\n" }), /invalid_day_notification/);
});

Deno.test("already queued group text remains valid", () => {
  const legacy = "Тренировки отменены · 01.01.2035\n• 08:00–09:15\nВремя Томска";
  assert.equal(notificationText({ ...job, reason: "FFTO-DAY-V1\n" + legacy }), legacy);
});
