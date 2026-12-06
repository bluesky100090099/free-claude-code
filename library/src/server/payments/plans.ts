import "server-only";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { db } from "@/server/db/client";
import { subscriptionPlanBooks, subscriptionPlans } from "@/server/db/schema";

/** Active plans that would let a member read this book, cheapest first. */
export async function plansCoveringBook(book: { id: string; subscriptionEligible: boolean }) {
  if (!book.subscriptionEligible) return [];
  const selected = db.select({ id: subscriptionPlanBooks.planId }).from(subscriptionPlanBooks).where(eq(subscriptionPlanBooks.bookId, book.id));
  return db
    .select()
    .from(subscriptionPlans)
    .where(and(eq(subscriptionPlans.active, true), or(eq(subscriptionPlans.scope, "all_eligible"), inArray(subscriptionPlans.id, selected))))
    .orderBy(asc(subscriptionPlans.priceCents));
}
