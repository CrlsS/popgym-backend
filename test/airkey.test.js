import assert from "node:assert/strict";
import test from "node:test";

import handler from "../api/airkey-test-access.js";
import {
  AIRKEY_PRODUCTION_URL,
  AIRKEY_TEST_URL,
  airKeyFetch,
  createTrialAccessPayload,
  getAirKeyBaseUrl,
  normalizeSwedishPhone
} from "../lib/airkey.js";

function responseRecorder() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function testPerson() {
  return {
    name: "Test Person",
    email: "test@example.invalid",
    phone: "070-123 45 67",
    reference: "test-order-1"
  };
}

test("normalizes Swedish mobile numbers for AirKey", () => {
  assert.equal(normalizeSwedishPhone("070-123 45 67"), "+46701234567");
  assert.equal(normalizeSwedishPhone("0046 70 123 45 67"), "+46701234567");
});

test("builds a seven-day authorization for the AirKey test area", () => {
  process.env.AIRKEY_TEST_AREA_ID = "7830004850";
  const payload = createTrialAccessPayload(testPerson(), new Date("2026-12-03T16:27:30Z"));
  assert.equal(payload.phone.phoneNumber, "+46701234567");
  assert.equal(payload.person.firstName, "Test");
  assert.match(payload.person.secondaryIdentification, /^POP-[0-9a-f]{20}$/);
  assert.equal(payload.authorization.areaId, 7830004850);
  assert.equal(payload.authorization.authorizationInfo.validFrom, "2026-12-03T17:20");
  assert.equal(payload.authorization.authorizationInfo.validTo, "2026-12-10T17:20");
  assert.equal(payload.authorization.removeAllExistingAuthorizationsForPair, false);
});

test("blocks AirKey production unless it is explicitly enabled", () => {
  process.env.AIRKEY_API_BASE_URL = AIRKEY_PRODUCTION_URL;
  delete process.env.AIRKEY_ALLOW_PRODUCTION_ACCESS;
  assert.throws(() => getAirKeyBaseUrl(), /production access is disabled/);
  process.env.AIRKEY_API_BASE_URL = AIRKEY_TEST_URL;
});

test("sends the API key only in the AirKey request header", async () => {
  process.env.AIRKEY_API_BASE_URL = AIRKEY_TEST_URL;
  process.env.AIRKEY_TEST_API_KEY = "test-key-that-is-long-enough-123";
  const originalFetch = global.fetch;
  let request;
  global.fetch = async (url, options) => {
    request = { url, options };
    return { ok: true, status: 200, text: async () => "{\"total\":4}" };
  };
  try {
    const result = await airKeyFetch("/v1/areas");
    assert.equal(result.total, 4);
    assert.equal(request.url, `${AIRKEY_TEST_URL}/v1/areas`);
    assert.equal(request.options.headers["X-API-Key"], "test-key-that-is-long-enough-123");
  } finally {
    global.fetch = originalFetch;
  }
});

test("test endpoint defaults to dry-run and never calls AirKey", async () => {
  process.env.AIRKEY_API_BASE_URL = AIRKEY_TEST_URL;
  process.env.AIRKEY_TEST_AREA_ID = "7830004850";
  process.env.WEBFLOW_SHARED_TOKEN = "shared-test-token";
  delete process.env.AIRKEY_TEST_ACCESS_ENABLED;
  const res = responseRecorder();
  await handler({
    method: "POST",
    body: testPerson(),
    headers: { "x-popgym-internal-token": "shared-test-token" }
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.dryRun, true);
});

test("test endpoint rejects requests without its internal token", async () => {
  process.env.WEBFLOW_SHARED_TOKEN = "shared-test-token";
  const res = responseRecorder();
  await handler({ method: "POST", body: testPerson(), headers: {} }, res);
  assert.equal(res.statusCode, 401);
});
