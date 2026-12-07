// 16-digit QuickFare card numbers with a Luhn check digit, e.g. 9779 1234 5678 9012.

export function luhnCheckDigit(partial: string): number {
  let sum = 0;
  // Double every second digit starting from the right of the partial number.
  for (let i = 0; i < partial.length; i++) {
    let d = Number(partial[partial.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidCardNumber(num: string): boolean {
  const digits = num.replace(/\s/g, '');
  if (!/^\d{16}$/.test(digits)) return false;
  return luhnCheckDigit(digits.slice(0, 15)) === Number(digits[15]);
}

export function makeCardNumber(randomDigits11: string): string {
  const partial = '9779' + randomDigits11;
  return partial + luhnCheckDigit(partial);
}

export function formatCardNumber(num: string): string {
  return num.replace(/\s/g, '').replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function maskCardNumber(num: string): string {
  const d = num.replace(/\s/g, '');
  return `•••• ${d.slice(-4)}`;
}
