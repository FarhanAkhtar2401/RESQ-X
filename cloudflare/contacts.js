
import {
  inviteLink,
  sendMessage,
  sosMessage,
  telegramEnabled,
} from "./telegram.js";

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function text(value, min, max) {
  if (
    typeof value !== "string" ||
    value.trim().length < min ||
    value.trim().length > max
  ) {
    fail(422, `Enter text between ${min} and ${max} characters.`);
  }
  return value.trim();
}

function publicAlert(row) {
  const recipients = JSON.parse(row.recipients);
  const { user_id, request_id, ...alert } = row;

  return {
    ...alert,
    recipients,
    simulation: recipients.every((r) => r.channel !== "telegram"),
  };
}

export async function handleContacts(
  request,
  env,
  path,
  method,
  data,
  user,
) {
  const db = env.DB;

  // GET trusted contacts
  if (path === "/contacts" && method === "GET") {
    const result = await db.prepare(
      `SELECT id, name, phone, relation, verified,
       CASE WHEN telegram_chat_id IS NOT NULL THEN 1 ELSE 0 END AS telegram
       FROM contacts WHERE user_id = ? ORDER BY rowid`,
    )
      .bind(user.id)
      .all();

    return Response.json(result.results || []);
  }

  // Create Telegram invitation
  const invite = path.match(
    /^\/contacts\/([a-f0-9-]+)\/telegram$/,
  );

  if (invite && method === "POST") {
    if (!telegramEnabled(env)) {
      fail(
        503,
        "Telegram alerts are not set up on this server. Configure TELEGRAM_BOT_TOKEN.",
      );
    }

    const contact = await db.prepare(
      "SELECT id FROM contacts WHERE id = ? AND user_id = ?",
    )
      .bind(invite[1], user.id)
      .first();

    if (!contact) fail(404, "Contact not found.");

    try {
      const link = await inviteLink(env, invite[1], user.id);
      return Response.json({ link });
    } catch (error) {
      fail(502, "Telegram could not be reached: " + error.message);
    }
  }

  const match = path.match(
    /^\/contacts\/([a-f0-9-]+)$/,
  );

  // Add or edit contact
  if (
    (path === "/contacts" && method === "POST") ||
    (match && method === "PUT")
  ) {
    const name = text(data.name, 1, 60);
    const phone = text(data.phone, 8, 16);
    const relation = text(data.relation, 1, 30);

    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      fail(
        422,
        "Use international format, for example +919876543210.",
      );
    }

    if (match) {
      const existing = await db.prepare(
        "SELECT id FROM contacts WHERE id = ? AND user_id = ?",
      )
        .bind(match[1], user.id)
        .first();

      if (!existing) fail(404, "Contact not found.");
    } else {
      const count = await db.prepare(
        "SELECT COUNT(*) AS n FROM contacts WHERE user_id = ?",
      )
        .bind(user.id)
        .first();

      if (count.n >= 10) {
        fail(422, "You can add up to 10 trusted contacts.");
      }
    }

    const duplicate = await db.prepare(
      "SELECT id FROM contacts WHERE phone = ? AND user_id = ?",
    )
      .bind(phone, user.id)
      .first();

    if (duplicate && duplicate.id !== match?.[1]) {
      fail(409, "This phone number is already in your circle.");
    }

    const id = match?.[1] || crypto.randomUUID();

    if (match) {
      await db.prepare(
        `UPDATE contacts
         SET name = ?, relation = ?,
         verified = CASE WHEN phone = ? THEN verified ELSE 0 END,
         telegram_chat_id = CASE WHEN phone = ? THEN telegram_chat_id ELSE NULL END,
         telegram_code = CASE WHEN phone = ? THEN telegram_code ELSE NULL END,
         telegram_code_expires = CASE WHEN phone = ? THEN telegram_code_expires ELSE NULL END,
         phone = ?
         WHERE id = ? AND user_id = ?`,
      )
        .bind(
          name,
          relation,
          phone,
          phone,
          phone,
          phone,
          phone,
          id,
          user.id,
        )
        .run();
    } else {
      await db.prepare(
        `INSERT INTO contacts
         (id, user_id, name, phone, relation)
         VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(id, user.id, name, phone, relation)
        .run();
    }

    const saved = await db.prepare(
      "SELECT verified FROM contacts WHERE id = ? AND user_id = ?",
    )
      .bind(id, user.id)
      .first();

    return Response.json(
      {
        id,
        name,
        phone,
        relation,
        verified: saved.verified,
      },
      { status: match ? 200 : 201 },
    );
  }

  // Verify or delete contact
  if (match && ["PATCH", "DELETE"].includes(method)) {
    const existing = await db.prepare(
      "SELECT id FROM contacts WHERE id = ? AND user_id = ?",
    )
      .bind(match[1], user.id)
      .first();

    if (!existing) fail(404, "Contact not found.");

    if (method === "PATCH") {
      if (data.verify_simulation !== true) {
        fail(422, "Explicitly confirm simulated verification.");
      }

      await db.prepare(
        "UPDATE contacts SET verified = 1 WHERE id = ? AND user_id = ?",
      )
        .bind(match[1], user.id)
        .run();

      return Response.json({
        verified: true,
        simulation: true,
      });
    }

    await db.prepare(
      "DELETE FROM contacts WHERE id = ? AND user_id = ?",
    )
      .bind(match[1], user.id)
      .run();

    return Response.json({ deleted: true });
  }

  // Alert history
  if (path === "/alerts" && method === "GET") {
    const result = await db.prepare(
      `SELECT * FROM alerts
       WHERE user_id = ?
       ORDER BY created DESC LIMIT 50`,
    )
      .bind(user.id)
      .all();

    return Response.json(
      (result.results || []).map(publicAlert),
    );
  }

  // Trigger SOS
  if (path === "/alerts/trigger" && method === "POST") {
    const requestId = text(data.request_id, 8, 80);

    if (!/^[a-zA-Z0-9-]+$/.test(requestId)) {
      fail(422, "Invalid request identifier.");
    }

    if (!["manual", "phrase", "scream"].includes(data.type)) {
      fail(422, "Invalid alert type.");
    }

    const old = await db.prepare(
      "SELECT * FROM alerts WHERE user_id = ? AND request_id = ?",
    )
      .bind(user.id, requestId)
      .first();

    if (old) {
      return Response.json(publicAlert(old));
    }

    let latitude = null;
    let longitude = null;

    if (data.location !== null && data.location !== undefined) {
      latitude = data.location.latitude;
      longitude = data.location.longitude;

      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 ||
        Math.abs(longitude) > 180
      ) {
        fail(422, "Invalid location coordinates.");
      }
    }

    const result = await db.prepare(
      `SELECT id, name, telegram_chat_id
       FROM contacts
       WHERE user_id = ? AND verified = 1`,
    )
      .bind(user.id)
      .all();

    const contacts = result.results || [];

    if (!contacts.length) {
      fail(
        409,
        "Add a contact and verify them before sending an SOS.",
      );
    }

    const id = crypto.randomUUID();
    const created = new Date().toISOString();

    // Reserve the request ID before sending alerts.
    await db.prepare(
      `INSERT INTO alerts
       (id, user_id, request_id, type, created,
        latitude, longitude, status, recipients)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        user.id,
        requestId,
        data.type,
        created,
        latitude,
        longitude,
        "sending",
        "[]",
      )
      .run();

    const message = sosMessage(
      user.name,
      data.type,
      latitude,
      longitude,
    );

    const recipients = await Promise.all(
      contacts.map(async (contact) => {
        const base = {
          contact_id: contact.id,
          name: contact.name,
        };

        if (!contact.telegram_chat_id) {
          return {
            ...base,
            channel: "simulation",
            status: "simulated_delivered",
          };
        }

        try {
          await sendMessage(
            env,
            contact.telegram_chat_id,
            message,
          );

          return {
            ...base,
            channel: "telegram",
            status: "sent",
          };
        } catch (error) {
          return {
            ...base,
            channel: "telegram",
            status: "failed",
            error: String(error.message).slice(0, 160),
          };
        }
      }),
    );

    const status = recipients.some(
      (r) => r.status === "sent",
    )
      ? "sent"
      : recipients.some(
            (r) => r.status === "failed",
          )
        ? "failed"
        : "simulated_delivered";

    await db.prepare(
      "UPDATE alerts SET status = ?, recipients = ? WHERE id = ?",
    )
      .bind(status, JSON.stringify(recipients), id)
      .run();

    const saved = await db.prepare(
      "SELECT * FROM alerts WHERE id = ?",
    )
      .bind(id)
      .first();

    return Response.json(publicAlert(saved), {
      status: 201,
    });
  }

  return null;
}
