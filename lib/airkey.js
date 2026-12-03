import crypto from "node:crypto";

export const AIRKEY_TEST_URL = "https://integration.api.airkey.evva.com:443/cloud";
export const AIRKEY_PRODUCTION_URL = "https://api.airkey.evva.com:443/cloud";

const ALLOWED_AUTHORIZATION_MINUTES = [0, 5, 10, 15, 20, 30, 40, 45, 50, 55];

function cleanString(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export function getAirKeyBaseUrl() {
  const value = process.env.AIRKEY_API_BASE_URL || AIRKEY_TEST_URL;
  if (![AIRKEY_TEST_URL, AIRKEY_PRODUCTION_URL].includes(value)) {
    throw new Error("Invalid AirKey API base URL");
  }
  if (value === AIRKEY_PRODUCTION_URL && process.env.AIRKEY_ALLOW_PRODUCTION_ACCESS !== "true") {
    throw new Error("AirKey production access is disabled");
  }
  return value;
}

export function getAirKeyApiKey() {
  const key = getAirKeyBaseUrl() === AIRKEY_TEST_URL
    ? process.env.AIRKEY_TEST_API_KEY
    : process.env.AIRKEY_API_KEY;
  if (!key || key.length < 24) throw new Error("AirKey API key is not configured");
  return key;
}

export function getAirKeyAreaId() {
  const value = process.env.AIRKEY_TEST_AREA_ID || "";
  if (!/^\d+$/.test(value)) throw new Error("AirKey test area is not configured");
  return Number(value);
}

export function normalizeSwedishPhone(value) {
  let phone = cleanString(value, 50).replace(/[\s()-]/g, "");
  if (phone.startsWith("0046")) phone = `+46${phone.slice(4)}`;
  if (phone.startsWith("0")) phone = `+46${phone.slice(1)}`;
  if (!/^\+46\d{7,12}$/.test(phone)) throw new Error("Invalid Swedish phone number");
  return phone;
}

function splitName(value) {
  const parts = cleanString(value, 100).split(/\s+/).filter(Boolean);
  if (!parts.length) throw new Error("Name is required");
  return {
    firstName: parts[0].slice(0, 50),
    lastName: (parts.slice(1).join(" ") || parts[0]).slice(0, 50)
  };
}

function floorToAllowedAuthorizationMinute(date) {
  const rounded = new Date(date);
  rounded.setUTCSeconds(0, 0);
  const minute = rounded.getUTCMinutes();
  const allowed = ALLOWED_AUTHORIZATION_MINUTES.filter(value => value <= minute).at(-1) ?? 0;
  rounded.setUTCMinutes(allowed);
  return rounded;
}

export function formatStockholmAuthorizationTime(date) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

export function createTrialAccessPayload(input, now = new Date()) {
  const { firstName, lastName } = splitName(input.name);
  const phoneNumber = normalizeSwedishPhone(input.phone);
  const emailAddress = cleanString(input.email, 50).toLowerCase();
  if (emailAddress && !/^\S+@\S+\.\S+$/.test(emailAddress)) {
    throw new Error("Invalid email address");
  }

  const referenceSource = cleanString(input.reference, 200) || `${emailAddress}|${phoneNumber}`;
  const secondaryIdentification = `POP-${crypto.createHash("sha256")
    .update(referenceSource).digest("hex").slice(0, 20)}`;
  const validFromDate = floorToAllowedAuthorizationMinute(now);
  const validToDate = new Date(validFromDate.getTime() + 7 * 24 * 60 * 60 * 1000);

  return {
    phone: {
      phoneNumber,
      name: `POP Gym ${firstName}`.slice(0, 50)
    },
    person: {
      firstName,
      lastName,
      secondaryIdentification,
      phone: phoneNumber,
      ...(emailAddress ? { emailAddress } : {}),
      countryCode: "SWE",
      correspondenceLanguageCode: "sv-SE",
      comment: "POP Gym provvecka"
    },
    authorization: {
      authorizationInfo: {
        type: "SIMPLE",
        validFrom: formatStockholmAuthorizationTime(validFromDate),
        validTo: formatStockholmAuthorizationTime(validToDate)
      },
      areaId: getAirKeyAreaId(),
      removeAllExistingAuthorizationsForPair: false
    }
  };
}

export async function airKeyFetch(path, options = {}) {
  const response = await fetch(`${getAirKeyBaseUrl()}${path}`, {
    ...options,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-API-Key": getAirKeyApiKey(),
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!response.ok) {
    const error = new Error("AirKey request failed");
    error.status = response.status;
    throw error;
  }
  return data;
}
