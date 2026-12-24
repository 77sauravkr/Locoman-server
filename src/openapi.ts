// The API contract, served at /api/openapi.json and /api/docs. A test fails when a route
// and this list disagree, so it cannot silently go out of date.
import { version } from "../package.json";

const string = (maxLength?: number) => ({ type: "string", ...(maxLength && { maxLength }) });
const integer = { type: "integer" };
const strings = { type: "array", items: { type: "string" } };
type Schema = Record<string, unknown>;
const body = (properties: Schema, required?: string[]) => ({
  required: true,
  content: { "application/json": { schema: { type: "object", ...(required && { required }), properties } } },
});

const ERRORS: Record<number, string> = {
  400: "Invalid input",
  401: "Not logged in",
  403: "Not allowed",
  404: "Not found",
  409: "Conflict, for example a stale version",
  429: "Rate limit or daily quota reached",
  502: "An outside service failed",
};

interface Operation {
  tags: string[];
  summary: string;
  security?: never[];
  parameters?: object[];
  requestBody?: { required?: boolean; content: Record<string, { schema: Schema & { properties?: Schema } }> };
  responses: Record<string, object>;
}
interface RouteOptions {
  open?: boolean;
  request?: Operation["requestBody"];
  errors?: number[];
  produces?: string;
  query?: string[];
}

const paths: Record<string, Record<string, Operation>> = {};
// `open` routes need no session. `errors` lists the failures beyond 401 and 500.
function route(method: string, path: string, tag: string, summary: string, { open = false, request, errors = [], produces = "application/json", query = [] }: RouteOptions = {}) {
  const params = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: "path", required: true, schema: string() }));
  const parameters = [...params, ...query.map((name) => ({ name, in: "query", required: true, schema: string() }))];
  const codes = open ? errors : [401, ...errors];
  (paths[path] ||= {})[method] = {
    tags: [tag],
    summary,
    ...(open && { security: [] as never[] }),
    ...(parameters.length && { parameters }),
    ...(request && { requestBody: request }),
    responses: {
      200: { description: "Success", content: { [produces]: {} } },
      ...Object.fromEntries(codes.map((code) => [code, { $ref: `#/components/responses/E${code}` }])),
    },
  };
}

const credentials = body({ username: string(64), password: string(72) }, ["username", "password"]);

route("get", "/api/health", "Operations", "Ready: the process and the database work", { open: true });
route("get", "/api/health/live", "Operations", "Alive: the process answers", { open: true });
route("get", "/api/config", "Operations", "Public settings for the web client", { open: true });
route("get", "/api/openapi.json", "Operations", "This document", { open: true });
route("get", "/api/docs", "Operations", "This document as a web page", { open: true, produces: "text/html" });
route("get", "/api/public/trips/{token}", "Public", "A shared trip plan, without private details", { open: true, errors: [404, 429] });

route("post", "/api/auth/register", "Accounts", "Create an account; returns a one-time recovery code", { open: true, request: credentials, errors: [400, 409, 429] });
route("post", "/api/auth/login", "Accounts", "Start a session (HTTP-only cookie)", { open: true, request: credentials, errors: [400, 401, 429] });
route("post", "/api/auth/reset", "Accounts", "Set a new password with the recovery code", {
  open: true,
  request: body({ username: string(64), recoveryCode: string(), newPassword: string(72) }, ["username", "recoveryCode", "newPassword"]),
  errors: [400, 401, 429],
});
route("post", "/api/auth/google", "Accounts", "Sign in with a Google ID token", { open: true, request: body({ credential: string() }, ["credential"]), errors: [400, 401, 404, 429] });
route("post", "/api/auth/logout", "Accounts", "Clear the session cookie", { open: true });
route("get", "/api/auth/me", "Accounts", "The logged-in user");
route("post", "/api/auth/password", "Accounts", "Change password; signs out other devices", { request: body({ currentPassword: string(72), newPassword: string(72) }), errors: [400, 403, 429] });
route("post", "/api/auth/recovery-code", "Accounts", "Make a new recovery code", { request: body({ password: string(72) }), errors: [403, 429] });
route("delete", "/api/auth/account", "Accounts", "Delete the account and its data", { request: body({ password: string(72), confirm: string() }), errors: [403, 429] });

route("get", "/api/chats", "Chats", "List chats");
route("get", "/api/chats/{chatId}", "Chats", "Messages of one chat", { errors: [400, 404] });
route("patch", "/api/chats/{chatId}", "Chats", "Rename a chat", { request: body({ title: string() }, ["title"]), errors: [400, 404] });
route("delete", "/api/chats/{chatId}", "Chats", "Delete a chat", { errors: [400, 404] });
route("post", "/api/chats/{chatId}/messages", "Chats", "Send a message; the reply streams as Server-Sent Events", {
  request: body({
    text: string(4000),
    image: { type: "object", properties: { mimeType: string(), data: string() } },
    location: { type: "object", properties: { lat: { type: "number" }, lng: { type: "number" } } },
  }),
  produces: "text/event-stream",
  errors: [400, 409, 429],
});
route("post", "/api/chats/{chatId}/voice", "Chats", "Send a recording; returns transcript and reply", {
  request: { required: true, content: { "multipart/form-data": { schema: { type: "object", properties: { audio: { type: "string", format: "binary" } } } } } },
  errors: [400, 409, 429, 502],
});

const tripFields = { title: string(100), destination: string(100), startDate: { type: "string", format: "date" } };
const paise = { type: "integer", description: "In paise" };
const expense = body({ description: string(120), amount: paise, original: string(40), paidBy: string(64), splitAmong: strings }, ["description", "amount", "paidBy", "splitAmong"]);
route("get", "/api/trips", "Trips", "Own and shared trips");
route("post", "/api/trips", "Trips", "Create an empty trip", { request: body({ ...tripFields, budgetAmount: paise }, ["destination"]), errors: [400, 409] });
route("post", "/api/trips/generate", "Trips", "Plan a trip with AI", { request: body({ ...tripFields, days: integer, budgetAmount: paise, budget: string(60), interests: string(300), notes: string(6000) }, ["destination", "days"]), errors: [400, 409, 429, 502] });
route("post", "/api/trips/recommend", "Trips", "Suggest destinations", { request: body({ from: string(80), days: integer, budget: string(60), month: string(20), interests: string(300) }), errors: [429, 502] });
route("post", "/api/trips/join", "Group", "Join with an invite token", { request: body({ token: string(64) }, ["token"]), errors: [404, 409, 429] });
route("get", "/api/trips/{id}", "Trips", "One trip", { errors: [404] });
route("patch", "/api/trips/{id}", "Trips", "Edit; plan changes need `version`, packing changes `packingVersion`, as they were when the edit started", {
  request: body({ ...tripFields, budget: paise, version: integer, packingVersion: integer, days: { type: "array", items: { type: "object" } }, people: strings, packing: { type: "array", items: { type: "object" } } }),
  errors: [400, 404, 409],
});
route("delete", "/api/trips/{id}", "Trips", "Delete (owner)", { errors: [403, 404] });
route("post", "/api/trips/{id}/revise", "Trips", "Ask AI for a changed plan; nothing is saved", { request: body({ instruction: string(300) }, ["instruction"]), errors: [400, 404, 429, 502] });
route("post", "/api/trips/{id}/packing", "Trips", "Suggest a packing list", { errors: [404, 429, 502] });
route("get", "/api/trips/{id}/stamp", "Group", "Last change time, to notice others' edits", { errors: [404] });
route("post", "/api/trips/{id}/invite", "Group", "Create an invite link (owner)", { errors: [403, 404] });
route("delete", "/api/trips/{id}/invite", "Group", "Turn the invite link off (owner)", { errors: [403, 404] });
route("delete", "/api/trips/{id}/members/{userId}", "Group", "Remove a member, or leave", { errors: [403, 404] });
route("put", "/api/trips/{id}/items/{itemId}/vote", "Group", "Vote for a place", { errors: [404] });
route("delete", "/api/trips/{id}/items/{itemId}/vote", "Group", "Take the vote back", { errors: [404] });
route("post", "/api/trips/{id}/items/{itemId}/comments", "Group", "Comment on a place", { request: body({ text: string(300) }, ["text"]), errors: [400, 404, 409] });
route("delete", "/api/trips/{id}/comments/{commentId}", "Group", "Delete a comment", { errors: [403, 404] });
route("post", "/api/trips/{id}/public", "Group", "Turn the public page on (owner)", { errors: [403, 404] });
route("delete", "/api/trips/{id}/public", "Group", "Turn the public page off (owner)", { errors: [403, 404] });
route("post", "/api/trips/{id}/expenses", "Budget", "Add an expense (amount in paise)", { request: expense, errors: [400, 404, 409] });
route("put", "/api/trips/{id}/expenses/{expenseId}", "Budget", "Change an expense", { request: expense, errors: [400, 404] });
route("post", "/api/trips/{id}/people", "Budget", "Add a name to split expenses with", { request: body({ name: string(64) }, ["name"]), errors: [400, 404, 409] });
route("delete", "/api/trips/{id}/expenses/{expenseId}", "Budget", "Remove an expense", { errors: [404] });

route("get", "/api/places/weather", "Places", "Seven day forecast", { query: ["q"], errors: [400, 404, 429, 502] });
route("get", "/api/places/locate", "Places", "Coordinates of a place", { query: ["q"], errors: [400, 404, 429, 502] });
route("get", "/api/places/rates", "Places", "Exchange rates", { query: ["base"], errors: [400, 404, 429, 502] });

export const spec = {
  openapi: "3.0.3",
  info: { title: "LocoMan API", version, description: "Travel guide API. Sessions use an HTTP-only cookie named `token`." },
  security: [{ cookie: [] }],
  paths,
  components: {
    securitySchemes: { cookie: { type: "apiKey", in: "cookie", name: "token" } },
    schemas: { Error: { type: "object", required: ["error"], properties: { error: { type: "string" }, requestId: { type: "string" } } } },
    responses: Object.fromEntries(
      Object.entries(ERRORS).map(([code, description]) => [`E${code}`, { description, content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } }]),
    ),
  },
};
