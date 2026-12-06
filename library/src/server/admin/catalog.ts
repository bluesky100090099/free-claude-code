import "server-only";
import { asc, eq, ne, and, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db/client";
import { bookContributors, bookGenres, contributors, genres } from "@/server/db/schema";
import { audit } from "./audit";
import { AdminInputError, parseWith, SLUG_RE, slugify } from "./errors";
import type { Admin } from "./guard";

type Ctx = { ip?: string | null };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const slugField = z
  .string()
  .trim()
  .toLowerCase()
  .max(100, "Use at most 100 characters.")
  .refine((v) => v === "" || SLUG_RE.test(v), "Use lowercase letters, digits and single hyphens.");

// ─── Contributors (authors, editors, translators…) ─────────────────────────────────────────

export const contributorSchema = z.object({
  name: z.string().trim().min(1, "A name is required.").max(120, "Use at most 120 characters."),
  slug: slugField,
  bio: z
    .string()
    .trim()
    .max(5000, "Keep the biography under 5,000 characters.")
    .transform((v) => (v === "" ? null : v)),
});
export type ContributorInput = z.input<typeof contributorSchema>;

export async function listContributors() {
  return db
    .select({
      id: contributors.id,
      name: contributors.name,
      slug: contributors.slug,
      bio: contributors.bio,
      books: sql<number>`(select count(distinct ${bookContributors.bookId})::int from ${bookContributors} where ${bookContributors.contributorId} = ${contributors.id})`,
    })
    .from(contributors)
    .orderBy(asc(contributors.name));
}

async function uniqueSlug(table: typeof contributors | typeof genres, wanted: string, name: string, exceptId?: string) {
  const base = wanted || slugify(name) || "item";
  const taken = async (s: string) =>
    (await db.select({ id: table.id }).from(table).where(exceptId ? and(eq(table.slug, s), ne(table.id, exceptId)) : eq(table.slug, s))).length > 0;
  if (wanted) {
    if (await taken(wanted)) throw new AdminInputError("Please correct the highlighted fields.", { slug: "This slug is already in use." });
    return wanted;
  }
  let slug = base;
  for (let i = 2; await taken(slug); i++) slug = `${base}-${i}`;
  return slug;
}

export async function saveContributor(admin: Admin, id: string | null, input: ContributorInput, ctx: Ctx = {}) {
  const v = parseWith(contributorSchema, input);
  if (id && !UUID.test(id)) throw new AdminInputError("That contributor doesn’t exist.");
  const slug = await uniqueSlug(contributors, v.slug, v.name, id ?? undefined);
  return db.transaction(async (tx) => {
    if (id) {
      const [row] = await tx.update(contributors).set({ name: v.name, slug, bio: v.bio }).where(eq(contributors.id, id)).returning({ id: contributors.id });
      if (!row) throw new AdminInputError("That contributor doesn’t exist.");
      await audit(admin, { action: "contributor.updated", targetType: "contributor", targetId: id, summary: `Edited contributor ${v.name}` }, { tx, ip: ctx.ip });
      return row;
    }
    const [row] = await tx.insert(contributors).values({ name: v.name, slug, bio: v.bio }).returning({ id: contributors.id });
    await audit(admin, { action: "contributor.created", targetType: "contributor", targetId: row.id, summary: `Added contributor ${v.name}` }, { tx, ip: ctx.ip });
    return row;
  });
}

export async function deleteContributor(admin: Admin, id: string, ctx: Ctx = {}) {
  if (!UUID.test(id)) throw new AdminInputError("That contributor doesn’t exist.");
  const [c] = await db.select().from(contributors).where(eq(contributors.id, id));
  if (!c) throw new AdminInputError("That contributor doesn’t exist.");
  const [{ n }] = await db.select({ n: sql<number>`count(distinct ${bookContributors.bookId})::int` }).from(bookContributors).where(eq(bookContributors.contributorId, id));
  if (n > 0) throw new AdminInputError(`${c.name} is credited on ${n} book${n === 1 ? "" : "s"}. Remove those credits first.`);
  await db.transaction(async (tx) => {
    await tx.delete(contributors).where(eq(contributors.id, id));
    await audit(admin, { action: "contributor.deleted", targetType: "contributor", targetId: id, summary: `Deleted contributor ${c.name}` }, { tx, ip: ctx.ip });
  });
}

// ─── Categories (genres) ───────────────────────────────────────────────────────────────────

export const genreSchema = z.object({
  name: z.string().trim().min(1, "A name is required.").max(60, "Use at most 60 characters."),
  slug: slugField,
});
export type GenreInput = z.input<typeof genreSchema>;

export async function listGenresWithCounts() {
  return db
    .select({
      id: genres.id,
      name: genres.name,
      slug: genres.slug,
      books: sql<number>`(select count(*)::int from ${bookGenres} where ${bookGenres.genreId} = ${genres.id})`,
    })
    .from(genres)
    .orderBy(asc(genres.name));
}

export async function saveGenre(admin: Admin, id: string | null, input: GenreInput, ctx: Ctx = {}) {
  const v = parseWith(genreSchema, input);
  if (id && !UUID.test(id)) throw new AdminInputError("That category doesn’t exist.");
  const slug = await uniqueSlug(genres, v.slug, v.name, id ?? undefined);
  return db.transaction(async (tx) => {
    if (id) {
      const [row] = await tx.update(genres).set({ name: v.name, slug }).where(eq(genres.id, id)).returning({ id: genres.id });
      if (!row) throw new AdminInputError("That category doesn’t exist.");
      await audit(admin, { action: "genre.updated", targetType: "genre", targetId: id, summary: `Edited category ${v.name}` }, { tx, ip: ctx.ip });
      return row;
    }
    const [row] = await tx.insert(genres).values({ name: v.name, slug }).returning({ id: genres.id });
    await audit(admin, { action: "genre.created", targetType: "genre", targetId: row.id, summary: `Added category ${v.name}` }, { tx, ip: ctx.ip });
    return row;
  });
}

export async function deleteGenre(admin: Admin, id: string, ctx: Ctx = {}) {
  if (!UUID.test(id)) throw new AdminInputError("That category doesn’t exist.");
  const [g] = await db.select().from(genres).where(eq(genres.id, id));
  if (!g) throw new AdminInputError("That category doesn’t exist.");
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(bookGenres).where(eq(bookGenres.genreId, id));
  if (n > 0) throw new AdminInputError(`${g.name} is used by ${n} book${n === 1 ? "" : "s"}. Remove it from those books first.`);
  await db.transaction(async (tx) => {
    await tx.delete(genres).where(eq(genres.id, id));
    await audit(admin, { action: "genre.deleted", targetType: "genre", targetId: id, summary: `Deleted category ${g.name}` }, { tx, ip: ctx.ip });
  });
}
