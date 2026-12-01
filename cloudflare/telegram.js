
function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export const telegramEnabled = (env) =>
  Boolean(env.TELEGRAM_BOT_TOKEN);

async function telegramCall(env, method, body) {
  if (!telegramEnabled(env)) {
    throw new Error("Telegram bot is not configured.");
  }

  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    },
  );

  const result = await response.json().catch(() => ({}));

  if (!response.ok || !result.ok) {
    throw new Error(
      result.description || `Telegram HTTP ${response.status}`,
    );
  }

  return result.result;
}

export async function sendMessage(env, chatId, message) {
  return telegramCall(env, "sendMessage", {
    chat_id: chatId,
    text: message,
    link_preview_options: { is_disabled: true },
  });
}

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));

  return Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function inviteLink(env, contactId, userId) {
  const bot = await telegramCall(env, "getMe", {});

  if (!bot.username) {
    throw new Error("Telegram bot username is unavailable.");
  }

  const code = randomCode();

  const result = await env.DB.prepare(
    `UPDATE contacts
     SET telegram_code = ?, telegram_code_expires = ?
     WHERE id = ? AND user_id = ?`,
  )
    .bind(
      code,
      Date.now() + 7 * 86400000,
      contactId,
      userId,
    )
    .run();

  if (!result.meta?.changes) {
    throw new Error("Contact could not be updated.");
  }

  return `https://t.me/${bot.username}?start=${code}`;
}

const TRIGGERS = {
  manual: "the SOS button",
  phrase: "their emergency phrase",
  scream: "scream detection",
};

export function sosMessage(name, type, latitude, longitude) {
  return [
    `🚨 SOS from ${name} (RESQ-X)`,
    `They triggered an alert using ${TRIGGERS[type] || "an emergency feature"}.`,
    latitude === null
      ? "Location was not shared."
      : `Location: https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`,
    "Please try to reach them now. If you believe they are in danger, call 112.",
  ].join("\n");
}

// Telegram sends updates to this endpoint after webhook registration.
export async function handleTelegramWebhook(request, env) {
  if (!telegramEnabled(env)) {
    return new Response("Telegram is not configured.", {
      status: 503,
    });
  }

  const secret = env.TELEGRAM_WEBHOOK_SECRET;

  if (!secret) {
    return new Response("Webhook secret is not configured.", {
      status: 503,
    });
  }

  const supplied = request.headers.get(
    "X-Telegram-Bot-Api-Secret-Token",
  );

  if (supplied !== secret) {
    return new Response("Unauthorized", { status: 401 });
  }

  let update;

  try {
    update = await request.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  try {
    await handleUpdate(update, env);
    return new Response("OK");
  } catch (error) {
    console.error("Telegram webhook failed:", error.message);

    // Non-2xx lets Telegram retry delivery.
    return new Response("Webhook processing failed", {
      status: 500,
    });
  }
}

async function handleUpdate(update, env) {
  const message = update?.message;

  if (!message?.text || message.chat?.type !== "private") {
    return;
  }

  const chatId = String(message.chat.id);
  const [command, code] = message.text.trim().split(/\s+/);

  if (
    command === "/start" &&
    /^[a-f0-9]{32}$/.test(code || "")
  ) {
    const row = await env.DB.prepare(
      `SELECT contacts.id, users.name
       FROM contacts
       JOIN users ON users.id = contacts.user_id
       WHERE contacts.telegram_code = ?
       AND contacts.telegram_code_expires > ?`,
    )
      .bind(code, Date.now())
      .first();

    if (!row) {
      return sendMessage(
        env,
        chatId,
        "This invite link has expired or was already used. Ask for a new one.",
      );
    }

    const result = await env.DB.prepare(
      `UPDATE contacts
       SET telegram_chat_id = ?,
           verified = 1,
           telegram_code = NULL,
           telegram_code_expires = NULL
       WHERE id = ?
       AND telegram_code = ?
       AND telegram_code_expires > ?`,
    )
      .bind(chatId, row.id, code, Date.now())
      .run();

    if (!result.meta?.changes) {
      return sendMessage(
        env,
        chatId,
        "This invite link has expired or was already used. Ask for a new one.",
      );
    }

    return sendMessage(
      env,
      chatId,
      `You're now in ${row.name}'s RESQ-X trusted circle. If they send an SOS, you'll get a message here. Send /stop at any time to leave.`,
    );
  }

  if (command === "/stop") {
    const result = await env.DB.prepare(
      `UPDATE contacts
       SET telegram_chat_id = NULL, verified = 0
       WHERE telegram_chat_id = ?`,
    )
      .bind(chatId)
      .run();

    return sendMessage(
      env,
      chatId,
      result.meta?.changes
        ? "You've left every RESQ-X circle. You won't receive alerts."
        : "You aren't in any RESQ-X circle.",
    );
  }

  return sendMessage(
    env,
    chatId,
    "To join someone's RESQ-X trusted circle, open the invite link they shared with you. Send /stop to leave.",
  );
}
