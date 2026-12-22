const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function usd(amount: number | null): string {
  return amount === null ? "unknown" : USD.format(amount);
}

/** Removes control and invisible formatting characters, such as terminal escape codes. */
export function plain(text: string): string {
  return text.replaceAll(/[\p{Cc}\p{Cf}]/gu, "");
}

export function markdownCell(text: string): string {
  return plain(text).replaceAll(/[\\`*_[\]<>|]/g, "\\$&");
}

/** Quotes a CSV field and stops spreadsheets from running it as a formula. */
export function csvField(text: string): string {
  const clean = plain(text);
  const safe = /^[=+\-@]/.test(clean) ? `'${clean}` : clean;
  return /[",]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
