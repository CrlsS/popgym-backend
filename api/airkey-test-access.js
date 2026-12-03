import crypto from "node:crypto";

import {
  AIRKEY_TEST_URL,
  airKeyFetch,
  createTrialAccessPayload,
  getAirKeyBaseUrl
} from "../lib/airkey.js";

function verifyInternalToken(actual, expected) {
  if (!actual || !expected) return false;
  const actualBuffer = Buffer.from(actual, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  return actualBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function parseBody(body) {
  if (body && typeof body === "object") return body;
  if (typeof body === "string") return JSON.parse(body);
  return {};
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!verifyInternalToken(req.headers?.["x-popgym-internal-token"], process.env.WEBFLOW_SHARED_TOKEN)) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (getAirKeyBaseUrl() !== AIRKEY_TEST_URL) {
    return res.status(503).json({ error: "Test endpoint cannot use production" });
  }

  let payload;
  try {
    payload = createTrialAccessPayload(parseBody(req.body));
  } catch {
    return res.status(400).json({ error: "Invalid test person" });
  }

  if (process.env.AIRKEY_TEST_ACCESS_ENABLED !== "true") {
    return res.status(200).json({ accepted: true, dryRun: true });
  }

  try {
    const result = await airKeyFetch("/v1/send-a-key/sms", {
      method: "POST",
      body: JSON.stringify(payload)
    });
    return res.status(200).json({
      success: true,
      environment: "test",
      personId: result?.person?.id || null,
      phoneId: result?.phone?.id || null,
      authorizationId: result?.authorization?.id || null
    });
  } catch (error) {
    console.error("AirKey test access failed", { status: error.status || 500 });
    return res.status(502).json({ error: "AirKey test request failed" });
  }
}
