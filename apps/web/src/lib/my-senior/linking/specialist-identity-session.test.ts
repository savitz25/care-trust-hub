import assert from "node:assert/strict";
import { createHash, createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { supabaseAuthCookieNames } from "../../supabase/auth-cookies";
import {
  customerResearchDecisionFromLink,
  unappliedDraftSessionIsActive,
} from "./session-generation";
import { completeProductionSpecialistConsume } from "./specialist-identity-complete";
import {
  ASK_HANDOFF_ORIGIN,
  HANDOFF_NONCE_COOKIE,
  arriveSpecialistHandoff,
  handoffNonceHash,
} from "./specialist-identity-handoff";
import {
  PRODUCTION_ASK_ISSUER,
  PRODUCTION_SENIOR_AUDIENCE,
} from "./specialist-identity-production";
import {
  consumeAllowsSessionIssue,
  consumeSetCookies,
  issueConsumeSession,
  leftoverConsumeAuthCookieNames,
  requestCookieNames,
  serializeConsumeSetCookie,
  type ConsumeSessionIssuePorts,
  type ConsumeSessionIssueResult,
  type SessionCookie,
} from "./specialist-identity-session";

const SENIOR_USER = "11111111-1111-4111-8111-111111111111";
const REF = "wiuiwgbablgyssuxrjho";
const AUTH_COOKIE: SessionCookie = { name: `sb-${REF}-auth-token`, value: "signed-jwt" };
const CHUNK0 = `sb-${REF}-auth-token.0`;
const CHUNK1 = `sb-${REF}-auth-token.1`;
const CHUNK2 = `sb-${REF}-auth-token.2`;
const CODE_VERIFIER = `sb-${REF}-auth-token-code-verifier`;

function issuedOk(cookies: SessionCookie[]): ConsumeSessionIssueResult {
  return { issued: true, cookies, seniorUserId: SENIOR_USER, sessionGeneration: 0 };
}

function setCookieHeaders(
  status: number,
  cookieHeader: string,
  issued: ConsumeSessionIssueResult,
): string[] {
  return consumeSetCookies({
    status,
    incomingNames: requestCookieNames(cookieHeader),
    issued,
  }).map(serializeConsumeSetCookie);
}

function successRedeem(overrides: Record<string, unknown> = {}) {
  return {
    status: 200,
    body: {
      ok: true,
      redeemed: true,
      askSub: "ask-first",
      accountOutcome: "new_specialist_account",
      ...overrides,
    },
  };
}

function ports(
  options: {
    link?:
      | {
          ok: true;
          link: {
            seniorUserId: string;
            sessionGeneration: number;
            appMetadata: Record<string, unknown>;
          };
        }
      | { ok: false; reason: "revoked" | "tombstoned" | "missing" | "error" };
    write?: "ok" | "error" | "throw";
    mint?: Awaited<ReturnType<ConsumeSessionIssuePorts["mintAndVerify"]>> | "throw";
  } = {},
): ConsumeSessionIssuePorts & {
  writes: Array<{ seniorUserId: string; metadata: Record<string, unknown> }>;
  mints: Array<{ seniorUserId: string; sessionGeneration: number }>;
} {
  const writes: Array<{ seniorUserId: string; metadata: Record<string, unknown> }> = [];
  const mints: Array<{ seniorUserId: string; sessionGeneration: number }> = [];
  const linkResult = options.link ?? {
    ok: true as const,
    link: {
      seniorUserId: SENIOR_USER,
      sessionGeneration: 0,
      appMetadata: { mth_provision_ask_sub: "ask-first" },
    },
  };
  return {
    writes,
    mints,
    async loadActiveLink() {
      return linkResult;
    },
    async writeAppMetadata(seniorUserId, metadata) {
      if (options.write === "throw") throw new Error("write");
      writes.push({ seniorUserId, metadata });
      return options.write === "error" ? "error" : "ok";
    },
    async mintAndVerify(input) {
      mints.push(input);
      if (options.mint === "throw") throw new Error("mint");
      if (options.mint) return options.mint;
      return {
        ok: true,
        cookies: [AUTH_COOKIE],
        userId: input.seniorUserId,
        sessionGeneration: input.sessionGeneration,
      };
    },
  };
}

test("first-time provision issues an active session for that move user and generation", async () => {
  const store = ports();
  const issued = await issueConsumeSession(successRedeem(), store);
  assert.equal(issued.issued, true);
  if (!issued.issued) return;
  assert.equal(issued.seniorUserId, SENIOR_USER);
  assert.equal(issued.sessionGeneration, 0);
  assert.deepEqual(issued.cookies, [AUTH_COOKIE]);
  assert.equal(store.writes.length, 1);
  assert.equal(store.writes[0]?.seniorUserId, SENIOR_USER);
  assert.equal(store.writes[0]?.metadata.session_generation, 0);
  assert.equal(store.writes[0]?.metadata.mth_provision_ask_sub, "ask-first");
  assert.deepEqual(store.mints, [{ seniorUserId: SENIOR_USER, sessionGeneration: 0 }]);
  assert.equal(
    unappliedDraftSessionIsActive({
      appMetadata: { mth_provision_ask_sub: "ask-first", session_generation: 0 },
      link: { revoked: false, sessionGeneration: 0, revokedBeforeAt: null },
      iat: 1_700_000_000,
    }),
    true,
  );
  assert.deepEqual(
    customerResearchDecisionFromLink(
      { mth_provision_ask_sub: "ask-first", session_generation: 0 },
      {
        method: "new_specialist_account",
        revoked: false,
        sessionGeneration: 0,
        revokedBeforeAt: null,
      },
    ),
    { ok: true, reason: "ALLOW" },
  );
});

test("401 403 proof_required replayed and tombstoned responses mint zero cookies", async () => {
  const cases = [
    { status: 401, body: { ok: false, reason: "replayed" } },
    { status: 401, body: { ok: false, reason: "revoked" } },
    { status: 401, body: { ok: false, reason: "tombstoned" } },
    { status: 403, body: { ok: false, reason: "proof_required" } },
    { status: 403, body: { ok: false, reason: "signature_rejected" } },
    { status: 200, body: { ok: false, reason: "proof_required", askSub: "ask-first" } },
    { status: 200, body: { ok: true, reason: "tombstoned", askSub: "ask-first" } },
  ];
  for (const redeem of cases) {
    const store = ports();
    const issued = await issueConsumeSession(redeem, store);
    assert.equal(issued.issued, false, JSON.stringify(redeem.body));
    assert.deepEqual(issued.cookies, []);
    assert.equal(store.writes.length, 0, JSON.stringify(redeem.body));
    assert.equal(store.mints.length, 0, JSON.stringify(redeem.body));
    assert.equal(consumeAllowsSessionIssue(redeem), false);
  }
});

test("revoking or tombstoning invalidates the provisioned session generation", () => {
  const metadata = { mth_provision_ask_sub: "ask-first", session_generation: 0 };
  const active = { revoked: false, sessionGeneration: 0, revokedBeforeAt: null };
  assert.equal(
    unappliedDraftSessionIsActive({ appMetadata: metadata, link: active, iat: 1_700_000_000 }),
    true,
  );
  assert.equal(
    unappliedDraftSessionIsActive({
      appMetadata: metadata,
      link: { revoked: true, sessionGeneration: 1, revokedBeforeAt: 1_700_000_001 },
      iat: 1_700_000_000,
    }),
    false,
  );
  assert.equal(
    unappliedDraftSessionIsActive({
      appMetadata: metadata,
      link: { revoked: false, sessionGeneration: 1, revokedBeforeAt: null },
      iat: 1_700_000_000,
    }),
    false,
  );
  assert.deepEqual(
    customerResearchDecisionFromLink(metadata, {
      method: "new_specialist_account",
      revoked: true,
      sessionGeneration: 1,
      revokedBeforeAt: 1_700_000_001,
    }),
    { ok: false, reason: "LINK_REVOKED" },
  );
});

test("unsigned custom cookies and a mismatched user are refused", async () => {
  const unsigned = ports({
    mint: {
      ok: true,
      cookies: [{ name: "move-session", value: "unsigned" }],
      userId: SENIOR_USER,
      sessionGeneration: 0,
    },
  });
  const refused = await issueConsumeSession(successRedeem(), unsigned);
  assert.equal(refused.issued, false);
  assert.deepEqual(refused.cookies, []);
  const mismatched = ports({
    mint: { ok: true, cookies: [AUTH_COOKIE], userId: "other-user", sessionGeneration: 0 },
  });
  const other = await issueConsumeSession(successRedeem(), mismatched);
  assert.equal(other.issued, false);
  assert.deepEqual(other.cookies, []);
  assert.deepEqual(supabaseAuthCookieNames(["move-session", AUTH_COOKIE.name]), [AUTH_COOKIE.name]);
});

test("a revoked or tombstoned link is not given a session after a 200 body", async () => {
  const revoked = ports({ link: { ok: false, reason: "revoked" } });
  const tombstoned = ports({ link: { ok: false, reason: "tombstoned" } });
  for (const store of [revoked, tombstoned]) {
    const issued = await issueConsumeSession(successRedeem(), store);
    assert.equal(issued.issued, false);
    assert.deepEqual(issued.cookies, []);
    assert.equal(store.mints.length, 0);
    assert.equal(store.writes.length, 0);
  }
});

test("consume route issues a session only after a successful redeem", () => {
  const route = readFileSync(
    new URL("../../../app/api/specialist-identity/consume/route.ts", import.meta.url),
    "utf8",
  );
  const complete = readFileSync(
    new URL("./specialist-identity-complete.ts", import.meta.url),
    "utf8",
  );
  assert.equal(route.includes("completeProductionSpecialistConsume"), true);
  assert.equal(route.includes("request.json()"), true);
  assert.equal(route.includes("NextResponse.json"), true);
  assert.equal(route.includes("Date.now()"), true);
  assert.equal(route.includes("centralSessionExpiresAt"), false);
  assert.equal(route.includes("specialist-identity-test-only-key"), false);
  assert.match(route, /if \(completed\.status !== 200\)/);
  const failureReturn = route.indexOf("if (completed.status !== 200)");
  const applyIndex = route.indexOf("completed.cookies");
  assert.equal(failureReturn >= 0 && applyIndex > failureReturn, true);
  assert.equal(complete.includes("issueConsumeSession"), true);
  assert.equal(complete.includes("productionSessionIssuePorts"), true);
  assert.equal(complete.includes("consumeSetCookies"), true);
  assert.equal(complete.includes("requestCookieNames"), true);
  assert.equal(complete.includes("Date.now()"), true);
  assert.match(complete, /if \(result\.status !== 200\)/);
  assert.match(complete, /if \(!issued\.issued\)/);
  const completeFailure = complete.indexOf("if (result.status !== 200)");
  const completeApply = complete.indexOf("consumeSetCookies({");
  assert.equal(completeFailure >= 0 && completeApply > completeFailure, true);
});

test("consume route expires Account A unchunked auth-token when Account B is chunked", () => {
  const headers = setCookieHeaders(
    200,
    `${AUTH_COOKIE.name}=account-a; theme=dark; ${CODE_VERIFIER}=pkce-a`,
    issuedOk([
      { name: CHUNK0, value: "account-b-0" },
      { name: CHUNK1, value: "account-b-1" },
    ]),
  );
  assert.equal(
    headers.some((header) => header.startsWith(`${CHUNK0}=account-b-0`)),
    true,
  );
  assert.equal(
    headers.some((header) => header.startsWith(`${CHUNK1}=account-b-1`)),
    true,
  );
  const expired = headers.find((header) => header.startsWith(`${AUTH_COOKIE.name}=`));
  assert.equal(typeof expired, "string");
  assert.match(expired ?? "", /^sb-wiuiwgbablgyssuxrjho-auth-token=;/);
  assert.match(expired ?? "", /Max-Age=0/);
  assert.match(expired ?? "", /Path=\//);
  const verifier = headers.find((header) => header.startsWith(`${CODE_VERIFIER}=`));
  assert.match(verifier ?? "", /Max-Age=0/);
  assert.equal(
    headers.some((header) => header.includes("theme=")),
    false,
  );
});

test("consume route expires leftover Account A chunk .2 when Account B has two chunks", () => {
  const headers = setCookieHeaders(
    200,
    `${CHUNK0}=a0; ${CHUNK1}=a1; ${CHUNK2}=a2`,
    issuedOk([
      { name: CHUNK0, value: "b0" },
      { name: CHUNK1, value: "b1" },
    ]),
  );
  assert.equal(
    headers.some((header) => header.startsWith(`${CHUNK0}=b0`)),
    true,
  );
  assert.equal(
    headers.some((header) => header.startsWith(`${CHUNK1}=b1`)),
    true,
  );
  const stale = headers.find((header) => header.startsWith(`${CHUNK2}=`));
  assert.equal(typeof stale, "string");
  assert.match(stale ?? "", /^sb-wiuiwgbablgyssuxrjho-auth-token\.2=;/);
  assert.match(stale ?? "", /Max-Age=0/);
  assert.match(stale ?? "", /Path=\//);
  assert.equal(headers.filter((header) => /Max-Age=0/.test(header)).length, 1);
});

test("consume route emits zero Set-Cookie headers on non-200 even with incoming auth cookies", () => {
  const incoming = `${AUTH_COOKIE.name}=account-a; ${CHUNK0}=a0; ${CHUNK1}=a1; ${CHUNK2}=a2`;
  const issued = issuedOk([
    { name: CHUNK0, value: "b0" },
    { name: CHUNK1, value: "b1" },
  ]);
  for (const status of [401, 403, 503]) {
    assert.deepEqual(setCookieHeaders(status, incoming, issued), []);
  }
  assert.deepEqual(
    setCookieHeaders(200, incoming, { issued: false, cookies: [], reason: "proof_required" }),
    [],
  );
  assert.deepEqual(
    setCookieHeaders(200, incoming, { issued: false, cookies: [], reason: "replayed" }),
    [],
  );
  assert.deepEqual(
    setCookieHeaders(200, incoming, { issued: false, cookies: [], reason: "revoked" }),
    [],
  );
  assert.deepEqual(
    setCookieHeaders(200, incoming, { issued: false, cookies: [], reason: "tombstoned" }),
    [],
  );
  assert.deepEqual(
    leftoverConsumeAuthCookieNames(["theme", "sb-other-extra", AUTH_COOKIE.name], [CHUNK0, CHUNK1]),
    [AUTH_COOKIE.name],
  );
});

test("arrive success attaches the consume session cookies and clears the nonce cookie", async () => {
  const generated = generateKeyPairSync("ed25519");
  const privatePkcs8 = generated.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64");
  const publicSpki = generated.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const now = 1_700_000_000_000;
  const nonce = "cookie-value";
  const claims = {
    aud: PRODUCTION_SENIOR_AUDIENCE,
    centralExp: now + 60 * 60 * 1000,
    contract: "mth-specialist-identity/1",
    email: "person@example.com",
    emailVerified: true,
    exp: now + 60_000,
    iat: now,
    iss: PRODUCTION_ASK_ISSUER,
    jti: "jti-arrive-session",
    keyId: "mth-specialist-identity/1",
    nonceHash: createHash("sha256").update(nonce).digest("hex"),
    purpose: "senior.workspace:continue",
    sub: "ask-subject",
    unlink: false,
  };
  const assertion = JSON.stringify(claims);
  const key = createPrivateKey({
    key: Buffer.from(privatePkcs8, "base64"),
    format: "der",
    type: "pkcs8",
  });
  const signature = sign(null, Buffer.from(assertion), key).toString("base64");
  const body = new URLSearchParams({ assertion, signature, nonce });
  const request = new Request("https://www.seniortrusthub.com/api/specialist-identity/arrive", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: ASK_HANDOFF_ORIGIN,
      cookie: `${HANDOFF_NONCE_COOKIE}=${handoffNonceHash(nonce)}; ${AUTH_COOKIE.name}=account-a`,
    },
    body,
  });
  const consumePorts = {
    async tombstoneDecision() {
      return "clear" as const;
    },
    async linkRevocation() {
      return "clear" as const;
    },
    async matchingSeniorAccount() {
      return "absent" as const;
    },
    async provisionFirstAccount() {
      return "ready" as const;
    },
    async consumeJti() {
      return "new" as const;
    },
  };
  const store = ports();
  const arrived = await arriveSpecialistHandoff({
    request,
    env: {
      SENIOR_SPECIALIST_HANDOFF_ENABLED: "true",
      MTH_SPECIALIST_IDENTITY_VERIFY_KEY: publicSpki,
    },
    consumePorts,
    sessionPorts: store,
    nowMs: now,
  });
  assert.equal(arrived.reason, null);
  assert.equal(new URL(arrived.location).pathname, "/my-senior");
  assert.equal(
    arrived.cookies.some(
      (cookie) => cookie.name === AUTH_COOKIE.name && cookie.value === "signed-jwt",
    ),
    true,
  );
  const cleared = arrived.cookies.find((cookie) => cookie.name === HANDOFF_NONCE_COOKIE);
  assert.equal(cleared?.options?.maxAge, 0);

  const completed = await completeProductionSpecialistConsume({
    body: { assertion, signature, nonceCookie: nonce },
    env: {
      SENIOR_SPECIALIST_HANDOFF_ENABLED: "true",
      MTH_SPECIALIST_IDENTITY_VERIFY_KEY: publicSpki,
    },
    cookieHeader: `${AUTH_COOKIE.name}=account-a`,
    consumePorts: {
      ...consumePorts,
      async consumeJti() {
        return "new" as const;
      },
    },
    sessionPorts: ports(),
    nowMs: now,
  });
  assert.equal(completed.status, 200);
  assert.equal(completed.body.ok, true);
  assert.equal(
    completed.cookies.some((cookie) => cookie.name === AUTH_COOKIE.name),
    true,
  );

  const failed = await arriveSpecialistHandoff({
    request: new Request("https://www.seniortrusthub.com/api/specialist-identity/arrive", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: ASK_HANDOFF_ORIGIN,
      },
      body: new URLSearchParams({ assertion, signature, nonce }),
    }),
    env: {
      SENIOR_SPECIALIST_HANDOFF_ENABLED: "true",
      MTH_SPECIALIST_IDENTITY_VERIFY_KEY: publicSpki,
    },
    consumePorts,
    sessionPorts: ports(),
    nowMs: now,
  });
  assert.equal(failed.reason, "cookie_missing");
  assert.equal(
    failed.cookies.some((cookie) => cookie.name === AUTH_COOKIE.name),
    false,
  );
  assert.equal(
    failed.cookies.find((cookie) => cookie.name === HANDOFF_NONCE_COOKIE)?.options?.maxAge,
    0,
  );

  const arriveRoute = readFileSync(
    new URL("../../../app/api/specialist-identity/arrive/route.ts", import.meta.url),
    "utf8",
  );
  assert.equal(arriveRoute.includes("arriveSpecialistHandoff"), true);
  assert.equal(arriveRoute.includes("NextResponse.redirect"), true);
});

test("consume JSON route keeps the original success body, error codes, and response shape", async () => {
  const previous = {
    flag: process.env.SENIOR_SPECIALIST_HANDOFF_ENABLED,
    key: process.env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY,
    vercel: process.env.VERCEL_ENV,
    synthetic: process.env.MTH_SPECIALIST_IDENTITY_SYNTHETIC,
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const generated = generateKeyPairSync("ed25519");
  const privatePkcs8 = generated.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64");
  const publicSpki = generated.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const now = Date.now();
  const nonce = "cookie-value";
  const claims = {
    aud: PRODUCTION_SENIOR_AUDIENCE,
    centralExp: now + 60 * 60 * 1000,
    contract: "mth-specialist-identity/1",
    email: "person@example.com",
    emailVerified: true,
    exp: now + 60_000,
    iat: now,
    iss: PRODUCTION_ASK_ISSUER,
    jti: "jti-consume-json",
    keyId: "mth-specialist-identity/1",
    nonceHash: createHash("sha256").update(nonce).digest("hex"),
    purpose: "senior.workspace:continue",
    sub: "ask-subject",
    unlink: false,
  };
  const assertion = JSON.stringify(claims);
  const key = createPrivateKey({
    key: Buffer.from(privatePkcs8, "base64"),
    format: "der",
    type: "pkcs8",
  });
  const signature = sign(null, Buffer.from(assertion), key).toString("base64");
  const consumePorts = {
    async tombstoneDecision() {
      return "clear" as const;
    },
    async linkRevocation() {
      return "clear" as const;
    },
    async matchingSeniorAccount() {
      return "absent" as const;
    },
    async provisionFirstAccount() {
      return "ready" as const;
    },
    async consumeJti() {
      return "new" as const;
    },
  };

  try {
    delete process.env.MTH_SPECIALIST_IDENTITY_SYNTHETIC;
    process.env.VERCEL_ENV = "preview";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://wiuiwgbablgyssuxrjho.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
    delete process.env.SENIOR_SPECIALIST_HANDOFF_ENABLED;
    delete process.env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY;
    const { POST } = await import("../../../app/api/specialist-identity/consume/route");

    const disabled = await POST(
      new Request("https://www.seniortrusthub.com/api/specialist-identity/consume", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assertion, signature, nonceCookie: nonce }),
      }),
    );
    assert.equal(disabled.status, 404);
    assert.equal(disabled.headers.get("content-type")?.includes("application/json"), true);
    assert.equal(disabled.headers.get("cache-control"), "no-store");
    assert.deepEqual(await disabled.json(), { ok: false, reason: "linking_disabled" });

    process.env.SENIOR_SPECIALIST_HANDOFF_ENABLED = "true";
    const missingKey = await POST(
      new Request("https://www.seniortrusthub.com/api/specialist-identity/consume", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assertion, signature, nonceCookie: nonce }),
      }),
    );
    assert.equal(missingKey.status, 503);
    assert.deepEqual(await missingKey.json(), { ok: false, reason: "linking_unconfigured" });

    process.env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY = "not-a-key";
    const invalidKey = await POST(
      new Request("https://www.seniortrusthub.com/api/specialist-identity/consume", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assertion, signature, nonceCookie: nonce }),
      }),
    );
    assert.equal(invalidKey.status, 503);
    assert.deepEqual(await invalidKey.json(), { ok: false, reason: "linking_unconfigured" });

    process.env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY = publicSpki;
    const rejected = await POST(
      new Request("https://www.seniortrusthub.com/api/specialist-identity/consume", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), { ok: false, reason: "claims_rejected" });

    const env = {
      SENIOR_SPECIALIST_HANDOFF_ENABLED: "true",
      MTH_SPECIALIST_IDENTITY_VERIFY_KEY: publicSpki,
    };
    const success = await completeProductionSpecialistConsume({
      body: { assertion, signature, nonceCookie: nonce },
      env,
      cookieHeader: null,
      consumePorts,
      sessionPorts: ports(),
      nowMs: now,
    });
    assert.equal(success.status, 200);
    assert.equal(success.body.ok, true);
    assert.equal(success.body.redeemed, true);
    assert.equal(success.body.askSub, "ask-subject");
    assert.equal(success.body.jti, "jti-consume-json");
    assert.equal(success.body.accountOutcome, "linked");
    assert.equal(typeof success.body.sessionExpiresAt, "number");
    assert.equal(typeof success.body.seniorAccessExpiresAt, "number");
    assert.equal(
      success.cookies.some((cookie) => cookie.name === AUTH_COOKIE.name),
      true,
    );

    const expiredClaims = {
      ...claims,
      jti: "jti-consume-expired",
      exp: now - 120_000,
      iat: now - 180_000,
      centralExp: now - 60_000,
    };
    const expired = await completeProductionSpecialistConsume({
      body: {
        assertion: JSON.stringify(expiredClaims),
        signature: sign(null, Buffer.from(JSON.stringify(expiredClaims)), key).toString("base64"),
        nonceCookie: nonce,
      },
      env,
      cookieHeader: null,
      consumePorts,
      sessionPorts: ports(),
      nowMs: now,
    });
    assert.equal(expired.status, 403);
    assert.deepEqual(expired.body, { ok: false, reason: "expired" });
    assert.deepEqual(expired.cookies, []);

    const replay = await completeProductionSpecialistConsume({
      body: { assertion, signature, nonceCookie: nonce },
      env,
      cookieHeader: null,
      consumePorts: {
        ...consumePorts,
        async consumeJti() {
          return "replay" as const;
        },
      },
      sessionPorts: ports(),
      nowMs: now,
    });
    assert.equal(replay.status, 401);
    assert.deepEqual(replay.body, { ok: false, reason: "replayed" });

    const revoked = await completeProductionSpecialistConsume({
      body: { assertion, signature, nonceCookie: nonce },
      env,
      cookieHeader: null,
      consumePorts: {
        ...consumePorts,
        async linkRevocation() {
          return "revoked" as const;
        },
      },
      sessionPorts: ports(),
      nowMs: now,
    });
    assert.equal(revoked.status, 401);
    assert.deepEqual(revoked.body, { ok: false, reason: "revoked" });

    const proof = await completeProductionSpecialistConsume({
      body: { assertion, signature, nonceCookie: nonce },
      env,
      cookieHeader: null,
      consumePorts: {
        ...consumePorts,
        async linkRevocation() {
          return "absent" as const;
        },
        async matchingSeniorAccount() {
          return "exists" as const;
        },
      },
      sessionPorts: ports(),
      nowMs: now,
    });
    assert.equal(proof.status, 403);
    assert.equal(proof.body.reason, "proof_required");
    assert.equal(proof.body.accountOutcome, "proof_screen");
    assert.equal(proof.body.createsConsumerAccount, false);
    assert.equal(proof.body.emailLookup, "refused");
    assert.deepEqual(proof.cookies, []);

    const route = readFileSync(
      new URL("../../../app/api/specialist-identity/consume/route.ts", import.meta.url),
      "utf8",
    );
    assert.equal(route.includes("request.json()"), true);
    assert.equal(route.includes("NextResponse.json"), true);
    assert.equal(route.includes("completeProductionSpecialistConsume"), true);
    assert.match(route, /return json\(completed\.body, completed\.status\)/);
    assert.match(route, /const response = json\(completed\.body, 200\)/);
  } finally {
    if (previous.flag === undefined) delete process.env.SENIOR_SPECIALIST_HANDOFF_ENABLED;
    else process.env.SENIOR_SPECIALIST_HANDOFF_ENABLED = previous.flag;
    if (previous.key === undefined) delete process.env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY;
    else process.env.MTH_SPECIALIST_IDENTITY_VERIFY_KEY = previous.key;
    if (previous.vercel === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previous.vercel;
    if (previous.synthetic === undefined) delete process.env.MTH_SPECIALIST_IDENTITY_SYNTHETIC;
    else process.env.MTH_SPECIALIST_IDENTITY_SYNTHETIC = previous.synthetic;
    if (previous.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous.url;
    if (previous.service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previous.service;
  }
});
