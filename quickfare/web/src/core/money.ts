// Money helpers. Amounts are always integer paisa.

export function formatRs(paisa: number): string {
  const negative = paisa < 0;
  const abs = Math.abs(Math.round(paisa));
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  const withCommas = rupees.toLocaleString('en-IN');
  return `${negative ? '-' : ''}Rs. ${withCommas}.${p.toString().padStart(2, '0')}`;
}

/** Parse a rupee amount typed by a user ("150", "150.5", "1,200.25") into paisa. */
export function parseRs(input: string): number | null {
  const clean = input.replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [r, p = ''] = clean.split('.');
  return Number(r) * 100 + Number(p.padEnd(2, '0'));
}
