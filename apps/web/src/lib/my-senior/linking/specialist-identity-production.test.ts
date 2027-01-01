import assert from "node:assert/strict";
import { createHash, createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  PRODUCTION_ASK_ISSUER,
  PRODUCTION_SENIOR_AUDIENCE,
  productionLinkingStatus,
  redeemProductionSpecialistAssertion,
  type ProductionConsumePorts,
} from "./specialist-identity-production";
import {
  ASK_HANDOFF_ORIGIN,
  ASK_MINT_URL,
  HANDOFF_NONCE_COOKIE,
  arriveSpecialistHandoff,
  beginSpecialistHandoff,
  handoffNonceHash,
} from "./specialist-identity-handoff";
import type { ConsumeSessionIssuePorts } from "./specialist-identity-session";
import { ASK_MY_TRUSTHUB_URL, HANDOFF_ERROR_COPY, handoffErrorCopy } from "./handoff-error-copy";
import { brand } from "../../../config/brand";

const NOW = 1_700_000_000_000;
const COOKIE = "cookie-value";

function pair() {
  const generated = generateKeyPairSync("ed25519");
  return {
    privatePkcs8: generated.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    publicSpki: generated.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
}

function nonceHash(cookie: string): string {
  return createHash("sha256").update(cookie).digest("hex");
}

function signed(publicSpki: string, privatePkcs8: string, overrides: Record<string, unknown> = {}) {
  const claims = {
    aud: PRODUCTION_SENIOR_AUDIENCE,
    centralExp: NOW + 60 * 60 * 1000,
    contract: "mth-specialist-identity/1",
    email: "person@example.com",
    emailVerified: true,
    exp: NOW + 60_000,
    iat: NOW,
    iss: PRODUCTION_ASK_ISSUER,
    jti: "jti-real",
    keyId: "mth-specialist-identity/1",
    nonceHash: nonceHash(COOKIE),
    purpose: "senior.workspace:continue",
    sub: "ask-subject",
    unlink: false,
    ...overrides,
  };
  const body = JSON.stringify(claims);
  const key = createPrivateKey({
    key: Buffer.from(privatePkcs8, "base64"),
    format: "der",
    type: "pkcs8",
  });
  return {
    assertion: body,
    signature: sign(null, Buffer.from(body), key).toString("base64"),
    nonceCookie: COOKIE,
  };
}

function ports(seed?: {
  tombstone?: "clear" | "replay" | "error";
  link?: "clear" | "absent" | "revoked" | "error";
  email?: "absent" | "exists" | "error";
  provision?: "ready" | "revoked" | "email_exists" | "error";
}): ProductionConsumePorts & { seen: string[]; provisionCalls: number; emailCalls: number } {
  const seen: string[] = [];
  let provisionCalls = 0;
  let emailCalls = 0;
  let linked = seed?.link !== "absent";
  const store = {
    seen,
    get provisionCalls() {
      return provisionCalls;
    },
    get emailCalls() {
      return emailCalls;
    },
    async tombstoneDecision() {
      return seed?.tombstone ?? "clear";
    },
    async linkRevocation() {
      if (seed?.link === "revoked" || seed?.link === "error") return seed.link;
      return linked ? "clear" : "absent";
    },
    async matchingSeniorAccount() {
      emailCalls += 1;
      return seed?.email ?? "absent";
    },
    async provisionFirstAccount() {
      provisionCalls += 1;
      const outcome = seed?.provision ?? "ready";
      if (outcome === "ready") linked = true;
      return outcome;
    },
    async consumeJti(_askSub: string, jti: string) {
      if (seen.includes(jti)) return "replay";
      seen.push(jti);
      return "new";
    },
  };
  return store;
}

function enabled(publicSpki: string) {
  return {
    SENIOR_SPECIALIST_HANDOFF_ENABLED: "true",
    MTH_SPECIALIST_IDENTITY_VERIFY_KEY: publicSpki,
  };
}

test("synthetic mode off with a real Ed25519 key redeems a production assertion", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  assert.equal(productionLinkingStatus(env).ok, true);
  const store = ports();
  const result = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8),
    env,
    store,
    NOW,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.redeemed, true);
  assert.equal(result.body.askSub, "ask-subject");
  assert.equal(result.body.sessionExpiresAt, NOW + 60 * 60 * 1000);
  assert.equal(result.body.seniorAccessExpiresAt, NOW + 600 * 1000);
  assert.ok(Number(result.body.seniorAccessExpiresAt) <= Number(result.body.sessionExpiresAt));
  assert.equal(store.provisionCalls, 0);
  assert.deepEqual(store.seen, ["jti-real"]);
  const production = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-prod" }),
    { ...env, VERCEL_ENV: "production" },
    ports(),
    NOW,
  );
  assert.equal(production.status, 200);
  assert.notEqual(production.body.reason, "synthetic_disabled");
});

test("synthetic mode off fails closed when the linking flag or verification key is missing", async () => {
  const keys = pair();
  const store = ports();
  const missingFlag = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8),
    { MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki },
    store,
    NOW,
  );
  assert.equal(missingFlag.status, 404);
  assert.equal(missingFlag.body.reason, "linking_disabled");
  const missingKey = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8),
    { SENIOR_SPECIALIST_HANDOFF_ENABLED: "true" },
    store,
    NOW,
  );
  assert.equal(missingKey.status, 503);
  assert.equal(missingKey.body.reason, "linking_unconfigured");
  const invalidKey = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8),
    { SENIOR_SPECIALIST_HANDOFF_ENABLED: "true", MTH_SPECIALIST_IDENTITY_VERIFY_KEY: "not-a-key" },
    store,
    NOW,
  );
  assert.equal(invalidKey.status, 503);
  assert.equal(invalidKey.body.reason, "linking_unconfigured");
  assert.equal(store.seen.length, 0);
  assert.equal(store.provisionCalls, 0);
});

test("a replayed jti or a revoked ask_sub is refused", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const assertion = signed(keys.publicSpki, keys.privatePkcs8);
  const store = ports();
  assert.equal((await redeemProductionSpecialistAssertion(assertion, env, store, NOW)).status, 200);
  const replay = await redeemProductionSpecialistAssertion(assertion, env, store, NOW);
  assert.equal(replay.status, 401);
  assert.equal(replay.body.reason, "replayed");
  const tombstoned = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-tombstone" }),
    env,
    ports({ tombstone: "replay" }),
    NOW,
  );
  assert.equal(tombstoned.status, 401);
  assert.equal(tombstoned.body.reason, "replayed");
  const revoked = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-revoked", sub: "revoked-subject" }),
    env,
    ports({ link: "revoked" }),
    NOW,
  );
  assert.equal(revoked.status, 401);
  assert.equal(revoked.body.reason, "revoked");
  const wrongNonce = await redeemProductionSpecialistAssertion(
    {
      ...signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-nonce" }),
      nonceCookie: "other-cookie",
    },
    env,
    ports(),
    NOW,
  );
  assert.equal(wrongNonce.status, 403);
  assert.equal(wrongNonce.body.reason, "browser_mismatch");
});

test("an expired or invalid centralExp is rejected and does not open an account", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const store = ports({ link: "absent" });
  const expired = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, {
      jti: "jti-central-expired",
      centralExp: NOW - 120_000,
    }),
    env,
    store,
    NOW,
  );
  assert.equal(expired.status, 403);
  assert.equal(expired.body.reason, "expired");
  const invalid = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-central-invalid", centralExp: "later" }),
    env,
    store,
    NOW,
  );
  assert.equal(invalid.status, 403);
  assert.equal(invalid.body.reason, "claims_rejected");
  assert.equal(store.provisionCalls, 0);
  assert.equal(store.emailCalls, 0);
  assert.deepEqual(store.seen, []);
});

test("a first-time user is provisioned only after the assertion checks, and an existing email is not linked", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const created = ports({ link: "absent", email: "absent" });
  const opened = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-first", sub: "ask-first" }),
    env,
    created,
    NOW,
  );
  assert.equal(opened.status, 200);
  assert.equal(opened.body.accountOutcome, "new_specialist_account");
  assert.equal(created.provisionCalls, 1);
  assert.equal(created.emailCalls, 1);
  assert.deepEqual(created.seen, ["jti-first"]);
  const collision = ports({ link: "absent", email: "exists" });
  const blocked = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, {
      jti: "jti-email",
      sub: "ask-email",
      email: "taken@example.com",
    }),
    env,
    collision,
    NOW,
  );
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.reason, "proof_required");
  assert.equal(blocked.body.accountOutcome, "proof_screen");
  assert.equal(blocked.body.specialistLoginRequired, true);
  assert.equal(blocked.body.createsConsumerAccount, false);
  assert.equal(blocked.body.emailLookup, "refused");
  assert.equal(collision.provisionCalls, 0);
  assert.deepEqual(collision.seen, []);
  const replayStore = ports({ link: "absent" });
  const assertion = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-replay-first",
    sub: "ask-replay",
  });
  assert.equal(
    (await redeemProductionSpecialistAssertion(assertion, env, replayStore, NOW)).status,
    200,
  );
  const replay = await redeemProductionSpecialistAssertion(assertion, env, replayStore, NOW);
  assert.equal(replay.status, 401);
  assert.equal(replay.body.reason, "replayed");
  assert.equal(replayStore.provisionCalls, 1);
});

test("production redeem provisions through the existing flow and does not read auth.users", () => {
  const admin = readFileSync(new URL("./specialist-revocation-admin.ts", import.meta.url), "utf8");
  const consume = admin.slice(
    admin.indexOf("export function productionConsumePorts"),
    admin.length,
  );
  assert.match(consume, /provisionSpecialist/);
  assert.match(consume, /mth_auth_email_exists/);
  assert.match(consume, /mth_acquire_provision_lease/);
  assert.match(consume, /mth_link_new_specialist_account/);
  assert.match(consume, /session_generation: 0/);
  assert.match(consume, /productionSessionIssuePorts/);
  assert.match(consume, /generateLink/);
  assert.doesNotMatch(consume, /from\(["']auth\.users["']\)/);
  assert.doesNotMatch(consume, /SELECT[\s\S]{0,80}auth\.users/i);
  const route = readFileSync(
    new URL("../../../app/api/specialist-identity/consume/route.ts", import.meta.url),
    "utf8",
  );
  const complete = readFileSync(
    new URL("./specialist-identity-complete.ts", import.meta.url),
    "utf8",
  );
  assert.equal(route.includes("Date.now()"), true);
  assert.equal(route.includes("request.json()"), true);
  assert.equal(route.includes("NextResponse.json"), true);
  assert.equal(route.includes("centralSessionExpiresAt"), false);
  assert.equal(route.includes("completeProductionSpecialistConsume"), true);
  assert.equal(complete.includes("issueConsumeSession"), true);
  assert.equal(complete.includes("Date.now()"), true);
});

test("a Move-audience assertion is rejected and the Senior flag is the only linking gate", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const moved = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, {
      aud: "https://www.movetrusthub.com",
      jti: "jti-move-aud",
    }),
    env,
    ports({ link: "absent" }),
    NOW,
  );
  assert.equal(moved.status, 403);
  assert.equal(moved.body.reason, "audience_rejected");
  const moveFlagOnly = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-move-flag" }),
    {
      MY_TRUSTHUB_SPECIALIST_HANDOFF_ENABLED: "true",
      MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki,
    },
    ports(),
    NOW,
  );
  assert.equal(moveFlagOnly.status, 404);
  assert.equal(moveFlagOnly.body.reason, "linking_disabled");
  const flagOne = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-flag-one" }),
    {
      SENIOR_SPECIALIST_HANDOFF_ENABLED: "1",
      MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki,
    },
    ports(),
    NOW,
  );
  assert.equal(flagOne.status, 404);
  assert.equal(flagOne.body.reason, "linking_disabled");
  const production = readFileSync(
    new URL("./specialist-identity-production.ts", import.meta.url),
    "utf8",
  );
  assert.equal(production.includes("MY_TRUSTHUB_SPECIALIST_HANDOFF_ENABLED"), false);
  assert.equal(production.includes("SENIOR_SPECIALIST_HANDOFF_ENABLED"), true);
  assert.equal(production.includes("https://www.seniortrusthub.com"), true);
  assert.equal(production.includes("https://www.movetrusthub.com"), false);
  assert.equal(production.includes("https://www.insurancetrusthub.com"), false);
  assert.equal(production.includes("senior.workspace:continue"), true);
});

test("an Insurance-audience assertion is rejected", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const insured = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, {
      aud: "https://www.insurancetrusthub.com",
      jti: "jti-insurance-aud",
    }),
    env,
    ports({ link: "absent" }),
    NOW,
  );
  assert.equal(insured.status, 403);
  assert.equal(insured.body.reason, "audience_rejected");
});

test("Lender, Contractor, and Investor audiences are rejected", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  for (const [aud, jti] of [
    ["https://www.lendertrusthub.com", "jti-lender-aud"],
    ["https://www.contractortrusthub.com", "jti-contractor-aud"],
    ["https://www.investortrusthub.com", "jti-investor-aud"],
  ] as const) {
    const refused = await redeemProductionSpecialistAssertion(
      signed(keys.publicSpki, keys.privatePkcs8, { aud, jti }),
      env,
      ports({ link: "absent" }),
      NOW,
    );
    assert.equal(refused.status, 403);
    assert.equal(refused.body.reason, "audience_rejected");
  }
});

test("flag off returns 404 linking_disabled", async () => {
  const keys = pair();
  const denied = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-flag-off" }),
    { MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki },
    ports(),
    NOW,
  );
  assert.equal(denied.status, 404);
  assert.equal(denied.body.reason, "linking_disabled");
});

test("a missing verify key returns 503 linking_unconfigured", async () => {
  const keys = pair();
  const denied = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-missing-key" }),
    { SENIOR_SPECIALIST_HANDOFF_ENABLED: "true" },
    ports(),
    NOW,
  );
  assert.equal(denied.status, 503);
  assert.equal(denied.body.reason, "linking_unconfigured");
});

test("an invalid verify key returns 503 linking_unconfigured", async () => {
  const keys = pair();
  const denied = await redeemProductionSpecialistAssertion(
    signed(keys.publicSpki, keys.privatePkcs8, { jti: "jti-invalid-key" }),
    { SENIOR_SPECIALIST_HANDOFF_ENABLED: "true", MTH_SPECIALIST_IDENTITY_VERIFY_KEY: "not-a-key" },
    ports(),
    NOW,
  );
  assert.equal(denied.status, 503);
  assert.equal(denied.body.reason, "linking_unconfigured");
});

const HANDOFF_NOW = NOW;
const SENIOR_USER = "11111111-1111-4111-8111-111111111111";

function sessionPorts(): ConsumeSessionIssuePorts {
  return {
    async loadActiveLink() {
      return {
        ok: true,
        link: {
          seniorUserId: SENIOR_USER,
          sessionGeneration: 0,
          appMetadata: { session_generation: 0 },
        },
      };
    },
    async writeAppMetadata() {
      return "ok";
    },
    async mintAndVerify(input) {
      return {
        ok: true,
        cookies: [{ name: "sb-wiuiwgbablgyssuxrjho-auth-token", value: "signed-jwt" }],
        userId: input.seniorUserId,
        sessionGeneration: input.sessionGeneration,
      };
    },
  };
}

function nonceCleared(
  cookies: Array<{ name: string; value: string; options?: Record<string, unknown> }>,
) {
  const cleared = cookies.find((cookie) => cookie.name === HANDOFF_NONCE_COOKIE);
  assert.equal(cleared?.value, "");
  assert.equal(cleared?.options?.maxAge, 0);
  assert.equal(cleared?.options?.path, "/");
  assert.equal(cleared?.options?.httpOnly, true);
  assert.equal(cleared?.options?.secure, true);
  assert.equal(cleared?.options?.sameSite, "none");
  assert.equal(cleared?.options?.domain, undefined);
}

function arriveRequest(input: {
  assertion: string;
  signature: string;
  nonce: string;
  cookie?: string | null;
  origin?: string | null;
}) {
  const body = new URLSearchParams({
    assertion: input.assertion,
    signature: input.signature,
    nonce: input.nonce,
  });
  const headers = new Headers({
    "content-type": "application/x-www-form-urlencoded",
  });
  if (input.origin !== null) headers.set("origin", input.origin ?? ASK_HANDOFF_ORIGIN);
  if (input.cookie) headers.set("cookie", `${HANDOFF_NONCE_COOKIE}=${input.cookie}`);
  return new Request("https://www.seniortrusthub.com/api/specialist-identity/arrive", {
    method: "POST",
    headers,
    body,
  });
}

test("begin refuses a disabled flag and otherwise sets a hashed nonce cookie", () => {
  const disabled = beginSpecialistHandoff({
    requestUrl: "https://www.seniortrusthub.com/api/specialist-identity/begin?return=ask",
    env: {},
    nonce: "should-not-be-used",
  });
  assert.equal(disabled.status, 303);
  assert.match(disabled.location, /\/my-senior\/handoff-error\?reason=linking_disabled/);
  assert.equal(disabled.cookies.length, 0);
  assert.equal(disabled.headers["Cache-Control"], "no-store");
  assert.equal(disabled.headers["Referrer-Policy"], "no-referrer");

  const keys = pair();
  const nonce = "handoff-nonce-value-for-begin-test-0001";
  const started = beginSpecialistHandoff({
    requestUrl: "https://www.seniortrusthub.com/api/specialist-identity/begin?return=ask",
    env: enabled(keys.publicSpki),
    nonce,
  });
  assert.equal(started.status, 303);
  const mint = new URL(started.location);
  assert.equal(`${mint.origin}${mint.pathname}`, ASK_MINT_URL);
  assert.equal(mint.searchParams.get("hub"), "senior");
  assert.equal(mint.searchParams.get("nonce"), nonce);
  assert.equal(started.cookies.length, 1);
  assert.equal(started.cookies[0]?.name, HANDOFF_NONCE_COOKIE);
  assert.equal(started.cookies[0]?.value, handoffNonceHash(nonce));
  assert.notEqual(started.cookies[0]?.value, nonce);
  assert.equal(started.cookies[0]?.options?.httpOnly, true);
  assert.equal(started.cookies[0]?.options?.secure, true);
  assert.equal(started.cookies[0]?.options?.sameSite, "none");
  assert.equal(started.cookies[0]?.options?.path, "/");
  assert.equal(started.cookies[0]?.options?.maxAge, 120);
  assert.equal(started.cookies[0]?.options?.domain, undefined);
  assert.equal(started.headers["Cache-Control"], "no-store");
  assert.equal(started.headers["Referrer-Policy"], "no-referrer");
  const generated = beginSpecialistHandoff({
    requestUrl: "https://www.seniortrusthub.com/api/specialist-identity/begin?return=ask",
    env: enabled(keys.publicSpki),
  });
  const generatedNonce = new URL(generated.location).searchParams.get("nonce") ?? "";
  assert.equal(Buffer.from(generatedNonce, "base64url").length, 32);
  assert.equal(generated.cookies[0]?.value, handoffNonceHash(generatedNonce));
});

test("begin refuses a missing, empty, or invalid verify key without setting the nonce cookie", () => {
  const keys = pair();
  for (const env of [
    { SENIOR_SPECIALIST_HANDOFF_ENABLED: "true" },
    { SENIOR_SPECIALIST_HANDOFF_ENABLED: "true", MTH_SPECIALIST_IDENTITY_VERIFY_KEY: "" },
    { SENIOR_SPECIALIST_HANDOFF_ENABLED: "true", MTH_SPECIALIST_IDENTITY_VERIFY_KEY: "   " },
    { SENIOR_SPECIALIST_HANDOFF_ENABLED: "true", MTH_SPECIALIST_IDENTITY_VERIFY_KEY: "not-a-key" },
  ]) {
    const refused = beginSpecialistHandoff({
      requestUrl: "https://www.seniortrusthub.com/api/specialist-identity/begin?return=ask",
      env,
      nonce: "should-not-be-used",
    });
    assert.equal(refused.status, 303);
    assert.match(refused.location, /\/my-senior\/handoff-error\?reason=linking_unconfigured/);
    assert.equal(refused.cookies.length, 0);
    assert.equal(refused.headers["Cache-Control"], "no-store");
    assert.equal(refused.headers["Referrer-Policy"], "no-referrer");
  }
  const ready = beginSpecialistHandoff({
    requestUrl: "https://www.seniortrusthub.com/api/specialist-identity/begin?return=ask",
    env: enabled(keys.publicSpki),
    nonce: "handoff-nonce-value-for-begin-test-0002",
  });
  assert.equal(ready.cookies.length, 1);
});

test("arrive success sets a session and redirects to /my-senior", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const assertion = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-arrive-ok",
    nonceHash: handoffNonceHash(COOKIE),
  });
  const result = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: assertion.assertion,
      signature: assertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(result.status, 303);
  assert.equal(new URL(result.location).pathname, "/my-senior");
  assert.equal(result.reason, null);
  nonceCleared(result.cookies);
  assert.equal(
    result.cookies.some(
      (cookie) =>
        cookie.name === "sb-wiuiwgbablgyssuxrjho-auth-token" && cookie.value === "signed-jwt",
    ),
    true,
  );
  assert.equal(result.headers["Cache-Control"], "no-store");
  assert.equal(result.headers["Referrer-Policy"], "no-referrer");
});

test("arrive refuses missing cookie, nonce mismatch, origin, expiry, replay, audience, revoked, disabled, and proof_required", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const base = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-arrive-base",
    nonceHash: handoffNonceHash(COOKIE),
  });

  const missingCookie = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: base.assertion,
      signature: base.signature,
      nonce: COOKIE,
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(missingCookie.reason, "cookie_missing");
  assert.match(missingCookie.location, /reason=cookie_missing/);
  nonceCleared(missingCookie.cookies);
  assert.equal(
    missingCookie.cookies.some((cookie) => cookie.name.startsWith("sb-")),
    false,
  );

  const cookieMismatch = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: base.assertion,
      signature: base.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash("other-nonce"),
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(cookieMismatch.reason, "cookie_mismatch");
  nonceCleared(cookieMismatch.cookies);

  const assertionMismatch = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: signed(keys.publicSpki, keys.privatePkcs8, {
        jti: "jti-arrive-nonce",
        nonceHash: handoffNonceHash("different-nonce"),
      }).assertion,
      signature: signed(keys.publicSpki, keys.privatePkcs8, {
        jti: "jti-arrive-nonce",
        nonceHash: handoffNonceHash("different-nonce"),
      }).signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(assertionMismatch.reason, "browser_mismatch");
  nonceCleared(assertionMismatch.cookies);

  const wrongOrigin = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: base.assertion,
      signature: base.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
      origin: "https://evil.example",
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(wrongOrigin.reason, "origin_rejected");
  nonceCleared(wrongOrigin.cookies);

  const nullOrigin = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: base.assertion,
      signature: base.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
      origin: "null",
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(nullOrigin.reason, "origin_rejected");
  nonceCleared(nullOrigin.cookies);

  const missingOrigin = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: base.assertion,
      signature: base.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
      origin: null,
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(missingOrigin.reason, "origin_rejected");
  nonceCleared(missingOrigin.cookies);

  const expiredAssertion = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-arrive-expired",
    nonceHash: handoffNonceHash(COOKIE),
    exp: HANDOFF_NOW - 120_000,
    iat: HANDOFF_NOW - 180_000,
    centralExp: HANDOFF_NOW - 60_000,
  });
  const expired = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: expiredAssertion.assertion,
      signature: expiredAssertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(expired.reason, "expired");
  nonceCleared(expired.cookies);

  const replayStore = ports();
  const replayAssertion = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-arrive-replay",
    nonceHash: handoffNonceHash(COOKIE),
  });
  const first = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: replayAssertion.assertion,
      signature: replayAssertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: replayStore,
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(first.reason, null);
  const replay = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: replayAssertion.assertion,
      signature: replayAssertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: replayStore,
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(replay.reason, "replayed");
  nonceCleared(replay.cookies);

  const badSignature = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: base.assertion,
      signature: `${base.signature.slice(0, -2)}aa`,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(badSignature.reason, "signature_rejected");
  nonceCleared(badSignature.cookies);

  const wrongAudienceAssertion = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-arrive-aud",
    nonceHash: handoffNonceHash(COOKIE),
    aud: "https://www.movetrusthub.com",
  });
  const wrongAudience = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: wrongAudienceAssertion.assertion,
      signature: wrongAudienceAssertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(wrongAudience.reason, "audience_rejected");
  nonceCleared(wrongAudience.cookies);

  const revokedAssertion = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-arrive-revoked",
    nonceHash: handoffNonceHash(COOKIE),
    sub: "revoked-subject",
  });
  const revoked = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: revokedAssertion.assertion,
      signature: revokedAssertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: ports({ link: "revoked" }),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(revoked.reason, "revoked");
  nonceCleared(revoked.cookies);

  const disabled = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: base.assertion,
      signature: base.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env: { MTH_SPECIALIST_IDENTITY_VERIFY_KEY: keys.publicSpki },
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(disabled.reason, "linking_disabled");
  nonceCleared(disabled.cookies);

  const proofStore = ports({ link: "absent", email: "exists" });
  const proofAssertion = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-arrive-proof",
    nonceHash: handoffNonceHash(COOKIE),
    sub: "ask-email-arrive",
    email: "taken@example.com",
  });
  const proof = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: proofAssertion.assertion,
      signature: proofAssertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: proofStore,
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(proof.reason, "proof_required");
  nonceCleared(proof.cookies);
  assert.equal(proofStore.provisionCalls, 0);
  assert.deepEqual(proofStore.seen, []);
  assert.equal(
    proof.cookies.some((cookie) => cookie.name.startsWith("sb-")),
    false,
  );

  const conflictStore = ports({ link: "absent", email: "absent", provision: "email_exists" });
  const conflictAssertion = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-arrive-conflict",
    nonceHash: handoffNonceHash(COOKIE),
    sub: "ask-email-conflict",
    email: "taken@example.com",
  });
  const conflict = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: conflictAssertion.assertion,
      signature: conflictAssertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
    }),
    env,
    consumePorts: conflictStore,
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(conflict.reason, "proof_required");
  nonceCleared(conflict.cookies);
  assert.equal(conflictStore.provisionCalls, 1);
  assert.deepEqual(conflictStore.seen, []);
  assert.equal(
    conflict.cookies.some((cookie) => cookie.name.startsWith("sb-")),
    false,
  );
});

test("arrive origin override is ignored in production and consume JSON redeem stays unchanged", async () => {
  const keys = pair();
  const env = enabled(keys.publicSpki);
  const assertion = signed(keys.publicSpki, keys.privatePkcs8, {
    jti: "jti-consume-unchanged",
    nonceHash: handoffNonceHash(COOKIE),
  });
  const consumed = await redeemProductionSpecialistAssertion(assertion, env, ports(), NOW);
  assert.equal(consumed.status, 200);
  assert.equal(consumed.body.ok, true);
  assert.equal(consumed.body.redeemed, true);
  assert.equal(consumed.body.askSub, "ask-subject");

  const blocked = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: assertion.assertion,
      signature: assertion.signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
      origin: "https://preview.example",
    }),
    env: {
      ...env,
      NODE_ENV: "production",
      SENIOR_SPECIALIST_HANDOFF_TEST_ORIGIN: "https://preview.example",
    },
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(blocked.reason, "origin_rejected");
  nonceCleared(blocked.cookies);

  const allowed = await arriveSpecialistHandoff({
    request: arriveRequest({
      assertion: signed(keys.publicSpki, keys.privatePkcs8, {
        jti: "jti-origin-override",
        nonceHash: handoffNonceHash(COOKIE),
      }).assertion,
      signature: signed(keys.publicSpki, keys.privatePkcs8, {
        jti: "jti-origin-override",
        nonceHash: handoffNonceHash(COOKIE),
      }).signature,
      nonce: COOKIE,
      cookie: handoffNonceHash(COOKIE),
      origin: "https://preview.example",
    }),
    env: {
      ...env,
      NODE_ENV: "test",
      SENIOR_SPECIALIST_HANDOFF_TEST_ORIGIN: "https://preview.example",
    },
    consumePorts: ports(),
    sessionPorts: sessionPorts(),
    nowMs: HANDOFF_NOW,
  });
  assert.equal(allowed.reason, null);

  const consumeRoute = readFileSync(
    new URL("../../../app/api/specialist-identity/consume/route.ts", import.meta.url),
    "utf8",
  );
  const beginRoute = readFileSync(
    new URL("../../../app/api/specialist-identity/begin/route.ts", import.meta.url),
    "utf8",
  );
  const arriveRoute = readFileSync(
    new URL("../../../app/api/specialist-identity/arrive/route.ts", import.meta.url),
    "utf8",
  );
  const errorPage = readFileSync(
    new URL("../../../app/my-senior/handoff-error/page.tsx", import.meta.url),
    "utf8",
  );
  assert.equal(consumeRoute.includes("request.json()"), true);
  assert.equal(consumeRoute.includes("NextResponse.json"), true);
  assert.equal(beginRoute.includes("beginSpecialistHandoff"), true);
  assert.equal(arriveRoute.includes("arriveSpecialistHandoff"), true);
  assert.equal(errorPage.includes("ASK_MY_TRUSTHUB_URL"), true);
  assert.equal(errorPage.includes("/my-senior"), true);
  assert.equal(errorPage.includes("Open My TrustHub on Ask Trust Hub"), true);
  assert.equal(errorPage.includes("Sign in to"), true);
  const proxy = readFileSync(new URL("../../../proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /api\/specialist-identity\(\?:\/\|\$\)/);
  const nextConfig = readFileSync(new URL("../../../../next.config.ts", import.meta.url), "utf8");
  assert.match(nextConfig, /\/api\/specialist-identity\/:path\*/);
  assert.match(nextConfig, /Referrer-Policy[\s\S]{0,80}no-referrer/);
});

function setCookieHeaders(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
}

function assertNonceSetCookie(header: string, value: string, maxAge: number) {
  assert.match(header, new RegExp(`^${HANDOFF_NONCE_COOKIE}=${value}(?:;|$)`));
  assert.match(header, /(?:^|; )Path=\/(?:;|$)/);
  assert.match(header, /(?:^|; )HttpOnly(?:;|$)/);
  assert.match(header, /(?:^|; )Secure(?:;|$)/);
  assert.match(header, /(?:^|; )SameSite=None(?:;|$)/i);
  assert.match(header, new RegExp(`(?:^|; )Max-Age=${maxAge}(?:;|$)`));
  assert.equal(/Domain=/i.test(header), false);
  assert.equal(/SameSite=Lax/i.test(header), false);
}

test("begin and arrive routes emit exact nonce Set-Cookie attributes including the clearing cookie", async () => {
  const previousFlag = process.env.SENIOR_SPECIALIST_HANDOFF_ENABLED;
  const previousKey = process.env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY;
  const keys = pair();
  process.env.SENIOR_SPECIALIST_HANDOFF_ENABLED = "true";
  process.env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY = keys.publicSpki;
  try {
    const { GET } = await import("../../../app/api/specialist-identity/begin/route");
    const begin = await GET(
      new Request("https://www.seniortrusthub.com/api/specialist-identity/begin?return=ask"),
    );
    assert.equal(begin.status, 303);
    const nonce = new URL(begin.headers.get("location") ?? "").searchParams.get("nonce") ?? "";
    const beginCookies = setCookieHeaders(begin);
    assert.equal(beginCookies.length, 1);
    assertNonceSetCookie(beginCookies[0] ?? "", handoffNonceHash(nonce), 120);

    const { POST } = await import("../../../app/api/specialist-identity/arrive/route");
    const arrive = await POST(
      new Request("https://www.seniortrusthub.com/api/specialist-identity/arrive", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "assertion=x&nonce=y&signature=z",
      }),
    );
    assert.equal(arrive.status, 303);
    assert.match(arrive.headers.get("location") ?? "", /reason=origin_rejected/);
    const clearCookies = setCookieHeaders(arrive).filter((header) =>
      header.startsWith(`${HANDOFF_NONCE_COOKIE}=`),
    );
    assert.equal(clearCookies.length, 1);
    assertNonceSetCookie(clearCookies[0] ?? "", "", 0);
  } finally {
    if (previousFlag === undefined) delete process.env.SENIOR_SPECIALIST_HANDOFF_ENABLED;
    else process.env.SENIOR_SPECIALIST_HANDOFF_ENABLED = previousFlag;
    if (previousKey === undefined) delete process.env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY;
    else process.env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY = previousKey;
  }
});

test("handoff error copy restarts cookie and expiry failures from Ask and hides internal terms", () => {
  const restartReasons = ["cookie_missing", "cookie_mismatch", "expired", "browser_mismatch"];
  for (const reason of restartReasons) {
    const copy = handoffErrorCopy(reason);
    assert.match(copy.body, /Start again from Ask Trust Hub's My TrustHub menu/);
    assert.equal(copy.body.includes("Start again from Senior"), false);
    assert.equal(/nonce|cookie|assertion|signature/i.test(`${copy.title} ${copy.body}`), false);
  }
  for (const [reason, copy] of Object.entries(HANDOFF_ERROR_COPY)) {
    assert.equal(/nonce|cookie/i.test(`${copy.title} ${copy.body}`), false, reason);
    assert.equal(/assertion|signature/i.test(`${copy.title} ${copy.body}`), false, reason);
  }
  const fallback = handoffErrorCopy("unknown");
  assert.equal(
    /nonce|cookie|assertion|signature/i.test(`${fallback.title} ${fallback.body}`),
    false,
  );
  for (const reason of ["constructor", "toString", "hasOwnProperty", "__proto__"]) {
    const copy = handoffErrorCopy(reason);
    assert.equal(copy.title, "Ask sign-in did not finish");
    assert.match(copy.body, /Start again from Ask Trust Hub's My TrustHub menu/);
    assert.equal(typeof copy.title, "string");
    assert.equal(copy.title.length > 0, true);
  }
  assert.equal(ASK_MY_TRUSTHUB_URL, "https://www.asktrusthub.com/my");
  const page = readFileSync(
    new URL("../../../app/my-senior/handoff-error/page.tsx", import.meta.url),
    "utf8",
  );
  const askLink = page.indexOf("ASK_MY_TRUSTHUB_URL");
  const seniorLink = page.indexOf("Sign in to");
  assert.equal(askLink >= 0 && seniorLink > askLink, true);
  assert.equal(page.includes("Open My TrustHub on Ask Trust Hub"), true);
  assert.equal(page.includes(brand.publicName) || page.includes("brand.publicName"), true);
});
