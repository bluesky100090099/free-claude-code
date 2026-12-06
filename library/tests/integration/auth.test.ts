/**
 * Authentication and session tests against the test database. Requests go through Better
 * Auth's real HTTP handler, and the session cookies it issues are then sent to our own
 * route handlers, so the whole chain (cookie → session table → viewer → access rules) is
 * exercised without mocks.
 */
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleEpub } from "../../scripts/fixtures/sample-epub";
import { secretFromUri, totp } from "../support/totp";
import { asPaymentEvent } from "./users";

// Outside a Next.js request there is no cache to revalidate (used by the admin upload route).
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const enabled = process.env.INTEGRATION === "1";
const ORIGIN = "http://localhost:3000";

describe.skipIf(!enabled)("authentication (Better Auth)", async () => {
  const { db } = await import("@/server/db/client");
  const s = await import("@/server/db/schema");
  const { auth } = await import("@/server/auth/auth");
  const { getCurrentUser, getCurrentUserId } = await import("@/server/auth/viewer");
  const { sentEmails } = await import("@/server/email");
  const { storage } = await import("@/server/storage");
  const { buildEpubManifest, openEpub } = await import("@/server/content/epub");
  const settings = await import("@/server/account/settings");
  const library = await import("@/server/account/library");
  const infoRoute = await import("@/app/api/read/[bookId]/info/route");
  const progressRoute = await import("@/app/api/me/progress/[bookId]/route");

  let ipCounter = 1;
  /** A fresh client address per test, so rate limits only apply where a test wants them. */
  let ip = "10.0.0.1";

  type CallInit = { body?: unknown; cookie?: string; method?: string; origin?: string | null };
  async function call(path: string, init: CallInit = {}) {
    const headers = new Headers({ "x-forwarded-for": ip });
    if (init.origin !== null) headers.set("origin", init.origin ?? ORIGIN);
    if (init.body !== undefined) headers.set("content-type", "application/json");
    if (init.cookie) headers.set("cookie", init.cookie);
    return auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: init.method ?? (init.body === undefined ? "GET" : "POST"),
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }),
    );
  }

  /** The `name=value` pairs a response sets, joined like a browser's Cookie header. */
  function cookieFrom(res: Response): string {
    return res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .filter((c) => !c.endsWith("="))
      .join("; ");
  }
  /** True only when the response actually issues a session (not when it clears the cookie). */
  const issuesSession = (res: Response) => res.headers.getSetCookie().some((c) => c.startsWith("ll.session_token=") && !c.startsWith("ll.session_token=;"));
  const sessionCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("ll.session_token="));
  const withCookie = (cookie: string, init: RequestInit = {}) =>
    new Request(`${ORIGIN}/x`, { ...init, headers: { cookie, origin: ORIGIN, host: new URL(ORIGIN).host, "x-forwarded-for": ip, ...(init.headers as Record<string, string>) } });

  const lastEmailTo = (to: string) => [...sentEmails()].reverse().find((m) => m.to === to);
  const linkIn = (text: string) => text.match(/https?:\/\/\S+/)?.[0] ?? "";
  const userByEmail = async (email: string) => (await db.select().from(s.users).where(eq(s.users.email, email)))[0];

  /** Register, follow the emailed link, and return the session cookie it issues. */
  async function registerVerified(email: string, password = "correct horse battery") {
    const res = await call("/sign-up/email", { body: { email, password, name: "Reader", callbackURL: "/library" } });
    expect(res.status).toBe(200);
    const link = linkIn(lastEmailTo(email)!.text);
    const verify = await call(new URL(link).pathname.replace("/api/auth", "") + new URL(link).search);
    expect([200, 302]).toContain(verify.status);
    return cookieFrom(verify);
  }

  async function signIn(email: string, password: string) {
    return call("/sign-in/email", { body: { email, password } });
  }

  let bookId = "";

  beforeAll(async () => {
    await db.execute(sql`truncate table users, publishers, books, book_files, subscription_plans, rate_limits, auth_rate_limits, auth_verifications restart identity cascade`);
    const [pub] = await db.insert(s.publishers).values({ name: "Auth Press", slug: "auth-press" }).returning({ id: s.publishers.id });
    const [book] = await db
      .insert(s.books)
      .values({ publisherId: pub.id, slug: "auth-book", title: "Auth book", description: "d", priceCents: 999, status: "published", previewMode: "percent", previewPercent: 40 })
      .returning({ id: s.books.id });
    bookId = book.id;
    const bytes = await buildSampleEpub({ title: "Auth book" });
    const key = `books/${crypto.randomUUID()}/file.epub`;
    await storage().put(key, bytes, "application/epub+zip");
    await db.insert(s.bookFiles).values({
      bookId,
      format: "epub",
      storageKey: key,
      sizeBytes: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      originalFilename: "auth.epub",
      manifest: await buildEpubManifest(await openEpub(bytes)),
    });
  });

  beforeEach(() => {
    ip = `10.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
    sentEmails().length = 0;
  });

  describe("registration", () => {
    it("creates an unverified reader with an Argon2id password hash and emails a confirmation link", async () => {
      const res = await call("/sign-up/email", { body: { email: "New.Reader@Test.invalid", password: "correct horse battery", name: "New Reader" } });
      expect(res.status).toBe(200);
      expect(sessionCookie(res)).toBeUndefined(); // no session before the email is confirmed

      const u = await userByEmail("new.reader@test.invalid"); // stored lower-cased
      expect(u).toBeDefined();
      expect(u.emailVerified).toBe(false);
      expect(u.role).toBe("reader");
      const [acct] = await db.select().from(s.authAccounts).where(eq(s.authAccounts.userId, u.id));
      expect(acct.providerId).toBe("credential");
      expect(acct.password).toMatch(/^\$argon2id\$/);
      expect(acct.password).not.toContain("correct horse");

      const mail = lastEmailTo("new.reader@test.invalid");
      expect(mail?.subject).toMatch(/confirm/i);
      expect(linkIn(mail!.text)).toContain("/api/auth/verify-email?token=");
    });

    it("cannot be used to make an administrator", async () => {
      // Better Auth drops server-only fields from the input; the account is a plain reader.
      await call("/sign-up/email", { body: { email: "sneaky@test.invalid", password: "correct horse battery", name: "Sneaky", role: "admin" } });
      const u = await userByEmail("sneaky@test.invalid");
      expect(u?.role ?? "reader").toBe("reader");
      expect(await db.select().from(s.users).where(eq(s.users.role, "admin"))).toHaveLength(0);
    });

    it("rejects passwords shorter than 10 characters", async () => {
      const res = await call("/sign-up/email", { body: { email: "short@test.invalid", password: "short123", name: "Short" } });
      expect(res.status).toBe(400);
      expect(await userByEmail("short@test.invalid")).toBeUndefined();
    });

    it("doesn't reveal whether an email is already registered", async () => {
      await registerVerified("taken@test.invalid");
      sentEmails().length = 0;
      const again = await call("/sign-up/email", { body: { email: "taken@test.invalid", password: "another long password", name: "Impostor" } });
      expect(again.status).toBe(200); // same response as a new registration
      expect(sessionCookie(again)).toBeUndefined();
      const rows = await db.select().from(s.users).where(eq(s.users.email, "taken@test.invalid"));
      expect(rows).toHaveLength(1);
      expect(rows[0].name).toBe("Reader");
      // The real owner is told instead.
      expect(lastEmailTo("taken@test.invalid")?.subject).toMatch(/already have/i);
      // And the impostor's password does not work.
      expect((await signIn("taken@test.invalid", "another long password")).status).toBe(401);
    });

    it("confirming the email verifies the account and signs the reader in", async () => {
      const cookie = await registerVerified("confirm@test.invalid");
      expect(cookie).toContain("ll.session_token=");
      expect((await userByEmail("confirm@test.invalid")).emailVerified).toBe(true);
      expect(await getCurrentUserId(withCookie(cookie))).toBe((await userByEmail("confirm@test.invalid")).id);
    });

    it("rejects a forged verification token", async () => {
      const res = await call("/verify-email?token=not-a-real-token");
      expect(sessionCookie(res)).toBeUndefined();
    });
  });

  describe("sign-in", () => {
    it("refuses an unconfirmed account and re-sends the confirmation email", async () => {
      await call("/sign-up/email", { body: { email: "pending@test.invalid", password: "correct horse battery", name: "Pending" } });
      sentEmails().length = 0;
      const res = await signIn("pending@test.invalid", "correct horse battery");
      expect(res.status).toBe(403);
      expect(sessionCookie(res)).toBeUndefined();
      expect(lastEmailTo("pending@test.invalid")?.subject).toMatch(/confirm/i);
    });

    it("issues an HttpOnly, SameSite=Lax session cookie backed by a database session", async () => {
      await registerVerified("signin@test.invalid");
      const res = await signIn("signin@test.invalid", "correct horse battery");
      expect(res.status).toBe(200);
      const raw = sessionCookie(res)!;
      expect(raw).toMatch(/HttpOnly/i);
      expect(raw).toMatch(/SameSite=Lax/i);
      expect(raw).toMatch(/Path=\//i);
      const u = await userByEmail("signin@test.invalid");
      const sessions = await db.select().from(s.authSessions).where(eq(s.authSessions.userId, u.id));
      expect(sessions.length).toBeGreaterThanOrEqual(2); // one from verification, one from sign-in
      // The raw cookie value is signed; the token alone (without signature) isn't accepted.
      const token = decodeURIComponent(raw.split(";")[0].split("=")[1]).split(".")[0];
      expect(await getCurrentUserId(withCookie(`ll.session_token=${token}`))).toBeNull();
    });

    it("gives the same answer for a wrong password and an unknown email", async () => {
      await registerVerified("wrongpw@test.invalid");
      const wrong = await signIn("wrongpw@test.invalid", "not the right password");
      const unknown = await signIn("nobody@test.invalid", "not the right password");
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(await wrong.json()).toEqual(await unknown.json());
      expect(sessionCookie(wrong)).toBeUndefined();
    });

    it("is rate limited per client address", async () => {
      await registerVerified("limited@test.invalid");
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) statuses.push((await signIn("limited@test.invalid", "not the right password")).status);
      expect(statuses.slice(0, 10).every((x) => x === 401)).toBe(true);
      expect(statuses.at(-1)).toBe(429);
      // Even the right password is refused while limited.
      expect((await signIn("limited@test.invalid", "correct horse battery")).status).toBe(429);
    });

    it("refuses cross-site sign-in requests", async () => {
      await registerVerified("csrf@test.invalid");
      const res = await call("/sign-in/email", { body: { email: "csrf@test.invalid", password: "correct horse battery" }, origin: "https://evil.example" });
      expect(res.status).toBe(403);
      expect(sessionCookie(res)).toBeUndefined();
    });
  });

  describe("sessions", () => {
    it("get-session returns the signed-in user without the password hash", async () => {
      const cookie = await registerVerified("session@test.invalid");
      const res = await call("/get-session", { cookie });
      const body = await res.json();
      expect(body.user.email).toBe("session@test.invalid");
      expect(body.user.role).toBe("reader");
      expect(JSON.stringify(body)).not.toMatch(/argon2|password/i);
      const viewer = await getCurrentUser(withCookie(cookie));
      expect(viewer).toMatchObject({ email: "session@test.invalid", role: "reader", emailVerified: true });
    });

    it("treats missing, garbage and expired session cookies as anonymous", async () => {
      expect(await getCurrentUserId(new Request(`${ORIGIN}/x`))).toBeNull();
      expect(await getCurrentUserId(withCookie("ll.session_token=garbage.value"))).toBeNull();

      const cookie = await registerVerified("expiry@test.invalid");
      const u = await userByEmail("expiry@test.invalid");
      expect(await getCurrentUserId(withCookie(cookie))).toBe(u.id);
      await db.update(s.authSessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(s.authSessions.userId, u.id));
      expect(await getCurrentUserId(withCookie(cookie))).toBeNull();
    });

    it("a deleted (revoked) session stops working on the next request", async () => {
      const cookie = await registerVerified("revoke@test.invalid");
      const u = await userByEmail("revoke@test.invalid");
      await db.delete(s.authSessions).where(eq(s.authSessions.userId, u.id));
      expect(await getCurrentUserId(withCookie(cookie))).toBeNull();
    });
  });

  describe("sign-out", () => {
    it("deletes the session and clears the cookie", async () => {
      const cookie = await registerVerified("signout@test.invalid");
      const res = await call("/sign-out", { body: {}, cookie });
      expect(res.status).toBe(200);
      const cleared = sessionCookie(res);
      expect(cleared).toMatch(/Max-Age=0/i);
      // Replaying the old cookie no longer works.
      expect(await getCurrentUserId(withCookie(cookie))).toBeNull();
      const body = await (await call("/get-session", { cookie })).json();
      expect(body).toBeNull();
    });

    it("refuses a cross-site sign-out", async () => {
      const cookie = await registerVerified("signout-csrf@test.invalid");
      const res = await call("/sign-out", { body: {}, cookie, origin: "https://evil.example" });
      expect(res.status).toBe(403);
      expect(await getCurrentUserId(withCookie(cookie))).not.toBeNull();
    });
  });

  describe("password reset", () => {
    const resetTokenFrom = (to: string) => {
      const link = new URL(linkIn(lastEmailTo(to)!.text));
      expect(link.pathname).toMatch(/^\/api\/auth\/reset-password\//);
      return link.pathname.split("/").pop()!;
    };

    it("emails a single-use link, changes the password and signs out every session", async () => {
      const oldCookie = await registerVerified("reset@test.invalid");
      const res = await call("/request-password-reset", { body: { email: "reset@test.invalid", redirectTo: "/reset-password" } });
      expect(res.status).toBe(200);
      const token = resetTokenFrom("reset@test.invalid");

      const done = await call("/reset-password", { body: { token, newPassword: "a brand new passphrase" } });
      expect(done.status).toBe(200);

      expect((await signIn("reset@test.invalid", "correct horse battery")).status).toBe(401);
      expect((await signIn("reset@test.invalid", "a brand new passphrase")).status).toBe(200);
      expect(await getCurrentUserId(withCookie(oldCookie))).toBeNull(); // old sessions revoked
      expect(lastEmailTo("reset@test.invalid")?.subject).toMatch(/password was changed/i);

      // The link can't be used twice.
      const reuse = await call("/reset-password", { body: { token, newPassword: "yet another passphrase" } });
      expect(reuse.status).toBe(400);
      expect((await signIn("reset@test.invalid", "yet another passphrase")).status).toBe(401);
    });

    it("answers the same for unknown emails and sends nothing", async () => {
      const res = await call("/request-password-reset", { body: { email: "ghost@test.invalid", redirectTo: "/reset-password" } });
      expect(res.status).toBe(200);
      expect(sentEmails()).toHaveLength(0);
    });

    it("rejects forged and expired tokens and short passwords", async () => {
      await registerVerified("reset2@test.invalid");
      expect((await call("/reset-password", { body: { token: "forged-token", newPassword: "a brand new passphrase" } })).status).toBe(400);

      await call("/request-password-reset", { body: { email: "reset2@test.invalid", redirectTo: "/reset-password" } });
      const token = resetTokenFrom("reset2@test.invalid");
      expect((await call("/reset-password", { body: { token, newPassword: "short" } })).status).toBe(400);

      await db.update(s.authVerifications).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(s.authVerifications.identifier, `reset-password:${token}`));
      expect((await call("/reset-password", { body: { token, newPassword: "a brand new passphrase" } })).status).toBe(400);
      expect((await signIn("reset2@test.invalid", "correct horse battery")).status).toBe(200);
    });

    it("refuses redirect targets on other sites", async () => {
      await registerVerified("redirect@test.invalid");
      sentEmails().length = 0;
      const res = await call("/request-password-reset", { body: { email: "redirect@test.invalid", redirectTo: "https://evil.example/steal" } });
      expect(res.status).toBe(403);
      expect(sentEmails()).toHaveLength(0);
    });
  });

  describe("authorisation with real sessions", () => {
    it("personal reading data needs a signed-in session", async () => {
      const anon = await progressRoute.GET(new Request(`${ORIGIN}/x`), { params: Promise.resolve({ bookId }) } as never);
      expect(anon.status).toBe(401);

      const cookie = await registerVerified("progress@test.invalid");
      const put = await progressRoute.PUT(
        withCookie(cookie, { method: "PUT", body: JSON.stringify({ locator: { format: "epub", chapterIndex: 0, progress: 0.5 }, percent: 10 }), headers: { "content-type": "application/json" } }),
        { params: Promise.resolve({ bookId }) } as never,
      );
      expect(put.status).toBe(200);
      const got = await (await progressRoute.GET(withCookie(cookie), { params: Promise.resolve({ bookId }) } as never)).json();
      expect(got.progress.percent).toBe(10);

      // After signing out, the same cookie is anonymous again.
      await call("/sign-out", { body: {}, cookie });
      expect((await progressRoute.GET(withCookie(cookie), { params: Promise.resolve({ bookId }) } as never)).status).toBe(401);
    });

    it("signing in alone never unlocks a paid book; a recorded purchase does", async () => {
      const info = async (cookie?: string) => (await infoRoute.GET(cookie ? withCookie(cookie) : new Request(`${ORIGIN}/x`), { params: Promise.resolve({ bookId }) } as never)).json();

      expect((await info()).access.level).toBe("preview");
      const cookie = await registerVerified("buyer@test.invalid");
      expect((await info(cookie)).access.level).toBe("preview");

      const u = await userByEmail("buyer@test.invalid");
      await asPaymentEvent(db, (tx) => tx.insert(s.entitlements).values({ userId: u.id, bookId, source: "purchase" }));
      expect((await info(cookie)).access.level).toBe("full");

      // Another signed-in reader is still limited to the preview.
      const other = await registerVerified("other@test.invalid");
      expect((await info(other)).access.level).toBe("preview");
    });

    it("a forged cookie for a purchaser's session is ignored", async () => {
      const cookie = await registerVerified("victim@test.invalid");
      const u = await userByEmail("victim@test.invalid");
      await asPaymentEvent(db, (tx) => tx.insert(s.entitlements).values({ userId: u.id, bookId, source: "purchase" }));
      const [value] = cookie.split("; ").filter((c) => c.startsWith("ll.session_token="));
      const tampered = value.slice(0, -3) + (value.endsWith("abc") ? "xyz" : "abc");
      const res = await infoRoute.GET(withCookie(tampered), { params: Promise.resolve({ bookId }) } as never);
      expect((await res.json()).access.level).toBe("preview");
    });
  });

  describe("account data", () => {
    it("a reader can only sign out their own sessions", async () => {
      const mine = await registerVerified("owner-sessions@test.invalid");
      const theirs = await registerVerified("other-sessions@test.invalid");
      const me = (await getCurrentUser(withCookie(mine)))!;
      const them = (await getCurrentUser(withCookie(theirs)))!;
      // Passing someone else's session id does nothing.
      await settings.revokeSession(me.id, them.sessionId);
      expect(await getCurrentUserId(withCookie(theirs))).toBe(them.id);
      await settings.revokeOtherSessions(me.id, me.sessionId);
      expect(await getCurrentUserId(withCookie(theirs))).toBe(them.id);
      expect(await getCurrentUserId(withCookie(mine))).toBe(me.id);
      const listed = await settings.activeSessions(me.id, me.sessionId);
      expect(listed.every((x) => x.id !== them.sessionId)).toBe(true);
    });

    it("profile updates can't change role or email", async () => {
      const cookie = await registerVerified("profile@test.invalid");
      const me = (await getCurrentUser(withCookie(cookie)))!;
      await settings.updateProfile(me.id, settings.profileSchema.parse({ name: "New Name", hemisphere: "southern", role: "admin", email: "x@evil.invalid" }));
      const u = await userByEmail("profile@test.invalid");
      expect(u).toMatchObject({ name: "New Name", hemisphere: "southern", role: "reader" });
      // Better Auth's own profile/email endpoints are disabled.
      expect((await call("/update-user", { body: { name: "Hacked" }, cookie })).status).toBe(404);
      expect((await call("/change-email", { body: { newEmail: "x@evil.invalid" }, cookie })).status).toBe(404);
      expect((await call("/delete-user", { body: {}, cookie })).status).toBe(404);
    });

    it("the personal library lists only this reader's books, and drafts can't be saved", async () => {
      const cookie = await registerVerified("shelves@test.invalid");
      const me = (await getCurrentUser(withCookie(cookie)))!;
      expect(await library.setSaved(me.id, bookId, true)).toBe(true);
      const [draft] = await db
        .insert(s.books)
        .values({ publisherId: (await db.select().from(s.publishers))[0].id, slug: "auth-draft", title: "Draft", status: "draft" })
        .returning({ id: s.books.id });
      expect(await library.setSaved(me.id, draft.id, true)).toBeNull();

      let lib = await library.personalLibrary(me.id);
      expect(lib.saved.map((b) => b.id)).toEqual([bookId]);
      expect(lib.owned).toEqual([]);

      await db.insert(s.entitlements).values({ userId: me.id, bookId, source: "grant" });
      lib = await library.personalLibrary(me.id);
      expect(lib.owned.map((b) => b.id)).toEqual([bookId]);

      const other = (await getCurrentUser(withCookie(await registerVerified("shelves2@test.invalid"))))!;
      const theirs = await library.personalLibrary(other.id);
      expect(theirs.owned).toEqual([]);
      expect(theirs.saved).toEqual([]);
    });
  });

  /** Turn on two-step verification through the real endpoints; returns the TOTP secret and backup codes. */
  async function enrollTotp(cookie: string, password = "correct horse battery") {
    const enable = await call("/two-factor/enable", { body: { password }, cookie });
    expect(enable.status).toBe(200);
    const { totpURI, backupCodes } = (await enable.json()) as { totpURI: string; backupCodes: string[] };
    const secret = secretFromUri(totpURI);
    const verify = await call("/two-factor/verify-totp", { body: { code: totp(secret) }, cookie });
    expect(verify.status).toBe(200);
    return { secret, backupCodes, cookie: cookieFrom(verify) || cookie };
  }

  /** Password then authenticator code, as the sign-in page does. */
  async function signInWithTotp(email: string, secret: string, password = "correct horse battery") {
    const first = await signIn(email, password);
    expect(first.status).toBe(200);
    expect((await first.json()).twoFactorRedirect).toBe(true);
    expect(issuesSession(first)).toBe(false); // no session from the password alone
    const second = await call("/two-factor/verify-totp", { body: { code: totp(secret) }, cookie: cookieFrom(first) });
    expect(second.status).toBe(200);
    return cookieFrom(second);
  }

  describe("two-step verification and passkeys", () => {
    it("TOTP: enrolment needs the password, then sign-in needs a code from a standard authenticator", async () => {
      const cookie = await registerVerified("totp@test.invalid");
      expect((await call("/two-factor/enable", { body: { password: "wrong password!!" }, cookie })).status).toBe(400);
      const before = (await getCurrentUser(withCookie(cookie)))!;
      expect(before.twoFactorEnabled).toBe(false);
      expect(before.secondFactor).toBe(false);

      const { secret, backupCodes, cookie: after } = await enrollTotp(cookie);
      expect(backupCodes).toHaveLength(10);
      const v = (await getCurrentUser(withCookie(after)))!;
      expect(v.twoFactorEnabled).toBe(true);
      expect(v.secondFactor).toBe(true);
      // Secrets and backup codes are never stored in plain text.
      const [row] = await db.select().from(s.twoFactors).where(eq(s.twoFactors.userId, v.id));
      expect(row.secret).not.toContain(secret);
      for (const c of backupCodes) expect(row.backupCodes).not.toContain(c);

      // A wrong code is refused and no session is issued.
      const first = await signIn("totp@test.invalid", "correct horse battery");
      const pending = cookieFrom(first);
      const wrong = await call("/two-factor/verify-totp", { body: { code: totp(secret, Date.now() + 10 * 60_000) }, cookie: pending });
      expect(wrong.status).toBe(401);
      expect(issuesSession(wrong)).toBe(false);

      const good = await signInWithTotp("totp@test.invalid", secret);
      expect((await getCurrentUser(withCookie(good)))!.secondFactor).toBe(true);
      const events = await db.select().from(s.securityEvents).where(eq(s.securityEvents.userId, v.id));
      expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(["two_factor.verified", "sign_in.second_factor"]));
      // Nothing secret ends up in the security log.
      expect(JSON.stringify(events)).not.toContain(secret);
    });

    it("backup codes work once each and are a real second factor", async () => {
      const cookie = await registerVerified("backup@test.invalid");
      const { backupCodes } = await enrollTotp(cookie);
      const first = await signIn("backup@test.invalid", "correct horse battery");
      const pending = cookieFrom(first);
      const used = await call("/two-factor/verify-backup-code", { body: { code: backupCodes[0] }, cookie: pending });
      expect(used.status).toBe(200);
      expect((await getCurrentUser(withCookie(cookieFrom(used))))!.secondFactor).toBe(true);

      const again = await signIn("backup@test.invalid", "correct horse battery");
      const reuse = await call("/two-factor/verify-backup-code", { body: { code: backupCodes[0] }, cookie: cookieFrom(again) });
      expect(reuse.status).toBe(401);
      expect(issuesSession(reuse)).toBe(false);
    });

    it("a password reset doesn't remove two-step verification", async () => {
      const cookie = await registerVerified("reset2fa@test.invalid");
      const { secret } = await enrollTotp(cookie);
      expect((await call("/request-password-reset", { body: { email: "reset2fa@test.invalid", redirectTo: "/reset-password" } })).status).toBe(200);
      const token = new URL(linkIn(lastEmailTo("reset2fa@test.invalid")!.text)).pathname.split("/").pop()!;
      expect((await call("/reset-password", { body: { token, newPassword: "a brand new passphrase" } })).status).toBe(200);
      const res = await signIn("reset2fa@test.invalid", "a brand new passphrase");
      expect((await res.json()).twoFactorRedirect).toBe(true);
      expect(issuesSession(res)).toBe(false);
      await signInWithTotp("reset2fa@test.invalid", secret, "a brand new passphrase");
    });

    it("refuses to add a passkey from an old session that skipped two-step verification, or to sign in by registering one", async () => {
      const { passkeyRegistrationAllowed, RECENT_SIGN_IN_MS } = await import("@/server/auth/auth");
      const now = new Date();
      const old = new Date(now.getTime() - RECENT_SIGN_IN_MS - 1000);
      expect(passkeyRegistrationAllowed({ user: { twoFactorEnabled: false }, session: { createdAt: now } }, now)).toBe(true);
      expect(passkeyRegistrationAllowed({ user: { twoFactorEnabled: false }, session: { createdAt: old } }, now)).toBe(false);
      expect(passkeyRegistrationAllowed({ user: { twoFactorEnabled: true }, session: { createdAt: now, secondFactorAt: null } }, now)).toBe(false);
      expect(passkeyRegistrationAllowed({ user: { twoFactorEnabled: true }, session: { createdAt: old, secondFactorAt: now } }, now)).toBe(true);

      const cookie = await registerVerified("passkey@test.invalid");
      const opts = await call("/passkey/generate-register-options", { cookie });
      expect(opts.status).toBe(200);
      const body = (await opts.json()) as { rp: { id: string }; authenticatorSelection: { userVerification: string } };
      expect(body.rp.id).toBe("localhost");
      expect(body.authenticatorSelection.userVerification).toBe("required");
      expect((await call("/passkey/generate-register-options", {})).status).toBe(401);
      const sneaky = await call("/passkey/verify-registration", { body: { response: {}, createSession: true }, cookie });
      expect(sneaky.status).toBe(400);
      // Age the session past the window: adding a passkey now needs a fresh sign-in.
      const me = (await getCurrentUser(withCookie(cookie)))!;
      await db.update(s.authSessions).set({ createdAt: old }).where(eq(s.authSessions.id, me.sessionId));
      const stale = await call("/passkey/generate-register-options", { cookie });
      expect(stale.status).toBe(403);
    });
  });

  describe("administrators (real sessions, no mocks)", () => {
    it("admin routes need the admin role AND a session that passed two-step verification", async () => {
      const { setUserRole } = await import("@/server/admin/provisioning");
      const filesRoute = await import("@/app/api/admin/books/[bookId]/files/route");
      const upload = (cookie: string) => {
        const body = new FormData();
        body.set("file", new File([Buffer.from("not an epub")], "x.epub"));
        const base = withCookie(cookie);
        const req = new Request(`${ORIGIN}/api/admin/books/${bookId}/files?format=epub`, { method: "POST", body, headers: { cookie, origin: ORIGIN, host: base.headers.get("host")!, "x-forwarded-for": ip } });
        return filesRoute.POST(req, { params: Promise.resolve({ bookId }) } as never);
      };
      const readerCookie = await registerVerified("plain-reader@test.invalid");
      expect((await upload(readerCookie)).status).toBe(404);
      expect((await upload("ll.session_token=forged.value")).status).toBe(401);

      const adminCookie = await registerVerified("real-admin@test.invalid");
      expect((await upload(adminCookie)).status).toBe(404);
      await setUserRole(db as never, { email: "real-admin@test.invalid", role: "admin", actorLabel: "cli:test" });
      // The role is read from the database on each request, but a password-only session is not enough.
      const pwOnly = await upload(adminCookie);
      expect(pwOnly.status).toBe(403);
      expect((await pwOnly.json()).error).toMatch(/Two-step verification required/);

      const { secret, cookie: enrolled } = await enrollTotp(adminCookie);
      const res = await upload(enrolled);
      expect(res.status).toBe(400); // past authorization, refused by the EPUB validation
      expect((await res.json()).error).toMatch(/isn’t an EPUB/);

      // Administrators can't turn two-step verification off.
      const off = await call("/two-factor/disable", { body: { password: "correct horse battery" }, cookie: enrolled });
      expect(off.status).toBe(403);
      expect((await getCurrentUser(withCookie(enrolled)))!.twoFactorEnabled).toBe(true);

      // A fresh sign-in with password + code gets in; tampering with the session row can't fake it.
      const fresh = await signInWithTotp("real-admin@test.invalid", secret);
      expect((await upload(fresh)).status).toBe(400);

      await setUserRole(db as never, { email: "real-admin@test.invalid", role: "reader", actorLabel: "cli:test", allowLastAdminRemoval: true });
      expect((await upload(fresh)).status).toBe(404);
    });

    it("operator recovery removes the second factor and every session, but still needs the password", async () => {
      const { resetSecondFactors, setUserRole, ProvisioningError } = await import("@/server/admin/provisioning");
      const cookie = await registerVerified("lost-phone@test.invalid");
      const { secret } = await enrollTotp(cookie);
      const r = await resetSecondFactors(db as never, { email: "Lost-Phone@test.invalid", actorLabel: "cli:test" });
      expect(r.removedTwoFactor).toBe(true);
      expect(r.endedSessions).toBeGreaterThan(0);
      expect(await getCurrentUser(withCookie(cookie))).toBeNull(); // old sessions are gone
      expect((await signIn("lost-phone@test.invalid", "wrong password!!")).status).toBe(401);
      const res = await signIn("lost-phone@test.invalid", "correct horse battery");
      expect(issuesSession(res)).toBe(true); // password still required
      const u = await userByEmail("lost-phone@test.invalid");
      const [log] = await db.select().from(s.adminAuditLog).where(eq(s.adminAuditLog.targetId, u.id));
      expect(log.action).toBe("user.second_factor_reset");
      expect(JSON.stringify(log)).not.toContain(secret);

      // Administrators need an explicit flag, and stay locked out of admin until they enrol again.
      const adminCookie = await registerVerified("admin-lost@test.invalid");
      await setUserRole(db as never, { email: "admin-lost@test.invalid", role: "admin", actorLabel: "cli:test" });
      await enrollTotp(adminCookie);
      await expect(resetSecondFactors(db as never, { email: "admin-lost@test.invalid", actorLabel: "cli:test" })).rejects.toBeInstanceOf(ProvisioningError);
      await resetSecondFactors(db as never, { email: "admin-lost@test.invalid", actorLabel: "cli:test", allowAdmin: true });
      const back = cookieFrom(await signIn("admin-lost@test.invalid", "correct horse battery"));
      const v = (await getCurrentUser(withCookie(back)))!;
      expect(v.role).toBe("admin");
      expect(v.twoFactorEnabled).toBe(false);
      await setUserRole(db as never, { email: "admin-lost@test.invalid", role: "reader", actorLabel: "cli:test", allowLastAdminRemoval: true });
    });

    it("readers may turn two-step verification off (with their password)", async () => {
      const cookie = await registerVerified("reader-off@test.invalid");
      const { cookie: enrolled } = await enrollTotp(cookie);
      expect((await call("/two-factor/disable", { body: { password: "correct horse battery" }, cookie: enrolled })).status).toBe(200);
      const res = await signIn("reader-off@test.invalid", "correct horse battery");
      expect(issuesSession(res)).toBe(true);
    });
  });

  describe("when email can't be sent", () => {
    it("sign-up fails safely: no session, no unverified sign-in, and the link isn't exposed", async () => {
      vi.stubEnv("EMAIL_DRIVER", "resend");
      vi.stubEnv("RESEND_API_KEY", "re_test_key");
      vi.stubEnv("EMAIL_FROM", "hello@books.example.com");
      const fetchMock = vi.fn(async () => new Response("unavailable", { status: 503 }));
      vi.stubGlobal("fetch", fetchMock);
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const res = await call("/sign-up/email", { body: { email: "no-mail@test.invalid", password: "correct horse battery", name: "No Mail", callbackURL: "/library" } });
        expect(fetchMock).toHaveBeenCalled();
        expect(sessionCookie(res)).toBeUndefined();
        expect(JSON.stringify(await res.json().catch(() => ({})))).not.toMatch(/token=|verify-email/);
        const u = await userByEmail("no-mail@test.invalid");
        if (u) expect(u.emailVerified).toBe(false);
        const signIn = await call("/sign-in/email", { body: { email: "no-mail@test.invalid", password: "correct horse battery" } });
        expect(signIn.status).not.toBe(200);
        expect(sessionCookie(signIn)).toBeUndefined();
        for (const call of errors.mock.calls) expect(JSON.stringify(call)).not.toMatch(/verify-email\?token=/);
      } finally {
        errors.mockRestore();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    });
  });
});
