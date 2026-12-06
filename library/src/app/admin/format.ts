export const dateTime = (d: Date | string | null | undefined) =>
  d ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(d)) + " UTC" : "—";
export const dateOnly = (d: Date | string | null | undefined) => (d ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(d)) : "—");
export const bytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const STATUS_STYLE = {
  published: "bg-moss/15 text-moss",
  draft: "bg-brass/15 text-brass",
  archived: "bg-ink/10 text-ink-soft",
} as const;
