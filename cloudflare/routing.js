
import {
  distance,
  lighting,
  shortestPath,
  demoGraph,
  demoPlaces,
  demoRoute,
  ROUTE_EXPLANATION,
} from "../shared/routing.mjs";

export { distance, lighting, shortestPath, demoGraph, demoPlaces };

const PUBLIC_ENDPOINTS = [
  "https://ovp.dresel.systems/api-as/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

const ACTIVITY_AMENITIES = new Set([
  "cafe",
  "restaurant",
  "fast_food",
  "bar",
  "pub",
  "bus_station",
  "library",
  "hospital",
  "clinic",
  "doctors",
  "dentist",
  "pharmacy",
  "school",
  "college",
  "university",
  "kindergarten",
  "police",
  "fire_station",
  "community_centre",
  "place_of_worship",
  "cinema",
  "theatre",
  "marketplace",
  "arts_centre",
  "bank",
  "post_office",
  "social_facility",
]);

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function graphFromOSM(elements) {
  const nodes = {};
  const edges = [];

  // Collect real mapped shops, amenities and public transport platforms.
  // Supports both OSM nodes and ways with geographic centres.
  const points = elements
    .filter((e) => {
      if (!e.tags) return false;

      return (
        Boolean(e.tags.shop) ||
        ACTIVITY_AMENITIES.has(e.tags.amenity) ||
        e.tags.public_transport === "platform"
      );
    })
    .map((e) => {
      const lat = e.lat ?? e.center?.lat;
      const lon = e.lon ?? e.center?.lon;

      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return null;
      }

      return {
        id: `${e.type}/${e.id}`,
        lat,
        lon,
      };
    })
    .filter(Boolean);

  const allNodes = new Map(
    elements
      .filter((e) => e.type === "node")
      .map((n) => [n.id, [n.lat, n.lon]]),
  );

  for (const way of elements.filter(
    (e) => e.type === "way" && e.nodes && e.tags?.highway,
  )) {
    const t = way.tags;

    if (
      [
        "motorway",
        "motorway_link",
        "trunk",
        "trunk_link",
        "construction",
        "proposed",
      ].includes(t.highway) ||
      ["no", "private"].includes(t.foot) ||
      (["no", "private"].includes(t.access) &&
        !["yes", "designated", "permissive"].includes(t.foot))
    ) {
      continue;
    }

    if (
      t.highway === "cycleway" &&
      !["yes", "designated", "permissive"].includes(t.foot)
    ) {
      continue;
    }

    for (let i = 1; i < way.nodes.length; i++) {
      const a = allNodes.get(way.nodes[i - 1]);
      const b = allNodes.get(way.nodes[i]);

      if (!a || !b) continue;

      const from = String(way.nodes[i - 1]);
      const to = String(way.nodes[i]);

      nodes[from] = a;
      nodes[to] = b;

      const midpoint = [
        (a[0] + b[0]) / 2,
        (a[1] + b[1]) / 2,
      ];

      const activity = Math.min(
        1,
        points.filter(
          (p) => distance(midpoint, [p.lat, p.lon]) <= 75,
        ).length / 3,
      );

      const edge = {
        from,
        to,
        length: distance(a, b),
        lit: lighting(t.lit),
        activity,
        name: t.name || t.highway,
      };

      if (t["oneway:foot"] !== "-1") edges.push(edge);

      if (t["oneway:foot"] !== "yes") {
        edges.push({ ...edge, from: to, to: from });
      }

      if (edges.length > 12000) {
        fail(
          422,
          "This area is too dense for the prototype. Choose closer endpoints.",
        );
      }
    }
  }

  return { nodes, edges };
}

async function fetchStreetElements(query, env) {
  let endpoints = PUBLIC_ENDPOINTS;

  if (env.OVERPASS_URL) {
    try {
      const url = new URL(env.OVERPASS_URL);

      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      ) {
        throw new Error();
      }

      endpoints = [url.href];
    } catch {
      fail(
        500,
        "OVERPASS_URL must be an HTTPS interpreter URL without credentials or query parameters.",
      );
    }
  }

  const failures = [];

  for (const endpoint of endpoints) {
    const host = new URL(endpoint).hostname;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25000);

      let response;

      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "RESQ-X-prototype/0.1",
          },
          body: new URLSearchParams({ data: query }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      if (response.status === 429) {
        await response.body?.cancel();

        fail(
          429,
          `${host} rate-limited street-data requests (HTTP 429). Wait before retrying. No alternate service was contacted to bypass this limit.`,
        );
      }

      if (!response.ok) {
        await response.body?.cancel();

        if (response.status >= 400 && response.status < 500) {
          fail(
            502,
            `${host} rejected the street-data request (HTTP ${response.status}).`,
          );
        }

        failures.push(`${host}: HTTP ${response.status}`);
        continue;
      }

      const raw = await response.text();

      if (new TextEncoder().encode(raw).length > 8000000) {
        fail(
          422,
          "This street-data response exceeds 8 MB. Choose closer start and destination points.",
        );
      }

      let data;

      try {
        data = JSON.parse(raw);
      } catch {
        failures.push(`${host}: invalid JSON response`);
        continue;
      }

      if (data?.remark) {
        failures.push(`${host}: query could not complete`);
        continue;
      }

      if (
        !Array.isArray(data?.elements) ||
        data.elements.some((e) => !e || typeof e !== "object")
      ) {
        failures.push(`${host}: invalid street-data response`);
        continue;
      }

      if (data.elements.length > 25000) {
        fail(
          422,
          "This area contains too much street data. Choose closer start and destination points.",
        );
      }

      return { elements: data.elements, endpoint };
    } catch (error) {
      if (error.status) throw error;

      failures.push(
        `${host}: ${error.name === "AbortError" ? "request timed out" : "server could not connect"}`,
      );
    }
  }

  fail(
    503,
    `Street data unavailable. ${failures.join("; ")}. Retry later. Sample routes have not been substituted.`,
  );
}

const cache = new Map();

async function liveGraph(origin, destination, env) {
  if (distance(origin, destination) > 3000) {
    fail(422, "Live journeys are limited to endpoints within 3 km.");
  }

  const south = Math.min(origin[0], destination[0]) - 0.003;
  const north = Math.max(origin[0], destination[0]) + 0.003;
  const west = Math.min(origin[1], destination[1]) - 0.003;
  const east = Math.max(origin[1], destination[1]) + 0.003;

  const bounds = [south, west, north, east]
    .map((v) => Number(v.toFixed(4)))
    .join(",");

  const cached = cache.get(bounds);

  if (cached && Date.now() - cached.time < 3600000) {
    return cached.graph;
  }

  const query = `[out:json][timeout:20][maxsize:33554432];
way[highway][highway!~"^(motorway|motorway_link|trunk|trunk_link|construction|proposed)$"](${bounds})->.roads;
.roads out body;
node(w.roads);
out skel qt;
(
  node[shop](${bounds});
  way[shop](${bounds});
  node[amenity](${bounds});
  way[amenity](${bounds});
  node[public_transport=platform](${bounds});
  way[public_transport=platform](${bounds});
);
out center tags;`;

  const { elements, endpoint } = await fetchStreetElements(
    query,
    env,
  );

  const graph = graphFromOSM(elements);

  graph.source = {
    provider: "OpenStreetMap / Overpass",
    endpoint,
    fetchedAt: new Date().toISOString(),
  };

  if (!Object.keys(graph.nodes).length) {
    fail(422, "No walkable streets were found in this area.");
  }

  if (cache.size >= 10) {
    cache.delete(cache.keys().next().value);
  }

  cache.set(bounds, { time: Date.now(), graph });

  return graph;
}

function coordinates(value) {
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    !value.every(Number.isFinite) ||
    Math.abs(value[0]) > 85 ||
    Math.abs(value[1]) > 179.9
  ) {
    fail(422, "Enter valid latitude and longitude coordinates.");
  }

  return value;
}

export async function routeRequest(data, env) {
  let graph;
  let start;
  let end;
  const mode = data.mode;

  if (mode === "demo") {
    return demoRoute(data.origin, data.destination);
  }

  if (mode === "live") {
    const origin = coordinates(data.origin);
    const destination = coordinates(data.destination);

    graph = await liveGraph(origin, destination, env);

    const ids = Object.keys(graph.nodes);

    const nearest = (point) =>
      ids.reduce((best, id) =>
        distance(point, graph.nodes[id]) <
        distance(point, graph.nodes[best])
          ? id
          : best,
      );

    start = nearest(origin);
    end = nearest(destination);

    if (
      distance(origin, graph.nodes[start]) > 250 ||
      distance(destination, graph.nodes[end]) > 250
    ) {
      fail(
        422,
        "A selected location is more than 250 m from the available walking network.",
      );
    }
  } else {
    fail(422, "Choose live or demo routing.");
  }

  if (start === end) {
    fail(422, "Choose different start and destination points.");
  }

  return {
    mode,
    source: graph.source,
    shortest: shortestPath(graph, start, end, false),
    weighted: shortestPath(graph, start, end, true),
    network: graph,
    attribution: "© OpenStreetMap contributors",
    explanation: ROUTE_EXPLANATION,
  };
}
