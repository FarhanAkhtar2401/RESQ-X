
const failures = new Map();

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });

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

function randomHex(bytes) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function derive(password, salt) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: new TextEncoder().encode(salt),
      iterations: 210000,
      hash: "SHA-256",
    },
    key,
    256,
  );

  return Array.from(new Uint8Array(bits), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function equalHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length)
    return false;

  let difference = 0;
  for (let i = 0; i < a.length; i++) {
    difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return difference === 0;
}

function sessionToken(request) {
  const cookie = request.headers.get("Cookie") || "";
  return cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("resqx_session="))
    ?.slice("resqx_session=".length);
}

function sessionCookie(token, maxAge = 604800) {
  return `resqx_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}; Secure`;
}

export async function getSession(request, env) {
  const token = sessionToken(request);
  if (!token) return null;

  const row = await env.DB.prepare(
    `SELECT users.id, users.name, users.email
     FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token = ? AND sessions.expires > ?`,
  )
    .bind(token, Date.now())
    .first();

  return row || null;
}

export async function handleAuth(request, env, path, method, data = {}) {
  if (path === "/auth/demo" && method === "POST") {
    const id = crypto.randomUUID();

    await env.DB.prepare(
      "INSERT INTO users VALUES (?, ?, ?, ?, ?, ?)",
    )
      .bind(id, "Explorer", null, null, null, new Date().toISOString())
      .run();

    const token = randomHex(32);

    await env.DB.prepare(
      "INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)",
    )
      .bind(token, id, Date.now() + 7 * 86400000)
      .run();

    return json(
      { id, name: "Explorer", email: null },
      201,
      { "Set-Cookie": sessionCookie(token) },
    );
  }

  if (
    ["/auth/register", "/auth/login"].includes(path) &&
    method === "POST"
  ) {
    const email = text(data.email, 3, 254).toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      fail(422, "Enter a valid email address.");

    if (
      typeof data.password !== "string" ||
      data.password.length < 10 ||
      data.password.length > 128
    ) {
      fail(422, "Use a password with 10–128 characters.");
    }

    const key = request.headers.get("CF-Connecting-IP") || "unknown";
    const recent = failures.get(key);

    if (recent && recent.count >= 10 && Date.now() - recent.time < 900000)
      fail(429, "Too many attempts. Try again in 15 minutes.");

    let user = await env.DB.prepare(
      "SELECT * FROM users WHERE email = ?",
    )
      .bind(email)
      .first();

    if (path.endsWith("/register")) {
      if (user)
        fail(409, "An account with this email already exists.");

      const name = text(data.name, 1, 60);
      const salt = randomHex(16);
      const hash = await derive(data.password, salt);
      const id = crypto.randomUUID();

      await env.DB.prepare(
        "INSERT INTO users VALUES (?, ?, ?, ?, ?, ?)",
      )
        .bind(
          id,
          name,
          email,
          hash,
          salt,
          new Date().toISOString(),
        )
        .run();

      user = { id, name, email };
    } else {
      const candidate = await derive(
        data.password,
        user?.salt || "invalid-session-salt",
      );

      if (!user?.hash || !equalHex(candidate, user.hash)) {
        if (failures.size > 1000) failures.clear();

        failures.set(key, {
          count:
            (recent && Date.now() - recent.time < 900000
              ? recent.count
              : 0) + 1,
          time: Date.now(),
        });

        fail(401, "Email or password is incorrect.");
      }

      failures.delete(key);
    }

    const token = randomHex(32);

    await env.DB.prepare(
      "INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)",
    )
      .bind(token, user.id, Date.now() + 7 * 86400000)
      .run();

    return json(
      { id: user.id, name: user.name, email: user.email },
      200,
      { "Set-Cookie": sessionCookie(token) },
    );
  }

  if (path === "/auth/me" && method === "GET") {
    return json(await getSession(request, env));
  }

  if (path === "/auth/logout" && method === "POST") {
    const token = sessionToken(request);

    if (token) {
      await env.DB.prepare(
        "DELETE FROM sessions WHERE token = ?",
      )
        .bind(token)
        .run();
    }

    return json(
      { success: true },
      200,
      { "Set-Cookie": sessionCookie("", 0) },
    );
  }

  return null;
}
