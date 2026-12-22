// "Today" for the API is the server's UTC date, as YYYY-MM-DD.
export function today(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
