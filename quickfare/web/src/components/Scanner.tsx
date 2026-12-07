// Camera QR scanner (C-05). Works with phone rear cameras and laptop webcams.
// Browsers only allow the camera on HTTPS pages (or http://localhost).
import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Button } from './ui';

interface Props {
  onScan: (text: string) => void;
  paused?: boolean;
}

export function Scanner({ onScan, paused }: Props) {
  const id = useRef(`qr-${Math.random().toString(36).slice(2)}`);
  const qr = useRef<Html5Qrcode | null>(null);
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [cameraId, setCameraId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [torchOk, setTorchOk] = useState(false);
  const [torch, setTorch] = useState(false);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const last = useRef({ text: '', at: 0 });

  useEffect(() => {
    Html5Qrcode.getCameras()
      .then((list) => {
        setCameras(list);
        const back = list.find((c) => /back|rear|environment/i.test(c.label));
        setCameraId((back ?? list[list.length - 1])?.id ?? null);
        if (!list.length) setError('No camera found. Use "Type card number" instead.');
      })
      .catch(() => setError('Camera permission was refused or the page is not on HTTPS. You can still type the card number.'));
  }, []);

  useEffect(() => {
    if (!cameraId) return;
    const scanner = new Html5Qrcode(id.current, { verbose: false });
    qr.current = scanner;
    let stopped = false;
    scanner
      .start(
        cameraId,
        { fps: 10, qrbox: (w, h) => ({ width: Math.min(w, h, 300) * 0.8, height: Math.min(w, h, 300) * 0.8 }) },
        (text) => {
          if (pausedRef.current) return;
          const now = Date.now();
          // ignore the same code repeated by the camera within 3 s (the server also guards 10 s)
          if (text === last.current.text && now - last.current.at < 3000) return;
          last.current = { text, at: now };
          onScanRef.current(text);
        },
        () => {},
      )
      .then(() => {
        if (stopped) return;
        try {
          const caps = scanner.getRunningTrackCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchOk(!!caps.torch);
        } catch {
          setTorchOk(false);
        }
      })
      .catch(() => setError('Could not start the camera.'));
    return () => {
      stopped = true;
      if (scanner.isScanning) scanner.stop().catch(() => {});
    };
  }, [cameraId]);

  const toggleTorch = async () => {
    try {
      await qr.current?.applyVideoConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] } as MediaTrackConstraints);
      setTorch(!torch);
    } catch {
      setTorchOk(false);
    }
  };

  return (
    <div>
      <div id={id.current} className="mx-auto aspect-square w-full max-w-sm overflow-hidden rounded-2xl bg-black" />
      {error && <p className="mt-2 text-center text-sm text-amber-300">{error}</p>}
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        {cameras.length > 1 && (
          <select
            value={cameraId ?? ''}
            onChange={(e) => setCameraId(e.target.value)}
            className="min-h-12 rounded-xl border border-white/20 bg-white/10 px-3 text-white"
            aria-label="Camera"
          >
            {cameras.map((c) => <option key={c.id} value={c.id} className="text-ink">{c.label || 'Camera'}</option>)}
          </select>
        )}
        {torchOk && <Button variant="secondary" onClick={toggleTorch}>{torch ? '🔦 Torch off' : '🔦 Torch on'}</Button>}
      </div>
    </div>
  );
}
