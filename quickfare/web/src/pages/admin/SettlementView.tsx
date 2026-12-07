// Settlement table shared by the admin page (F-05) and the operator manager portal (F-06).
import type { ReactNode } from 'react';
import type { Settlement } from '../../core/types';
import { downloadCsv } from '../../lib/hooks';
import { formatRs } from '../../core/money';
import { Badge, Button, Card, Money } from '../../components/ui';

export function settlementCsv(s: Settlement) {
  downloadCsv(`quickfare-settlement-${s.date}.csv`, [
    ['Date', 'Status', 'Operator', 'Trips', 'Distance fares', 'Discounts', 'Free rides', 'Fares charged', 'Penalties', 'Refunds', 'Net payable'],
    ...s.lines.map((l) => [s.date, s.status, l.operatorName, l.trips, formatRs(l.grossPaisa), formatRs(l.discountPaisa), formatRs(l.freeRidePaisa),
      formatRs(l.faresPaisa), formatRs(l.penaltiesPaisa), formatRs(l.refundsPaisa), formatRs(l.netPaisa)]),
  ]);
}

export function SettlementCard({ s, action }: { s: Settlement; action?: ReactNode }) {
  return (
    <Card className="print-sheet">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">Settlement for {s.date}</h2>
          <div className="text-sm text-muted">
            {s.status === 'APPROVED' ? `Approved and locked by ${s.approvedBy} on ${new Date(s.approvedAt!).toLocaleString()}` : 'Draft - numbers update until it is approved'}
          </div>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <Badge value={s.status} />
          <Button variant="secondary" onClick={() => settlementCsv(s)}>⬇ CSV</Button>
          <Button variant="secondary" onClick={() => window.print()}>🖨️ PDF</Button>
          {action}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="py-2">Operator</th><th className="py-2 text-right">Trips</th><th className="py-2 text-right">Distance fares</th>
              <th className="py-2 text-right">Discounts</th><th className="py-2 text-right">Free rides</th><th className="py-2 text-right">Fares</th>
              <th className="py-2 text-right">Penalties</th><th className="py-2 text-right">Refunds</th><th className="py-2 text-right">Net payable</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {s.lines.map((l) => (
              <tr key={l.operatorId}>
                <td className="py-2 font-semibold">{l.operatorName}</td>
                <td className="py-2 text-right tabular-nums">{l.trips}</td>
                <td className="py-2 text-right"><Money paisa={l.grossPaisa} /></td>
                <td className="py-2 text-right text-muted">−<Money paisa={l.discountPaisa} /></td>
                <td className="py-2 text-right text-muted">−<Money paisa={l.freeRidePaisa} /></td>
                <td className="py-2 text-right"><Money paisa={l.faresPaisa} /></td>
                <td className="py-2 text-right"><Money paisa={l.penaltiesPaisa} /></td>
                <td className="py-2 text-right text-red-700">−<Money paisa={l.refundsPaisa} /></td>
                <td className="py-2 text-right font-bold"><Money paisa={l.netPaisa} /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-stone-300 font-bold">
              <td className="py-2" colSpan={8}>Total</td>
              <td className="py-2 text-right"><Money paisa={s.totalNetPaisa} /></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">Net payable = fares + penalties − refunds. Discounts and free rides are the public's saving, shown for information.</p>
    </Card>
  );
}
