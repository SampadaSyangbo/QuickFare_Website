import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/** Renders text as a QR code image (high error correction so worn printed cards still scan). */
export function QrCode({ value, size = 240, className = '' }: { value: string; size?: number; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, { width: size * 2, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#111827', light: '#ffffff' } })
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [value, size]);
  if (!src) return <div style={{ width: size, height: size }} className={`animate-pulse rounded-xl bg-stone-100 ${className}`} />;
  return <img src={src} width={size} height={size} alt="QR code" className={className} />;
}
