export class ApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Accepts 98XXXXXXXX, 97XXXXXXXX, +977 98XXXXXXXX or 977-98XXXXXXXX. Returns 10 digits. */
export function normalisePhone(input: string): string {
  let d = input.replace(/[\s\-()]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  if (d.startsWith('977') && d.length === 13) d = d.slice(3);
  if (!/^9[678]\d{8}$/.test(d)) throw new ApiError('Enter a valid 10-digit Nepali mobile number (e.g. 98XXXXXXXX)');
  return d;
}

/** Calendar date (YYYY-MM-DD) in Nepal time, UTC+05:45. */
export function kathmanduDate(iso: string): string {
  const t = new Date(iso).getTime() + (5 * 60 + 45) * 60000;
  return new Date(t).toISOString().slice(0, 10);
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return 'Something went wrong';
}
