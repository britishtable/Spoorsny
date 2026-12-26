/** The day of an instant in South Africa, as YYYY-MM-DD: a hike is dated where it was walked. */
export function saDate(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(ms));
}
