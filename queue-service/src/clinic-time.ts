const CLINIC_TZ = process.env.CLINIC_TZ ?? 'Asia/Jerusalem';

// Returns today's date as 'YYYY-MM-DD' in the clinic time zone, not the server's.
// The 'en-CA' locale is used because it formats dates as year-month-day.
export function serviceDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: CLINIC_TZ }).format(now);
}
