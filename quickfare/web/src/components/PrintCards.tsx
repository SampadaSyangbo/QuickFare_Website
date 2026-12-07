// Print-ready sheet of physical QuickFare cards (A-04). Use the browser's
// "Print -> Save as PDF". The QR codes and activation codes are shown only now.
import type { PrintableCard } from '../api/types';
import { formatCardNumber } from '../core/cardNumber';
import { QrCode } from './QrCode';
import { Alert, Button } from './ui';

export function PrintCards({ cards, onDone }: { cards: PrintableCard[]; onDone?: () => void }) {
  return (
    <div className="print-sheet">
      <div className="no-print mb-4 space-y-3">
        <Alert kind="warning">
          These QR codes and activation codes are shown <b>only once</b> - the system keeps only scrambled copies. Print or save as PDF now.
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => window.print()}>🖨️ Print / Save as PDF</Button>
          {onDone && <Button variant="secondary" onClick={onDone}>Done</Button>}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 print:grid-cols-2">
        {cards.map((c) => (
          <div key={c.cardNumber} className="flex break-inside-avoid items-center gap-4 rounded-2xl border-2 border-brand-700 bg-white p-4" style={{ minHeight: '54mm' }}>
            <QrCode value={c.qrPayload} size={130} />
            <div className="min-w-0 flex-1">
              <div className="text-lg font-extrabold text-brand-800">Quick<span className="text-accent-600">Fare</span></div>
              <div className="truncate text-sm font-semibold">{c.holderName}</div>
              <div className="mt-1 font-mono text-base tracking-wider">{formatCardNumber(c.cardNumber)}</div>
              <div className="mt-1 text-xs text-muted">Activation code: <b className="font-mono text-ink">{c.activationCode}</b></div>
              <div className="mt-1 text-[10px] leading-tight text-muted">
                Show this card to the conductor when you get on and off. Recharge at any QuickFare counter.
                <br />चढ्दा र ओर्लँदा कन्डक्टरलाई देखाउनुहोस्।
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
