import { ForbiddenException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { AuthenticatedUser } from '../access-control/authenticated-user.js';
import { PERMISSIONS, ROLE_DEFINITIONS } from '../access-control/permission-catalog.js';
import { buildHandoverView, daysSince, type HandoverBaseRow } from './handover-view.js';
import { HandoversService } from './handovers.service.js';
import { DEFAULT_EXPORT_COLUMNS, pickColumns, toCsv, toXlsx } from './lead-export-columns.js';
import { LeadExportService } from './lead-export.service.js';
import { formatRemark, remarksOf } from './lead-remarks.js';

const SURESH = { id: 's1', fullName: 'Suresh' };
const MEENA = { id: 's2', fullName: 'Meena' };
const at = (d: string) => new Date(`${d}T10:00:00Z`);

const row = (over: Partial<HandoverBaseRow>): HandoverBaseRow => ({
  id: Math.random().toString(36).slice(2),
  qualifiedAt: at('2026-11-20'),
  status: 'QUALIFIED',
  stageId: 'follow-up',
  constructionStageId: null,
  salesperson: SURESH,
  touched: true,
  ...over,
});

describe('Handed over view: filters, counts and summary', () => {
  const base = [
    row({ id: 'a', salesperson: SURESH, stageId: 'follow-up', constructionStageId: 'roof', touched: false }),
    row({ id: 'b', salesperson: SURESH, stageId: 'won', status: 'WON', qualifiedAt: at('2026-11-25') }),
    row({ id: 'c', salesperson: MEENA, stageId: 'follow-up', constructionStageId: 'roof' }),
    row({ id: 'd', salesperson: MEENA, stageId: 'lost', status: 'LOST', touched: false }),
    row({ id: 'e', salesperson: MEENA, stageId: 'quote' }),
    row({ id: 'f', salesperson: null, stageId: 'follow-up' }),
  ];

  it('gives each salesperson total, open, won, lost, untouched and per status, busiest first', () => {
    const { salespeople } = buildHandoverView(base, {});
    expect(salespeople.map((s) => [s.fullName, s.total])).toEqual([
      ['Meena', 3],
      ['Suresh', 2],
      ['Not assigned', 1],
    ]);
    const meena = salespeople.find((s) => s.id === 's2')!;
    expect(meena).toMatchObject({ open: 2, won: 0, lost: 1, untouched: 1 });
    expect(meena.byStage).toEqual(
      expect.arrayContaining([
        { stageId: 'follow-up', count: 1 },
        { stageId: 'lost', count: 1 },
        { stageId: 'quote', count: 1 },
      ]),
    );
    expect(salespeople.find((s) => s.id === 's1')).toMatchObject({ won: 1, untouched: 1 });
  });

  it('picking a salesperson narrows the rows but keeps every salesperson count', () => {
    const view = buildHandoverView(base, { salespersonId: 's1' });
    expect(view.rows.map((r) => r.id)).toEqual(['b', 'a']); // newest handover first
    expect(view.salespeople.map((s) => s.total)).toEqual([3, 2, 1]);
    expect(buildHandoverView(base, { salespersonId: 'none' }).rows.map((r) => r.id)).toEqual(['f']);
  });

  it('combines salesperson, lead status and construction stage; each picker counts under the others', () => {
    const view = buildHandoverView(base, { stageId: 'follow-up', constructionStageId: 'roof' });
    expect(view.rows.map((r) => r.id).sort()).toEqual(['a', 'c']);
    // Salesperson counts follow the status + construction filters.
    expect(view.salespeople.map((s) => [s.fullName, s.total])).toEqual([
      ['Meena', 1],
      ['Suresh', 1],
    ]);
    // Status counts ignore the status filter (but keep construction = roof).
    expect(view.stages).toEqual([{ stageId: 'follow-up', count: 2 }]);
    // Construction counts ignore the construction filter (but keep status = follow-up).
    expect(view.construction).toEqual(
      expect.arrayContaining([
        { constructionStageId: 'roof', count: 2 },
        { constructionStageId: null, count: 1 },
      ]),
    );
    expect(buildHandoverView(base, { constructionStageId: 'none' }).rows.map((r) => r.id).sort()).toEqual(['b', 'd', 'e', 'f']);
  });

  it('counts whole days since the handover', () => {
    expect(daysSince(at('2026-11-20'), at('2026-11-20'))).toBe(0);
    expect(daysSince(at('2026-11-20'), at('2026-11-27'))).toBe(7);
  });
});

const person = (id: string, permissions: string[]): AuthenticatedUser => ({
  id,
  email: `${id}@x.in`,
  fullName: id,
  role: { key: id, name: id },
  permissions,
  modules: [],
  token: { jti: 'j', expiresAt: new Date() },
});

describe('Handed over view: who sees whose', () => {
  function setup() {
    const where: unknown[] = [];
    const db = {
      lead: {
        findMany: vi.fn(async (args: { where: unknown }) => (where.push(args.where), [])),
      },
      user: { findUnique: vi.fn(async ({ where: w }: { where: { id: string } }) => ({ id: w.id, fullName: w.id })) },
      $queryRaw: vi.fn(async () => []),
    };
    return { service: new HandoversService(db as never), where };
  }
  const query = { page: 1, pageSize: 30 };

  it("a telecaller sees only their own handovers, and can't ask for someone else's", async () => {
    const { service, where } = setup();
    const tele = person('tele', ['leads.read', 'leads.qualify', 'leads.auto_assign']);
    const out = await service.view(tele, query);
    expect(out.telecaller).toEqual({ id: 'tele', fullName: 'tele' });
    expect(JSON.stringify(where[0])).toContain('"qualifiedById":"tele"');
    // Never wider than the lead scope (assigned to me or worked by me).
    expect(JSON.stringify(where[0])).toContain('"telecallerId":"tele"');
    await expect(service.view(tele, { ...query, telecallerId: '00000000-0000-0000-0000-000000000009' })).rejects.toThrow(ForbiddenException);
    expect(await service.view(tele, { ...query, telecallerId: 'tele' })).toMatchObject({ total: 0 });
  });

  it("an admin sees any telecaller's handovers, or everyone's", async () => {
    const { service, where } = setup();
    const admin = person('admin', ['leads.read', 'leads.read_all']);
    await service.view(admin, { ...query, telecallerId: 'meena-tele' });
    expect(JSON.stringify(where[0])).toContain('"qualifiedById":"meena-tele"');
    const all = await service.view(admin, query);
    expect(all.telecaller).toBeNull();
    // Each view runs two lead queries (the set, then the page's details): this view's set is the 3rd.
    expect(JSON.stringify(where[2])).toContain('"qualifiedById":{"not":null}');
  });
});

describe('Remarks: shared notes and call notes', () => {
  const remarks = remarksOf({
    notes: [{ body: 'Wants 5000 L\nby Friday', createdAt: at('2026-11-21'), author: { fullName: 'Meena' } }, { body: '  ', createdAt: at('2026-11-26'), author: null }],
    calls: [
      { note: 'Asked for quote', outcome: 'INTERESTED', calledAt: at('2026-11-24'), caller: { fullName: 'Tara' } },
      { note: null, outcome: 'NO_ANSWER', calledAt: at('2026-11-27'), caller: { fullName: 'Tara' } },
    ],
  });

  it('newest first; blank notes and calls without a note are left out', () => {
    expect(remarks.map((r) => r.text)).toEqual(['Call (Interested): Asked for quote', 'Wants 5000 L\nby Friday']);
  });

  it('reads as one line with date and author', () => {
    expect(formatRemark(remarks[1]!)).toMatch(/^21 Nov 2026, .+ · Meena: Wants 5000 L by Friday$/);
  });
});

describe('Lead export: columns and files', () => {
  const rows = [
    { name: 'Ravi', phone: '+919791006137', city: 'Chennai', callCount: 3, latestRemark: 'Wants, "5000 L"' },
    { name: '=HYPERLINK("http://x")', phone: '9791006138', city: null, callCount: 0, latestRemark: null },
  ];

  it('defaults to the agreed set, in a fixed order whatever order they were asked in', () => {
    expect(DEFAULT_EXPORT_COLUMNS).toEqual([
      'name', 'phone', 'city', 'product', 'sumpSize', 'source', 'leadStatus', 'constructionStage', 'telecaller', 'salesperson',
      'handedOverAt', 'createdAt', 'lastCallAt', 'lastCallOutcome', 'nextFollowUpAt', 'latestRemark', 'allRemarks', 'callCount', 'voiceNoteCount', 'closedAt',
    ]);
    expect(pickColumns(['city', 'name']).map((c) => c.key)).toEqual(['name', 'city']);
    expect(pickColumns(undefined).map((c) => c.key)).toEqual(DEFAULT_EXPORT_COLUMNS);
  });

  it('CSV keeps phones as text (+91 kept, no scientific notation) and defuses formulas', () => {
    const csv = toCsv(pickColumns(['name', 'phone', 'city', 'callCount', 'latestRemark']), rows).toString('utf8');
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Name,Phone,City,Latest remark,Calls');
    expect(lines[1]).toBe('Ravi,"=""+919791006137""",Chennai,"Wants, ""5000 L""",3');
    // A name that looks like a formula is written as text, not run.
    expect(lines[2]).toBe(`"'=HYPERLINK(""http://x"")","=""9791006138""",,,0`);
  });

  it('Excel writes phones as text cells', async () => {
    const buf = await toXlsx(pickColumns(['name', 'phone', 'callCount']), rows, 'test');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as never);
    const ws = wb.getWorksheet('Leads')!;
    expect(ws.getRow(1).values).toEqual([undefined, 'Name', 'Phone', 'Calls']);
    expect(ws.getCell('B2').value).toBe('+919791006137');
    expect(ws.getCell('B2').type).toBe(ExcelJS.ValueType.String);
    expect(ws.getCell('B3').value).toBe('9791006138');
    expect(ws.getCell('C2').value).toBe(3);
  });

  it('records only the filters actually used', () => {
    expect(LeadExportService.usedFilters({ format: 'csv', stageId: 'x', search: '', createdFrom: '2026-11-01' } as never)).toEqual({ stageId: 'x', createdFrom: '2026-11-01' });
  });

  it('leads.export is an admin-only tag', () => {
    const preset = (key: string) => ROLE_DEFINITIONS.find((r) => r.key === key)!.defaultPermissions;
    expect(preset('admin')).toContain(PERMISSIONS.LEADS_EXPORT);
    for (const role of ['sales', 'telecaller', 'factory_supervisor']) expect(preset(role)).not.toContain(PERMISSIONS.LEADS_EXPORT);
  });
});
