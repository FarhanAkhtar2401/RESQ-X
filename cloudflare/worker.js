
import { handleAuth, getSession } from "./auth.js";
import { handleContacts } from "./contacts.js";
import { routeRequest, demoPlaces } from "./routing.js";
import { handleTelegramWebhook } from "./telegram.js";

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function readBody(request) {
  const contentType = request.headers.get("Content-Type") || "";

  if (!contentType.includes("application/json")) {
    fail(415, "Content-Type must be application/json.");
  }

  const raw = await request.text();

  if (raw.length > 1_000_000) {
    fail(413, "Request body is too large.");
  }

  try {
    return JSON.parse(raw);
  } catch {
    fail(400, "Invalid JSON request.");
  }
}

function checkOrigin(request, env) {
  const origin = request.headers.get("Origin");

  if (!origin) return;

  const expected = env.APP_ORIGIN
    ? new URL(env.APP_ORIGIN).origin
    : new URL(request.url).origin;

  if (origin !== expected) {
    fail(403, "Request origin is not allowed.");
  }
}

async function api(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/v1/, "");
  const method = request.method;

  if (!url.pathname.startsWith("/api/v1/")) {
    return json({ error: "Not found." }, 404);
  }

  if (!["GET", "HEAD"].includes(method)) {
    checkOrigin(request, env);
  }

  let data = {};

  if (["POST", "PUT", "PATCH"].includes(method)) {
    data = await readBody(request);
  }

  // Public authentication routes
  const authResponse = await handleAuth(
    request,
    env,
    path,
    method,
    data,
  );

  if (authResponse) return authResponse;

  // Authenticated routes
  const user = await getSession(request, env);

  if (!user) {
    fail(401, "Please sign in to continue.");
  }

  // Contacts and SOS
  const contactResponse = await handleContacts(
    request,
    env,
    path,
    method,
    data,
    user,
  );

  if (contactResponse) return contactResponse;

  // Sample navigation locations
  if (path === "/navigation/places" && method === "GET") {
    return json(demoPlaces);
  }

  // Live and demo routing
  if (path === "/navigation/route" && method === "POST") {
    return json(await routeRequest(data, env));
  }

  return json({ error: "Not found." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    try {
      // Telegram webhook
      if (
        url.pathname === "/telegram/webhook" &&
        request.method === "POST"
      ) {
        return await handleTelegramWebhook(request, env);
      }

      // Health check
      if (url.pathname === "/health") {
        const result = await env.DB.prepare(
          "SELECT 1 AS healthy",
        ).first();

        return json({
          status: "ok",
          database: result?.healthy === 1,
          alerts: env.TELEGRAM_BOT_TOKEN
            ? "telegram"
            : "simulation",
        });
      }

      // Backend API
      if (url.pathname.startsWith("/api/")) {
        return await api(request, env);
      }

      // Frontend static assets
      return await env.ASSETS.fetch(request);
    } catch (error) {
      console.error("RESQ-X Worker error:", error);

      return json(
        {
          error:
            error.status
              ? error.message
              : "Internal server error. Please try again.",
        },
        error.status || 500,
      );
    }
  },
};
