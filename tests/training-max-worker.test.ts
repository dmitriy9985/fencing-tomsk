import assert from "node:assert/strict";
import { drain, type Job, notificationText } from "../supabase/functions/max-training-notifications/worker.ts";

const job: Job = {
  id: "fixture", attempts: 1, status: "cancelled",
  before_start: "2035-01-01T08:00:00", before_end: "2035-01-01T09:15:00",
  after_start: null, after_end: null, reason: "Турнир",
};

Deno.test("single cancellations use the existing text", () => {
  assert.equal(notificationText(job), [
    "Тренировка · Отменена", "Занятие: 01.01.2035, 08:00–09:15",
    "Причина: Турнир", "Время Томска", "Расписание: https://fencing-tomsk.ru/training/",
  ].join("\n"));
});

Deno.test("MAX delivery sends the confirmed grouped text once", async () => {
  const message = "Тренировки отменены · 01.01.2035\n• 08:00–09:15\n• 09:00–10:30";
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
