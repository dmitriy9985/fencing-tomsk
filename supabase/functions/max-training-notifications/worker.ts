export type Job = {
  id: string;
  attempts: number;
  status: "cancelled" | "moved" | "regular";
  before_start: string;
  before_end: string;
  after_start: string | null;
  after_end: string | null;
  reason: string | null;
};

export type Delivery = {
  result: "sent" | "rate_limited" | "unknown" | "rejected";
  retryAfter?: number;
  messageId?: string;
};

export const maxOrigin = "https://platform-api2.max.ru";
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const weekdayFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", weekday: "long" });
const dateFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", day: "numeric", month: "long" });

function dateLabel(date: string) {
  const noon = new Date(date + "T12:00:00Z");
  const weekday = weekdayFormat.format(noon);
  return weekday.charAt(0).toUpperCase() + weekday.slice(1) + ", " + dateFormat.format(noon);
}

function parts(localTime: string | null) {
  // PostgreSQL stores these as Tomsk wall-clock timestamps, without an offset.
  const match = localTime?.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/);
  if (!match) throw new Error("invalid_notification_time");
  return { date: match[1] + "-" + match[2] + "-" + match[3], time: match[4] };
}

function period(start: string | null, end: string | null) {
  const from = parts(start);
  const to = parts(end);
  return dateLabel(from.date) + ", " + from.time + "–" +
    (from.date === to.date ? to.time : dateLabel(to.date) + ", " + to.time);
}

export function notificationText(job: Job) {
  const dayBatchPrefix = "FFTO-DAY-V1\n";
  if (job.reason?.startsWith(dayBatchPrefix)) {
    const message = job.reason.slice(dayBatchPrefix.length);
    if (!message || message.length > 4000) throw new Error("invalid_day_notification");
    return message;
  }
  const footer = "Расписание: https://fencing-tomsk.ru/training/";
  const before = period(job.before_start, job.before_end);
  if (job.status === "regular") {
    return ["↩️ Тренировка снова по расписанию", "По расписанию: " + before, footer].join("\n");
  }
  const lines = job.status === "cancelled"
    ? ["❌ Тренировка отменена", "Занятие: " + before]
    : [
      "🔄 Тренировка перенесена",
      "Было: " + before,
      "Стало: " + period(job.after_start, job.after_end),
    ];
  if (job.reason) lines.push("Причина: " + job.reason);
  return [...lines, footer].join("\n");
}

export function validMaxId(id: string) {
  return /^-?[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
}

function retryDelay(value: string | null, now: number) {
  if (!value) return 0;
  const seconds = /^\d+$/.test(value)
    ? Number(value)
    : Math.ceil((Date.parse(value) - now) / 1000);
  return Number.isNaN(seconds) ? 0 : Math.max(0, seconds);
}

export function maxApi(call: Fetch, token: string, chatId: string) {
  if (!validMaxId(chatId)) throw new Error("invalid_chat_id");
  const headers = { Authorization: token, "Content-Type": "application/json" };

  async function get(path: string) {
    const response = await call(maxOrigin + path, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("max_preflight_failed");
    }
    return await response.json();
  }

  return {
    async probe(botId: string) {
      const bot = await get("/me");
      const chat = await get("/chats/" + chatId);
      const member = await get("/chats/" + chatId + "/members/me");
      return bot.is_bot === true && String(bot.user_id) === botId &&
        String(member.user_id) === botId && String(chat.chat_id) === chatId &&
        chat.type === "chat" && chat.status === "active";
    },

    async send(text: string): Promise<Delivery> {
      try {
        const response = await call(
          maxOrigin + "/messages?" + new URLSearchParams({ chat_id: chatId }),
          {
            method: "POST",
            headers,
            redirect: "error",
            signal: AbortSignal.timeout(8000),
            body: JSON.stringify({ text }),
          },
        );
        if (response.status === 429) {
          const retryAfter = retryDelay(
            response.headers.get("Retry-After"),
            Date.now(),
          );
          await response.body?.cancel();
          return retryAfter > 604800
            ? { result: "rejected" }
            : { result: "rate_limited", retryAfter };
        }
        if (!response.ok) {
          await response.body?.cancel();
          return {
            result: [400, 401, 403, 404].includes(response.status)
              ? "rejected"
              : "unknown",
          };
        }
        const { message } = await response.json();
        const messageId = message?.body?.mid;
        if (
          String(message?.recipient?.chat_id) !== chatId ||
          typeof messageId !== "string" || !messageId || messageId.length > 256
        ) {
          return { result: "unknown" };
        }
        return { result: "sent", messageId };
      } catch {
        // A response can be lost after MAX accepts the POST.
        return { result: "unknown" };
      }
    },
  };
}

export type Queue = {
  claim(): Promise<Job | undefined>;
  finish(job: Job, delivery: Delivery): Promise<boolean>;
};

export async function drain(
  queue: Queue,
  send: (text: string) => Promise<Delivery>,
  wait = () => new Promise((resolve) => setTimeout(resolve, 660)),
) {
  for (let count = 0; count < 4; count++) {
    const job = await queue.claim();
    if (!job) return;
    let text: string;
    try {
      text = notificationText(job);
    } catch {
      await queue.finish(job, { result: "rejected" });
      return;
    }
    const delivery = await send(text);
    if (!await queue.finish(job, delivery) || delivery.result !== "sent") {
      return;
    }
    if (count < 3) await wait();
  }
}
