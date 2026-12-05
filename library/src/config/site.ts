/** Brand + site-wide configuration. Change these to rebrand without touching components. */
export const site = {
  name: "Lantern & Leaf",
  tagline: "A library that changes with the seasons",
  description:
    "Step into a living library: wander seasonal reading rooms, read generous free previews, and build your own collection of ebooks.",
  publisherName: "Lantern & Leaf Press",
  defaultCurrency: "USD",
  /** Default share of each book readable for free. */
  defaultPreviewPercent: 50,
} as const;

export function appUrl(path = "/"): string {
  const base = process.env.APP_URL ?? "http://localhost:3000";
  return new URL(path, base).toString();
}
