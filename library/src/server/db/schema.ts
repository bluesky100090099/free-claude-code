import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ enums */

export const userRole = pgEnum("user_role", ["reader", "admin"]);
export const bookStatus = pgEnum("book_status", ["draft", "published", "archived"]);
export const bookFormat = pgEnum("book_format", ["epub", "pdf"]);
export const previewMode = pgEnum("preview_mode", ["percent", "chapters", "manual"]);
export const contributorRole = pgEnum("contributor_role", [
  "author",
  "editor",
  "translator",
  "illustrator",
  "narrator",
]);
export const orderStatus = pgEnum("order_status", [
  "pending",
  "paid",
  "failed",
  "canceled",
  "refunded",
]);
export const couponScope = pgEnum("coupon_scope", ["all_books", "selected_books"]);
export const entitlementSource = pgEnum("entitlement_source", ["purchase", "grant"]);
export const subscriptionStatus = pgEnum("subscription_status", [
  "incomplete",
  "trialing",
  "active",
  "past_due",
  "canceled",
  "expired",
]);
export const billingInterval = pgEnum("billing_interval", ["month", "year"]);
export const planScope = pgEnum("plan_scope", ["all_eligible", "selected"]);
export const season = pgEnum("season", ["winter", "spring", "summer", "autumn"]);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

/* ------------------------------------------------------------------ identity */

/*
 * Identity tables follow Better Auth's model (user, session, account, verification), mapped
 * onto our own table names. Passwords live in `auth_accounts.password` (credential provider),
 * hashed with Argon2id. See src/server/auth/auth.ts.
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    /** Never settable through sign-up or profile updates (Better Auth `input: false`). */
    role: userRole("role").notNull().default("reader"),
    /** Hemisphere used for automatic seasons (null = infer / default northern). */
    hemisphere: text("hemisphere"),
    /** Managed by the Better Auth two-factor plugin (`input: false`). */
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("users_email_lower_idx").on(sql`lower(${t.email})`),
    check("users_hemisphere_check", sql`${t.hemisphere} is null or ${t.hemisphere} in ('northern', 'southern')`),
  ],
);

/** Database sessions. Better Auth stores an opaque token; the cookie carries it, signed. */
export const authSessions = pgTable(
  "auth_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    token: text("token").notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    /**
     * When this session was created by passing a second factor (TOTP, backup code or a
     * user-verified passkey). Null for password-only sessions. Set only by the server.
     */
    secondFactorAt: timestamp("second_factor_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("auth_sessions_user_idx").on(t.userId)],
);

/** TOTP secrets (encrypted by Better Auth) and backup codes (encrypted) per user. */
export const twoFactors = pgTable(
  "two_factors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
  },
  (t) => [uniqueIndex("two_factors_user_idx").on(t.userId), index("two_factors_secret_idx").on(t.secret)],
);

/**
 * WebAuthn credentials (passkeys and FIDO2 security keys). Only the public key and
 * metadata are stored: biometrics never leave the reader's device.
 */
export const passkeys = pgTable(
  "passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    aaguid: text("aaguid"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (t) => [index("passkeys_user_idx").on(t.userId), uniqueIndex("passkeys_credential_idx").on(t.credentialID)],
);

/** Account security activity shown to the reader (no secrets, codes or keys). */
export const securityEvents = pgTable(
  "security_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("security_events_user_idx").on(t.userId, t.createdAt)],
);

/** Sign-in methods. For email + password, providerId = "credential" and `password` is the hash. */
export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    ...timestamps,
  },
  (t) => [
    index("auth_accounts_user_idx").on(t.userId),
    uniqueIndex("auth_accounts_provider_account_idx").on(t.providerId, t.accountId),
  ],
);

/** Short-lived tokens (password reset, email verification). */
export const authVerifications = pgTable(
  "auth_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index("auth_verifications_identifier_idx").on(t.identifier)],
);

/** Better Auth's own rate-limit counters (sign-in, sign-up, password reset). */
export const authRateLimits = pgTable("auth_rate_limits", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

/* ------------------------------------------------------------------ catalog */

/** Publishers make the catalog multi-tenant-ready; initially there is one (the owner). */
export const publishers = pgTable("publishers", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  ...timestamps,
});

export const contributors = pgTable("contributors", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  bio: text("bio"),
  ...timestamps,
});

export const books = pgTable(
  "books",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    publisherId: uuid("publisher_id")
      .notNull()
      .references(() => publishers.id),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    /** Short description for cards and SEO. */
    description: text("description").notNull().default(""),
    /** Longer synopsis (plain text, paragraphs separated by blank lines). */
    synopsis: text("synopsis").notNull().default(""),
    language: text("language").notNull().default("en"),
    publishedOn: date("published_on"),
    pageCount: integer("page_count"),
    status: bookStatus("status").notNull().default("draft"),

    priceCents: integer("price_cents").notNull().default(0),
    currency: text("currency").notNull().default("USD"),

    /** Cover in private storage (served via /api/covers). Null → generated cover. */
    coverKey: text("cover_key"),
    /** Colours for the generated cover and the 3D spine. */
    coverColor: text("cover_color").notNull().default("#4a3424"),
    coverAccent: text("cover_accent").notNull().default("#c89448"),

    previewMode: previewMode("preview_mode").notNull().default("percent"),
    previewPercent: integer("preview_percent").notNull().default(50),
    previewChapters: integer("preview_chapters"),
    /** Manual boundary: {chapterIndex, blockIndex} for EPUB or {page} for PDF. */
    previewManual: jsonb("preview_manual").$type<{
      chapterIndex?: number;
      blockIndex?: number;
      page?: number;
    }>(),

    allowOnlineReading: boolean("allow_online_reading").notNull().default(true),
    allowEpubDownload: boolean("allow_epub_download").notNull().default(false),
    allowPdfDownload: boolean("allow_pdf_download").notNull().default(false),
    subscriptionEligible: boolean("subscription_eligible").notNull().default(true),
    /** Sold individually? (false = subscription-only). */
    purchasable: boolean("purchasable").notNull().default(true),

    featured: boolean("featured").notNull().default(false),
    /** Cached popularity (purchases + reads); recomputed periodically. */
    popularity: integer("popularity").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index("books_status_idx").on(t.status),
    index("books_published_idx").on(t.publishedOn),
    check("books_preview_percent_range", sql`${t.previewPercent} between 0 and 100`),
    check("books_price_nonneg", sql`${t.priceCents} >= 0`),
  ],
);

export const bookContributors = pgTable(
  "book_contributors",
  {
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    contributorId: uuid("contributor_id")
      .notNull()
      .references(() => contributors.id, { onDelete: "restrict" }),
    role: contributorRole("role").notNull().default("author"),
    position: integer("position").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.bookId, t.contributorId, t.role] })],
);

export const genres = pgTable("genres", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
});

export const bookGenres = pgTable(
  "book_genres",
  {
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    genreId: uuid("genre_id")
      .notNull()
      .references(() => genres.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.bookId, t.genreId] })],
);

export type ChapterManifest = {
  index: number;
  /** Normalised path of the XHTML document inside the EPUB (zip path). */
  path: string;
  title: string;
  /** Excluded from the reading order when the EPUB marks it linear="no". */
  linear: boolean;
  /** Plain-text length, used for percentage previews. */
  textLength: number;
  /** Plain-text length of each top-level block, for block-precise preview boundaries. */
  blockLengths: number[];
};

export type TocEntry = {
  title: string;
  chapterIndex: number;
  depth: number;
  /** Fragment id inside the chapter, without "#". */
  fragment: string | null;
};

/** A non-chapter resource and where it is first used, so it is served only once that point is readable. */
export type EpubResource = {
  path: string;
  mediaType: string;
  kind: "image" | "style" | "font" | "other";
  firstUse: { chapterIndex: number; blockIndex: number } | null;
};

export type EpubManifest = {
  format: "epub";
  /** Bumped when the ingestion format changes, so stale manifests can be rebuilt. */
  version: number;
  title: string;
  language: string;
  chapters: ChapterManifest[];
  toc: TocEntry[];
  resources: EpubResource[];
  totalTextLength: number;
};

export type PdfManifest = {
  format: "pdf";
  version: number;
  pageCount: number;
  toc: { title: string; page: number; depth: number }[];
};

export type FileManifest = EpubManifest | PdfManifest;

export const bookFiles = pgTable(
  "book_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    format: bookFormat("format").notNull(),
    storageKey: text("storage_key").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    originalFilename: text("original_filename").notNull(),
    manifest: jsonb("manifest").$type<FileManifest>().notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("book_files_book_format_idx").on(t.bookId, t.format)],
);

export const collections = pgTable("collections", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  featured: boolean("featured").notNull().default(false),
  position: integer("position").notNull().default(0),
  ...timestamps,
});

export const collectionBooks = pgTable(
  "collection_books",
  {
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.collectionId, t.bookId] })],
);

/* ------------------------------------------------------------------ commerce */

/**
 * Discount codes for single-book purchases. Either a percentage (1–90) or a fixed amount in
 * one currency. The discount is fixed on the order at checkout; the payment webhook must then
 * match the reduced total exactly. Codes are stored upper-case.
 */
export const coupons = pgTable(
  "coupons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    description: text("description").notNull().default(""),
    percentOff: integer("percent_off"),
    amountOffCents: integer("amount_off_cents"),
    /** Required with amountOffCents: the code only applies to books priced in this currency. */
    currency: text("currency"),
    scope: couponScope("scope").notNull().default("all_books"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    /** Paid orders plus open checkouts; null = unlimited. */
    maxRedemptions: integer("max_redemptions"),
    oncePerReader: boolean("once_per_reader").notNull().default(true),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("coupons_code_idx").on(t.code),
    check("coupons_one_kind", sql`(${t.percentOff} is null) <> (${t.amountOffCents} is null)`),
    check("coupons_percent_range", sql`${t.percentOff} is null or ${t.percentOff} between 1 and 90`),
    check("coupons_amount_positive", sql`${t.amountOffCents} is null or (${t.amountOffCents} > 0 and ${t.currency} is not null)`),
    check("coupons_code_format", sql`${t.code} ~ '^[A-Z0-9][A-Z0-9-]{2,31}$'`),
  ],
);

export const couponBooks = pgTable(
  "coupon_books",
  {
    couponId: uuid("coupon_id")
      .notNull()
      .references(() => coupons.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.couponId, t.bookId] })],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    status: orderStatus("status").notNull().default("pending"),
    provider: text("provider").notNull(),
    /** Provider's checkout/payment id; unique per provider. */
    providerRef: text("provider_ref"),
    totalCents: integer("total_cents").notNull(),
    currency: text("currency").notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    /** A pending order is abandoned (canceled) after this time. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    /** Discount code applied at checkout; totalCents is already reduced by discountCents. */
    couponId: uuid("coupon_id").references(() => coupons.id, { onDelete: "restrict" }),
    discountCents: integer("discount_cents").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index("orders_user_idx").on(t.userId),
    index("orders_coupon_idx").on(t.couponId),
    uniqueIndex("orders_provider_ref_idx").on(t.provider, t.providerRef),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "restrict" }),
    /** Price captured at checkout time. */
    priceCents: integer("price_cents").notNull(),
    currency: text("currency").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.bookId] })],
);

/** Permanent ownership. Never deleted by subscription changes; only revoked (e.g. refund). */
export const entitlements = pgTable(
  "entitlements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "restrict" }),
    source: entitlementSource("source").notNull(),
    orderId: uuid("order_id").references(() => orders.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("entitlements_user_book_source_idx").on(t.userId, t.bookId, t.source)],
);

export const subscriptionPlans = pgTable("subscription_plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  priceCents: integer("price_cents").notNull(),
  currency: text("currency").notNull().default("USD"),
  interval: billingInterval("interval").notNull().default("month"),
  intervalCount: integer("interval_count").notNull().default(1),
  scope: planScope("scope").notNull().default("all_eligible"),
  /** With scope=selected: newly published eligible books are added automatically. */
  includesNewReleases: boolean("includes_new_releases").notNull().default(true),
  allowsDownloads: boolean("allows_downloads").notNull().default(false),
  active: boolean("active").notNull().default(true),
  /** Price id at the payment provider (e.g. Stripe price_...). */
  providerPriceRef: text("provider_price_ref"),
  ...timestamps,
});

export const subscriptionPlanBooks = pgTable(
  "subscription_plan_books",
  {
    planId: uuid("plan_id")
      .notNull()
      .references(() => subscriptionPlans.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.planId, t.bookId] })],
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    planId: uuid("plan_id")
      .notNull()
      .references(() => subscriptionPlans.id),
    status: subscriptionStatus("status").notNull().default("incomplete"),
    provider: text("provider").notNull(),
    providerRef: text("provider_ref"),
    /**
     * The provider's own id for the recurring subscription, when it differs from the
     * checkout reference (Paddle: the checkout is a transaction, renewals belong to a
     * subscription). Set only by the activation payment event.
     */
    providerSubscriptionRef: text("provider_subscription_ref"),
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    /** Price captured at checkout; payment events must match it. Null for manual memberships. */
    priceCents: integer("price_cents"),
    currency: text("currency"),
    ...timestamps,
  },
  (t) => [
    index("subscriptions_user_idx").on(t.userId),
    uniqueIndex("subscriptions_provider_ref_idx").on(t.provider, t.providerRef),
    uniqueIndex("subscriptions_provider_sub_ref_idx").on(t.provider, t.providerSubscriptionRef),
  ],
);

/** Every webhook event processed, for idempotency and audit. */
export const paymentEvents = pgTable(
  "payment_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: text("provider").notNull(),
    providerEventId: text("provider_event_id").notNull(),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull(),
    /** processed = applied; rejected = failed a consistency check and changed nothing. */
    outcome: text("outcome").notNull().default("processed"),
    reason: text("reason"),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, { onDelete: "set null" }),
    processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("payment_events_provider_event_idx").on(t.provider, t.providerEventId)],
);

/* ------------------------------------------------------------------ reading */

export type Locator =
  | { format: "epub"; chapterIndex: number; /** 0..1 scroll position within chapter */ progress: number }
  | { format: "pdf"; page: number };

export const readingProgress = pgTable(
  "reading_progress",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    locator: jsonb("locator").$type<Locator>().notNull(),
    /** 0..100 of the whole book. */
    percent: integer("percent").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.bookId] })],
);

export const bookmarks = pgTable(
  "bookmarks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    locator: jsonb("locator").$type<Locator>().notNull(),
    label: text("label").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("bookmarks_user_book_idx").on(t.userId, t.bookId)],
);

export const savedBooks = pgTable(
  "saved_books",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.bookId] })],
);

export const downloads = pgTable(
  "downloads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    format: bookFormat("format").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("downloads_user_idx").on(t.userId)],
);

/* ------------------------------------------------------------------ settings */

/** Small key/value store for admin-configurable settings (seasonal schedule, etc.). */
export const siteSettings = pgTable("site_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/** Optional licensed recordings that replace a synthesised soundscape layer. */
export const audioAssets = pgTable("audio_assets", {
  id: uuid("id").primaryKey().defaultRandom(),
  season: season("season").notNull(),
  /** Layer id from the season config, e.g. "rain", "wind", "birds". */
  layer: text("layer").notNull(),
  storageKey: text("storage_key").notNull(),
  mimeType: text("mime_type").notNull(),
  /** Free text: licence name + source, shown in the credits. Required. */
  license: text("license").notNull(),
  attribution: text("attribution").notNull().default(""),
  gain: integer("gain").notNull().default(70),
  active: boolean("active").notNull().default(true),
  ...timestamps,
});

/** Fixed-window rate-limit counters (works across multiple server instances). */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull().default(0),
});

/* ------------------------------------------------------------------ administration */

/**
 * Append-only record of administrative actions (who, what, when, from where). Written by
 * the admin dashboard and the admin provisioning command; never shown to readers.
 */
export const adminAuditLog = pgTable(
  "admin_audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null for actions taken by the command-line provisioning tool, or if the admin was deleted. */
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    /** Email of the admin, or "cli:<os user>" for the provisioning command. Kept if the user is deleted. */
    actorLabel: text("actor_label").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    summary: text("summary").notNull().default(""),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("admin_audit_created_idx").on(t.createdAt), index("admin_audit_target_idx").on(t.targetType, t.targetId)],
);
