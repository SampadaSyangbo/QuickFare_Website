// Operators, vehicles and staff (A-03). Conductors are assigned to vehicles here.
import { useState } from 'react';
import { api } from '../../api';
import type { Role, Vehicle } from '../../core/types';
import { useAction, useData } from '../../lib/hooks';
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner, Table } from '../../components/ui';

function VehicleEditor({ v, onClose }: { v: Vehicle | null; onClose: () => void }) {
  const data = useData(() => Promise.all([api.listOperators(), api.listRoutes(), api.listStaff()]), []);
  const [f, setF] = useState<Omit<Vehicle, 'id'>>(v ?? { regNo: '', operatorId: '', routeId: '', capacity: 40, active: true, conductorIds: [] });
  const save = useAction(async () => {
    await api.saveVehicle({ ...f, id: v?.id });
    onClose();
  });
  if (!data.data) return <Spinner />;
  const [ops, routes, staff] = data.data;
  const conductors = staff.filter((s) => s.role === 'CONDUCTOR');
  return (
    <div className="space-y-4">
      <Field label="Registration number"><Input value={f.regNo} onChange={(e) => setF({ ...f, regNo: e.target.value })} placeholder="Ba 2 Kha 1234" /></Field>
      <Field label="Bus company">
        <Select value={f.operatorId} onChange={(e) => setF({ ...f, operatorId: e.target.value })}>
          <option value="">Choose</option>
          {ops.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </Select>
      </Field>
      <Field label="Route">
        <Select value={f.routeId} onChange={(e) => setF({ ...f, routeId: e.target.value })}>
          <option value="">Choose</option>
          {routes.map((r) => <option key={r.id} value={r.id}>{r.code} {r.name}</option>)}
        </Select>
      </Field>
      <Field label="Capacity (seated + standing)"><Input inputMode="numeric" value={f.capacity} onChange={(e) => setF({ ...f, capacity: Number(e.target.value.replace(/\D/g, '')) })} /></Field>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold">Conductors</legend>
        {conductors.length === 0 && <p className="text-sm text-muted">No conductors yet. Give someone the conductor role below.</p>}
        <div className="space-y-1">
          {conductors.map((c) => (
            <label key={c.id} className="flex min-h-10 items-center gap-2">
              <input type="checkbox" className="h-5 w-5" checked={f.conductorIds.includes(c.id)} onChange={(e) => setF({ ...f, conductorIds: e.target.checked ? [...f.conductorIds, c.id] : f.conductorIds.filter((x) => x !== c.id) })} />
              {c.fullName} <span className="text-muted">({c.phone})</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> In service</label>
      {save.error && <Alert>{save.error}</Alert>}
      <Button className="w-full" busy={save.busy} onClick={() => void save.run()}>Save bus</Button>
    </div>
  );
}

export default function AdminFleet() {
  const data = useData(() => Promise.all([api.listVehicles(), api.listOperators(), api.listRoutes(), api.listStaff()]), []);
  const [edit, setEdit] = useState<Vehicle | 'new' | null>(null);
  const [opName, setOpName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<Role>('CONDUCTOR');
  const [roleOp, setRoleOp] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const addOp = useAction(async () => {
    await api.saveOperator({ name: opName });
    setOpName('');
    await data.reload();
  });
  const changeRole = useAction(async () => {
    const p = await api.setRole(phone, role, role === 'OPERATOR_MANAGER' ? roleOp || data.data?.[1][0]?.id : undefined);
    setMsg(`${p.fullName} is now ${p.role.toLowerCase().replace('_', ' ')}.`);
    setPhone('');
    await data.reload();
  });
  if (!data.data) return data.error ? <Alert>{data.error}</Alert> : <Spinner />;
  const [vehicles, ops, routes, staff] = data.data;
  const opName_ = (id: string) => ops.find((o) => o.id === id)?.name ?? '?';
  const routeName = (id: string) => routes.find((r) => r.id === id)?.code ?? '?';
  const staffName = (id: string) => staff.find((s) => s.id === id)?.fullName ?? '?';

  return (
    <div className="space-y-8">
      <div>
        <PageHeader icon="🚌" title="Buses" subtitle="Each bus belongs to a company and runs on one route." action={<Button onClick={() => setEdit('new')}>+ Add bus</Button>} />
        <Table head={['Registration', 'Company', 'Route', 'Capacity', 'Conductors', 'Status', '']}>
          {vehicles.map((v) => (
            <tr key={v.id}>
              <td className="px-4 py-3 font-semibold">{v.regNo}</td>
              <td className="px-4 py-3">{opName_(v.operatorId)}</td>
              <td className="px-4 py-3">{routeName(v.routeId)}</td>
              <td className="px-4 py-3">{v.capacity}</td>
              <td className="px-4 py-3">{v.conductorIds.map(staffName).join(', ') || <span className="text-muted">none</span>}</td>
              <td className="px-4 py-3"><Badge value={v.active ? 'ACTIVE' : 'ENDED'} label={v.active ? 'IN SERVICE' : 'OFF'} /></td>
              <td className="px-4 py-3"><Button variant="ghost" onClick={() => setEdit(v)}>Edit</Button></td>
            </tr>
          ))}
        </Table>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-1 text-lg font-bold">👥 Staff roles</h2>
          <p className="mb-4 text-sm text-muted">The person registers first as a passenger, then you give them a staff role here.</p>
          <div className="space-y-3">
            <Field label="Their phone number"><Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98XXXXXXXX" /></Field>
            <Field label="Role">
              <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                <option value="CONDUCTOR">Conductor</option>
                <option value="CASHIER">Cashier</option>
                <option value="ADMIN">Admin</option>
                <option value="OPERATOR_MANAGER">Bus company manager</option>
                <option value="PASSENGER">Passenger (remove staff role)</option>
              </Select>
            </Field>
            {role === 'OPERATOR_MANAGER' && (
              <Field label="Bus company" hint="The manager sees only this company's buses, trips and settlements.">
                <Select value={roleOp || ops[0]?.id} onChange={(e) => setRoleOp(e.target.value)}>
                  {ops.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </Select>
              </Field>
            )}
            {changeRole.error && <Alert>{changeRole.error}</Alert>}
            {msg && <Alert kind="success">{msg}</Alert>}
            <Button busy={changeRole.busy} onClick={() => void changeRole.run()}>Save role</Button>
          </div>
          <ul className="mt-5 divide-y divide-stone-100 text-sm">
            {staff.map((s) => (
              <li key={s.id} className="flex justify-between gap-2 py-2">
                <span>{s.fullName} <span className="text-muted">{s.phone}</span>{s.operatorId && <span className="text-muted"> · {opName_(s.operatorId)}</span>}</span>
                <Badge value={s.role} />
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <h2 className="mb-4 text-lg font-bold">🏢 Bus companies</h2>
          <ul className="mb-4 space-y-1">{ops.map((o) => <li key={o.id} className="rounded-lg bg-stone-50 px-3 py-2">{o.name}</li>)}</ul>
          <div className="flex gap-2">
            <Input aria-label="New company" value={opName} onChange={(e) => setOpName(e.target.value)} placeholder="Company name" />
            <Button busy={addOp.busy} onClick={() => void addOp.run()}>Add</Button>
          </div>
          {addOp.error && <div className="mt-2"><Alert>{addOp.error}</Alert></div>}
        </Card>
      </div>
      <Modal open={!!edit} title={edit === 'new' ? 'Add bus' : 'Edit bus'} onClose={() => setEdit(null)}>
        {edit && <VehicleEditor v={edit === 'new' ? null : edit} onClose={() => { setEdit(null); void data.reload(); }} />}
      </Modal>
    </div>
  );
}
