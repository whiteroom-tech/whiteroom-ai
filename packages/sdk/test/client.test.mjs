// Runs against the built SDK (npm run build first; CI builds before testing).
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { WhiteRoomClient, WhiteRoomError } from "../dist/index.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

/** A client whose every request gets `res()`; `calls` holds what was sent. */
function client(res) {
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return res(); };
  return { c: new WhiteRoomClient({ baseUrl: "https://proxy.example.test", apiKey: "sk-placeholder" }), calls };
}

test("an error that isn't JSON (a gateway's HTML 502) is still a WhiteRoomError", async () => {
  const { c } = client(() => new Response("<html>Bad Gateway</html>", { status: 502 }));
  await assert.rejects(c.tokenLogin("placeholder"), (err) => err instanceof WhiteRoomError && err.status === 502 && err.message === "Request failed (502)");
});

test("a JSON error keeps its own message", async () => {
  const { c } = client(() => new Response(JSON.stringify({ error: "Invalid fleet token" }), { status: 401 }));
  await assert.rejects(c.tokenLogin("placeholder"), (err) => err instanceof WhiteRoomError && err.status === 401 && err.message === "Invalid fleet token");
});

test("a 200 that isn't JSON is a WhiteRoomError too", async () => {
  const { c } = client(() => new Response("ok", { status: 200 }));
  await assert.rejects(c.tokenLogin("placeholder"), (err) => err instanceof WhiteRoomError && err.status === 200);
});

test("a JSON error without a text message keeps its whole body", async () => {
  const sent = { error: { message: "Over the limit" }, whiteroom: { reason: "quota", resetAt: "2030-01-01T00:00:00.000Z" } };
  const { c } = client(() => new Response(JSON.stringify(sent), { status: 429 }));
  await assert.rejects(c.tokenLogin("placeholder"), (err) => {
    assert.ok(err instanceof WhiteRoomError);
    assert.deepEqual(err.body, sent);
    assert.equal(err.message, "Request failed (429)");
    return true;
  });
});

test("a redirect isn't followed (the API key stays with baseUrl) and says what to fix", async () => {
  const { c, calls } = client(() => new Response(null, { status: 307, headers: { location: "https://elsewhere.example.test/" } }));
  await assert.rejects(c.tokenLogin("placeholder"), (err) => err instanceof WhiteRoomError && err.status === 307 && /redirect/.test(err.message));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.redirect, "manual");
});

test("a browser's hidden redirect (status 0, opaqueredirect) says the same", async () => {
  const hidden = Object.defineProperties(new Response(null), { type: { value: "opaqueredirect" }, status: { value: 0 }, ok: { value: false } });
  const { c } = client(() => hidden);
  await assert.rejects(c.tokenLogin("placeholder"), (err) => err instanceof WhiteRoomError && /redirect/.test(err.message));
});
