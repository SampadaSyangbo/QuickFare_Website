// Audit log (A-13): who did what, when, with before and after values. Read-only.
import { useState } from 'react';
import { api } from '../../api';
import { fmtTime, useData } from '../../lib/hooks';
import { Alert, Empty, PageHeader, Pager, Spinner, Table } from '../../components/ui';

const short = (v: unknown) => (v == null ? '-' : JSON.stringify(v).slice(0, 140));

export default function AdminAudit() {
  const [page, setPage] = useState(0);
  const log = useData(() => api.auditLog(page, 25), [page], { live: true });
  return (
    <div>
      <PageHeader icon="🧾" title="Audit log" subtitle="Every admin and cashier action. Entries cannot be edited or deleted." />
      {log.loading && !log.data ? <Spinner /> : log.error ? <Alert>{log.error}</Alert> : !log.data?.rows.length ? <Empty>No entries yet.</Empty> : (
        <>
          <Table head={['When', 'Who', 'Action', 'Item', 'Before', 'After', 'Reason']}>
            {log.data.rows.map((e) => (
              <tr key={e.id} className="align-top">
                <td className="whitespace-nowrap px-4 py-2">{fmtTime(e.at)}</td>
                <td className="px-4 py-2">{e.actorName}</td>
                <td className="px-4 py-2 font-semibold">{e.action}</td>
                <td className="px-4 py-2 text-xs">{e.entity}<div className="font-mono text-muted">{e.entityId.slice(0, 12)}</div></td>
                <td className="max-w-[200px] break-all px-4 py-2 font-mono text-xs text-muted">{short(e.before)}</td>
                <td className="max-w-[200px] break-all px-4 py-2 font-mono text-xs">{short(e.after)}</td>
                <td className="px-4 py-2">{e.reason ?? '-'}</td>
              </tr>
            ))}
          </Table>
          <Pager page={page} total={log.data.total} size={25} onPage={setPage} />
        </>
      )}
    </div>
  );
}
