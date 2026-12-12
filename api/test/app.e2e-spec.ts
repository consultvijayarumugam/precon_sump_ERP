import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';

// Needs the local database from .env (run migrations + seed first).
describe('Auth and RBAC (e2e)', () => {
  let app: INestApplication<App>;
  const operationsBefore = process.env.OPERATIONS_ENABLED;

  beforeAll(async () => {
    // The finance, service and HR tests below exercise the operations modules, so they run with the switch on.
    // The product-switch tests at the end flip it off and back.
    process.env.OPERATIONS_ENABLED = 'true';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    process.env.OPERATIONS_ENABLED = operationsBefore;
    await app.close();
  });

  const login = (email: string) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: process.env.SEED_USER_PASSWORD });

  it('health is public', () =>
    request(app.getHttpServer()).get('/api/v1/health').expect(200));

  it('protected routes need a token', () =>
    request(app.getHttpServer()).get('/api/v1/users').expect(401));

  it('rejects a wrong password', () =>
    request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@precon.local', password: 'wrong' })
      .expect(401));

  it('admin can list users; sales cannot', async () => {
    const admin = (await login('admin@precon.local').expect(200)).body;
    const sales = (await login('sales@precon.local').expect(200)).body;

    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .expect(403);
  });

  it('a logged-out token stops working', async () => {
    const { accessToken } = (await login('telecaller@precon.local')).body;
    const auth = { Authorization: `Bearer ${accessToken}` };

    await request(app.getHttpServer()).get('/api/v1/auth/me').set(auth).expect(200);
    await request(app.getHttpServer()).post('/api/v1/auth/logout').set(auth).expect(204);
    await request(app.getHttpServer()).get('/api/v1/auth/me').set(auth).expect(401);
  });

  describe('CRM leads and follow-ups', () => {
    const createdLeadIds: string[] = [];
    let admin: string;
    let sales: string;
    let sales2: string;

    const as = (token: string) => ({ Authorization: `Bearer ${token}` });

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      sales = (await login('sales@precon.local')).body.accessToken;
      sales2 = (await login('sales2@precon.local')).body.accessToken;
    });

    afterAll(async () => {
      // Remove test leads so the demo data stays clean.
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      await app.get(PrismaService).lead.deleteMany({ where: { id: { in: createdLeadIds } } });
    });

    it('admin sees all leads; sales sees only their own', async () => {
      const all = await request(app.getHttpServer()).get('/api/v1/leads').set(as(admin)).expect(200);
      const mine = await request(app.getHttpServer()).get('/api/v1/leads').set(as(sales)).expect(200);
      expect(mine.body.total).toBeLessThan(all.body.total);
      expect(
        mine.body.items.every((l: { assignedTo: { fullName: string } | null }) =>
          l.assignedTo?.fullName === 'Suresh Sales'),
      ).toBe(true);
    });

    it('telecaller preset: can read leads and log follow-ups, but not edit leads or see finance', async () => {
      const telecaller = (await login('telecaller@precon.local')).body.accessToken;
      await request(app.getHttpServer()).get('/api/v1/leads').set(as(telecaller)).expect(200);
      await request(app.getHttpServer())
        .post('/api/v1/leads')
        .set(as(telecaller))
        .send({ name: 'E2E nope', phone: '9000099999', source: 'MANUAL', productInterest: 'SUMP' })
        .expect(403);
      await request(app.getHttpServer()).get('/api/v1/sales-orders').set(as(telecaller)).expect(403);
      await request(app.getHttpServer()).get('/api/v1/stock').set(as(telecaller)).expect(403);
    });

    it('sales creates a lead (auto-assigned), cannot reassign it, and another salesperson cannot see it', async () => {
      const created = await request(app.getHttpServer())
        .post('/api/v1/leads')
        .set(as(sales))
        .send({ name: 'E2E Lead', phone: '98765 11111', source: 'MANUAL', productInterest: 'SUMP', sumpSizeLitres: 10000 })
        .expect(201);
      createdLeadIds.push(created.body.id);
      expect(created.body.phone).toBe('+919876511111'); // stored in +91 form
      expect(created.body.assignedTo.fullName).toBe('Suresh Sales');

      const assignees = await request(app.getHttpServer())
        .get('/api/v1/leads/assignees').set(as(admin)).expect(200);
      const priya = assignees.body.find((u: { fullName: string }) => u.fullName === 'Priya Sales');

      await request(app.getHttpServer())
        .patch(`/api/v1/leads/${created.body.id}`)
        .set(as(sales))
        .send({ assignedToId: priya.id })
        .expect(403);
      await request(app.getHttpServer())
        .get(`/api/v1/leads/${created.body.id}`).set(as(sales2)).expect(404);
    });

    it('won leads get closedAt; reopening clears it', async () => {
      const id = createdLeadIds[0];
      const won = await request(app.getHttpServer())
        .patch(`/api/v1/leads/${id}`).set(as(sales)).send({ status: 'WON' }).expect(200);
      expect(won.body.closedAt).not.toBeNull();

      const wonList = await request(app.getHttpServer())
        .get('/api/v1/leads?status=WON').set(as(sales)).expect(200);
      expect(wonList.body.items.some((l: { id: string }) => l.id === id)).toBe(true);

      const reopened = await request(app.getHttpServer())
        .patch(`/api/v1/leads/${id}`).set(as(sales)).send({ status: 'QUOTED' }).expect(200);
      expect(reopened.body.closedAt).toBeNull();
    });

    it('follow-ups: schedule, show as overdue, complete', async () => {
      const id = createdLeadIds[0];
      const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const fu = await request(app.getHttpServer())
        .post(`/api/v1/leads/${id}/follow-ups`)
        .set(as(sales))
        .send({ scheduledAt: past, note: 'E2E call' })
        .expect(201);

      const overdue = await request(app.getHttpServer())
        .get('/api/v1/follow-ups?state=overdue').set(as(sales)).expect(200);
      expect(overdue.body.some((f: { id: string }) => f.id === fu.body.id)).toBe(true);

      await request(app.getHttpServer())
        .post(`/api/v1/follow-ups/${fu.body.id}/complete`)
        .set(as(sales2))
        .send({ outcome: 'CONNECTED' })
        .expect(404);
      const done = await request(app.getHttpServer())
        .post(`/api/v1/follow-ups/${fu.body.id}/complete`)
        .set(as(sales))
        .send({ outcome: 'CONNECTED' })
        .expect(200);
      expect(done.body.completedAt).not.toBeNull();
    });

    it('rejects invalid lead input', () =>
      request(app.getHttpServer())
        .post('/api/v1/leads')
        .set(as(sales))
        .send({ name: 'X', phone: '12', source: 'TV', productInterest: 'SUMP' })
        .expect(400));
  });

  describe('Finance and stock', () => {
    let admin: string;
    let sales: string;
    let sales2: string;
    let supervisor: string;
    const created = { leadIds: [] as string[], orderIds: [] as string[], vendorIds: [] as string[] };
    const stockBefore = new Map<string, number>();

    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const today = new Date().toISOString().slice(0, 10);

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }

    /** A fresh WON lead owned by Suresh (sales). */
    async function wonLead(name: string, productInterest = 'MICROBES', sumpSizeLitres?: number) {
      const res = await http()
        .post('/api/v1/leads')
        .set(as(sales))
        .send({ name, phone: '9000011111', source: 'MANUAL', productInterest, sumpSizeLitres })
        .expect(201);
      created.leadIds.push(res.body.id);
      // Every lead starts in New; Suresh then marks it Won.
      await http().patch(`/api/v1/leads/${res.body.id}`).set(as(sales)).send({ status: 'WON' }).expect(200);
      return res.body.id as string;
    }

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      sales = (await login('sales@precon.local')).body.accessToken;
      sales2 = (await login('sales2@precon.local')).body.accessToken;
      supervisor = (await login('supervisor@precon.local')).body.accessToken;
      for (const p of await (await prisma()).product.findMany()) stockBefore.set(p.id, p.quantityOnHand);
    });

    afterAll(async () => {
      // Undo everything these tests created, and put stock back as it was.
      const db = await prisma();
      await db.stockMovement.deleteMany({ where: { OR: [{ salesOrderId: { in: created.orderIds } }, { note: 'e2e' }] } });
      await db.salesOrder.deleteMany({ where: { id: { in: created.orderIds } } });
      await db.lead.deleteMany({ where: { id: { in: created.leadIds } } });
      await db.vendor.deleteMany({ where: { id: { in: created.vendorIds } } });
      for (const [id, qty] of stockBefore) {
        await db.product.update({ where: { id }, data: { quantityOnHand: qty } });
      }
    });

    it('sales converts their won lead; duplicates and non-won leads are refused', async () => {
      const leadId = await wonLead('E2E Won Lead');
      const order = await http()
        .post('/api/v1/sales-orders')
        .set(as(sales))
        .send({ leadId, quantity: 2, totalAmount: 5000, dueDate: today })
        .expect(201);
      created.orderIds.push(order.body.id);
      expect(order.body.salesperson.fullName).toBe('Suresh Sales');
      expect(order.body.totalAmount).toBe('5000.00');
      expect(order.body).not.toHaveProperty('balanceDue'); // sales lacks payments.read

      await http().post('/api/v1/sales-orders').set(as(sales))
        .send({ leadId, quantity: 1, totalAmount: 1 }).expect(409);

      const openLead = await http().post('/api/v1/leads').set(as(sales))
        .send({ name: 'E2E Open Lead', phone: '9000022222', source: 'MANUAL', productInterest: 'SUMP' })
        .expect(201);
      created.leadIds.push(openLead.body.id);
      await http().post('/api/v1/sales-orders').set(as(sales))
        .send({ leadId: openLead.body.id, quantity: 1, totalAmount: 1 }).expect(400);

      // Another salesperson can't see it; the lead can't leave WON while it has an order.
      await http().get(`/api/v1/sales-orders/${order.body.id}`).set(as(sales2)).expect(404);
      await http().patch(`/api/v1/leads/${leadId}`).set(as(sales)).send({ status: 'QUOTED' }).expect(400);
    });

    it('sump orders: size comes from the lead or the order, must be valid, and picks that size\'s stock item', async () => {
      // Lead knows the size: the order inherits it.
      const sized = await wonLead('E2E Sump 6000', 'SUMP', 6000);
      const fromLead = await http().post('/api/v1/sales-orders').set(as(sales))
        .send({ leadId: sized, quantity: 1, totalAmount: 50000 }).expect(201);
      created.orderIds.push(fromLead.body.id);
      expect(fromLead.body.product.sku).toBe('SUMP-6000');
      expect(fromLead.body.product.name).toBe('Sump 6,000 L');

      // Lead without a size: the order must name one, and only a listed size.
      const unsized = await wonLead('E2E Sump no size', 'SUMP');
      const noSize = await http().post('/api/v1/sales-orders').set(as(sales))
        .send({ leadId: unsized, quantity: 1, totalAmount: 1 }).expect(400);
      expect(noSize.body.message).toMatch(/sump size/i);
      await http().post('/api/v1/sales-orders').set(as(sales))
        .send({ leadId: unsized, quantity: 1, totalAmount: 1, sizeLitres: 7000 }).expect(400);
      const picked = await http().post('/api/v1/sales-orders').set(as(sales))
        .send({ leadId: unsized, quantity: 1, totalAmount: 1, sizeLitres: 12000 }).expect(201);
      created.orderIds.push(picked.body.id);
      expect(picked.body.product.sku).toBe('SUMP-12000');

      // Microbes take no size.
      const microbes = await wonLead('E2E Microbes sized');
      await http().post('/api/v1/sales-orders').set(as(sales))
        .send({ leadId: microbes, quantity: 1, totalAmount: 1, sizeLitres: 3000 }).expect(400);

      // Leads: invalid sizes refused; switching to microbes clears the size.
      await http().post('/api/v1/leads').set(as(sales))
        .send({ name: 'E2E bad size', phone: '9000044444', source: 'MANUAL', productInterest: 'SUMP', sumpSizeLitres: 7000 })
        .expect(400);
      const switched = await http().patch(`/api/v1/leads/${sized}`).set(as(sales))
        .send({ productInterest: 'MICROBES' }).expect(200);
      expect(switched.body.sumpSizeLitres).toBeNull();
    });

    it('payments: sales cannot record; admin can; over-payment refused; balance tracked', async () => {
      const id = created.orderIds[0];
      const pay = { amount: 2000, paidOn: today, mode: 'UPI' };
      await http().post(`/api/v1/sales-orders/${id}/payments`).set(as(sales)).send(pay).expect(403);

      const after = await http().post(`/api/v1/sales-orders/${id}/payments`).set(as(admin)).send(pay).expect(201);
      expect(after.body.amountPaid).toBe('2000.00');
      expect(after.body.balanceDue).toBe('3000.00');

      await http().post(`/api/v1/sales-orders/${id}/payments`).set(as(admin))
        .send({ ...pay, amount: 3000.01 }).expect(400);
    });

    it('overdue view lists orders with a balance past due', async () => {
      const db = await prisma();
      const id = created.orderIds[0];
      await db.salesOrder.update({ where: { id }, data: { dueDate: new Date('2020-01-01T00:00:00Z') } });
      const res = await http().get('/api/v1/finance/overdue-balances').set(as(admin)).expect(200);
      const row = res.body.items.find((o: { id: string }) => o.id === id);
      expect(row.isOverdue).toBe(true);
      expect(row.balanceDue).toBe('3000.00');
      await http().get('/api/v1/finance/overdue-balances').set(as(sales)).expect(403);
    });

    it('revenue by employee: admin sees everyone, a salesperson only their own', async () => {
      const all = await http().get('/api/v1/finance/revenue-by-employee').set(as(admin)).expect(200);
      expect(all.body.scope).toBe('all');
      expect(all.body.rows.some((r: { salesperson: { fullName: string } }) => r.salesperson.fullName === 'Suresh Sales')).toBe(true);
      const own = await http().get('/api/v1/finance/revenue-by-employee').set(as(sales)).expect(200);
      expect(own.body.scope).toBe('own');
      expect(own.body.rows.every((r: { salesperson: { fullName: string } }) => r.salesperson.fullName === 'Suresh Sales')).toBe(true);
      await http().get('/api/v1/finance/summary').set(as(sales)).expect(403);
    });

    it('delivering reduces stock once; needs stock.write; refuses when stock is short', async () => {
      const id = created.orderIds[0];
      const db = await prisma();
      const product = await db.product.findUniqueOrThrow({ where: { sku: 'MICROBES' } });

      await http().post(`/api/v1/sales-orders/${id}/deliver`).set(as(sales)).expect(403);
      const res = await http().post(`/api/v1/sales-orders/${id}/deliver`).set(as(admin)).expect(200);
      expect(res.body.status).toBe('DELIVERED');
      const after = await db.product.findUniqueOrThrow({ where: { id: product.id } });
      expect(after.quantityOnHand).toBe(product.quantityOnHand - 2);
      await http().post(`/api/v1/sales-orders/${id}/deliver`).set(as(admin)).expect(400);

      // An order bigger than stock can't be delivered.
      const bigLead = await wonLead('E2E Big Order');
      const big = await http().post('/api/v1/sales-orders').set(as(sales))
        .send({ leadId: bigLead, quantity: 99999, totalAmount: 100 }).expect(201);
      created.orderIds.push(big.body.id);
      const short = await http().post(`/api/v1/sales-orders/${big.body.id}/deliver`).set(as(admin)).expect(400);
      expect(short.body.message).toMatch(/Not enough stock/);
    });

    it('stock: supervisor adds production; sales cannot; stock never goes negative', async () => {
      const list = await http().get('/api/v1/stock').set(as(supervisor)).expect(200);
      const bio = list.body.items.find((p: { sku: string }) => p.sku === 'SUMP-5000');
      await http().get('/api/v1/stock').set(as(sales)).expect(403);

      const added = await http().post(`/api/v1/stock/${bio.id}/movements`).set(as(supervisor))
        .send({ change: 5, reason: 'PRODUCTION', note: 'e2e' }).expect(201);
      expect(added.body.quantityOnHand).toBe(bio.quantityOnHand + 5);
      await http().post(`/api/v1/stock/${bio.id}/movements`).set(as(supervisor))
        .send({ change: -100000, reason: 'ADJUSTMENT', note: 'e2e' }).expect(400);
    });

    it('vendors: outstanding = purchases - payments, oldest bill first; sales has no access', async () => {
      await http().get('/api/v1/vendors').set(as(sales)).expect(403);
      const vendor = await http().post('/api/v1/vendors').set(as(admin))
        .send({ name: 'E2E Vendor', category: 'OTHER' }).expect(201);
      created.vendorIds.push(vendor.body.id);

      await http().post(`/api/v1/vendors/${vendor.body.id}/purchases`).set(as(admin))
        .send({ item: 'Old bill', amount: 1000, purchaseDate: '2020-01-01', dueDate: '2020-01-31' }).expect(201);
      await http().post(`/api/v1/vendors/${vendor.body.id}/purchases`).set(as(admin))
        .send({ item: 'New bill', amount: 500, purchaseDate: today, dueDate: '2099-01-01' }).expect(201);
      const paid = await http().post(`/api/v1/vendors/${vendor.body.id}/payments`).set(as(admin))
        .send({ amount: 600, paidOn: today, mode: 'CASH' }).expect(201);

      expect(paid.body.outstanding).toBe('900.00');
      expect(paid.body.overdue).toBe('400.00'); // 600 paid went to the older bill first
      await http().post(`/api/v1/vendors/${vendor.body.id}/payments`).set(as(admin))
        .send({ amount: 900.01, paidOn: today, mode: 'CASH' }).expect(400);
    });
  });

  describe('Installations, service and site visits', () => {
    const tokens: Record<string, string> = {};
    const created = {
      leadIds: [] as string[], orderIds: [] as string[], installationIds: [] as string[],
      jobIds: [] as string[], visitIds: [] as string[], tagIds: [] as string[],
    };
    const stockBefore = new Map<string, number>();
    const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
    const http = () => request(app.getHttpServer());
    const today = new Date().toISOString().slice(0, 10);

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }

    beforeAll(async () => {
      for (const [who, email] of Object.entries({
        admin: 'admin@precon.local', sales: 'sales@precon.local', sales2: 'sales2@precon.local',
        supervisor: 'supervisor@precon.local', tech: 'tech@precon.local', telecaller: 'telecaller@precon.local',
      })) {
        tokens[who] = (await login(email)).body.accessToken;
      }
      for (const p of await (await prisma()).product.findMany()) stockBefore.set(p.id, p.quantityOnHand);

      // A fresh won lead + order owned by Suresh (sales).
      const lead = await http().post('/api/v1/leads').set(as('sales'))
        .send({ name: 'E2E Install Customer', phone: '9000033333', source: 'MANUAL', productInterest: 'MICROBES' })
        .expect(201);
      created.leadIds.push(lead.body.id);
      // Every lead starts in New; Suresh then marks it Won.
      await http().patch(`/api/v1/leads/${lead.body.id}`).set(as('sales')).send({ status: 'WON' }).expect(200);
      const order = await http().post('/api/v1/sales-orders').set(as('sales'))
        .send({ leadId: lead.body.id, quantity: 1, totalAmount: 1000 }).expect(201);
      created.orderIds.push(order.body.id);
    });

    afterAll(async () => {
      const db = await prisma();
      await db.siteVisit.deleteMany({ where: { id: { in: created.visitIds } } });
      await db.siteVisitTag.deleteMany({ where: { id: { in: created.tagIds } } });
      await db.serviceJob.deleteMany({ where: { id: { in: created.jobIds } } });
      await db.installation.deleteMany({ where: { id: { in: created.installationIds } } });
      await db.stockMovement.deleteMany({ where: { salesOrderId: { in: created.orderIds } } });
      await db.salesOrder.deleteMany({ where: { id: { in: created.orderIds } } });
      await db.lead.deleteMany({ where: { id: { in: created.leadIds } } });
      for (const [id, qty] of stockBefore) await db.product.update({ where: { id }, data: { quantityOnHand: qty } });
    });

    it('supervisor schedules, starts and completes; completing delivers the order and reduces stock', async () => {
      const orderId = created.orderIds[0];
      const body = { salesOrderId: orderId, scheduledDate: today, siteAddress: 'E2E site, Coimbatore' };
      await http().post('/api/v1/installations').set(as('sales')).send(body).expect(403);

      const inst = await http().post('/api/v1/installations').set(as('supervisor')).send(body).expect(201);
      created.installationIds.push(inst.body.id);
      expect(inst.body.status).toBe('SCHEDULED');
      await http().post('/api/v1/installations').set(as('supervisor')).send(body).expect(409);

      // No service jobs before completion.
      await http().post('/api/v1/service-jobs').set(as('admin'))
        .send({ installationId: inst.body.id, type: 'COMPLAINT', description: 'Too early' }).expect(400);

      await http().post(`/api/v1/installations/${inst.body.id}/start`).set(as('supervisor')).expect(200);
      const db = await prisma();
      const microbes = await db.product.findUniqueOrThrow({ where: { sku: 'MICROBES' } });
      const done = await http().post(`/api/v1/installations/${inst.body.id}/complete`).set(as('supervisor'))
        .send({ completionNotes: 'e2e' }).expect(200);
      expect(done.body.status).toBe('COMPLETED');
      expect(done.body.salesOrder.status).toBe('DELIVERED');
      const after = await db.product.findUniqueOrThrow({ where: { id: microbes.id } });
      expect(after.quantityOnHand).toBe(microbes.quantityOnHand - 1);
      await http().patch(`/api/v1/installations/${inst.body.id}`).set(as('supervisor'))
        .send({ teamName: 'x' }).expect(400);
    });

    it('service jobs: eligible after completion; scoped to the seller and the assignee', async () => {
      const installationId = created.installationIds[0];
      const assignees = await http().get('/api/v1/service-jobs/assignees').set(as('admin')).expect(200);
      const ravi = assignees.body.find((u: { fullName: string }) => u.fullName === 'Ravi Technician');

      const job = await http().post('/api/v1/service-jobs').set(as('admin'))
        .send({ installationId, type: 'COMPLAINT', priority: 'HIGH', description: 'E2E leak report', assignedToId: ravi.id })
        .expect(201);
      created.jobIds.push(job.body.id);
      expect(job.body.jobNumberLabel).toMatch(/^SJ-/);

      await http().get(`/api/v1/service-jobs/${job.body.id}`).set(as('sales')).expect(403); // sales preset has no service tags
      await http().get(`/api/v1/service-jobs/${job.body.id}`).set(as('tech')).expect(200); // supervisor preset
      await http().get('/api/v1/service-jobs').set(as('supervisor')).expect(200); // sees every job (read_all)
      await http().patch(`/api/v1/service-jobs/${job.body.id}`).set(as('sales')).send({ status: 'RESOLVED' }).expect(403);

      const resolved = await http().patch(`/api/v1/service-jobs/${job.body.id}`).set(as('tech'))
        .send({ status: 'RESOLVED', resolutionNotes: 'Fixed' }).expect(200);
      expect(resolved.body.resolvedAt).not.toBeNull();
      const reopened = await http().patch(`/api/v1/service-jobs/${job.body.id}`).set(as('tech'))
        .send({ status: 'IN_PROGRESS' }).expect(200);
      expect(reopened.body.resolvedAt).toBeNull();
    });

    it('service follow-ups: overdue shows up, then completes', async () => {
      const jobId = created.jobIds[0];
      const past = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      const fu = await http().post(`/api/v1/service-jobs/${jobId}/follow-ups`).set(as('tech'))
        .send({ scheduledAt: past, note: 'E2E call' }).expect(201);
      const overdue = await http().get('/api/v1/service-follow-ups?state=overdue').set(as('supervisor')).expect(200);
      expect(overdue.body.some((f: { id: string }) => f.id === fu.body.id)).toBe(true);
      await http().post(`/api/v1/service-follow-ups/${fu.body.id}/complete`).set(as('sales2'))
        .send({ outcome: 'FIXED' }).expect(403); // no service.write
      const done = await http().post(`/api/v1/service-follow-ups/${fu.body.id}/complete`).set(as('tech'))
        .send({ outcome: 'FIXED' }).expect(200);
      expect(done.body.completedAt).not.toBeNull();
    });

    it('site visits: admin manages tags; supervisor records visits; retired tags rules', async () => {
      await http().post('/api/v1/site-visit-tags').set(as('supervisor')).send({ name: 'e2e-tag' }).expect(403);
      const tag = await http().post('/api/v1/site-visit-tags').set(as('admin'))
        .send({ name: 'E2E Tag', color: 'teal' }).expect(201);
      created.tagIds.push(tag.body.id);
      expect(tag.body.name).toBe('e2e-tag');
      await http().post('/api/v1/site-visit-tags').set(as('admin')).send({ name: 'e2e-tag' }).expect(409);

      const visit = await http().post('/api/v1/site-visits').set(as('supervisor')).send({
        visitDate: today, customerName: 'E2E Customer', siteAddress: 'E2E site, Coimbatore',
        purpose: 'e2e visit', tagIds: [tag.body.id], installationId: created.installationIds[0],
      }).expect(201);
      created.visitIds.push(visit.body.id);
      expect(visit.body.tags.map((t: { name: string }) => t.name)).toEqual(['e2e-tag']);
      expect(visit.body.person.fullName).toBe('Farid Supervisor');
      await http().get('/api/v1/site-visits').set(as('sales')).expect(200); // sales preset includes site visits
      await http().get('/api/v1/site-visits').set(as('telecaller')).expect(403);

      const filtered = await http().get(`/api/v1/site-visits?tagId=${tag.body.id}`).set(as('supervisor')).expect(200);
      expect(filtered.body).toHaveLength(1);

      await http().delete(`/api/v1/site-visit-tags/${tag.body.id}`).set(as('admin')).expect(409); // in use
      await http().patch(`/api/v1/site-visit-tags/${tag.body.id}`).set(as('admin')).send({ isActive: false }).expect(200);
      await http().post('/api/v1/site-visits').set(as('supervisor')).send({
        visitDate: today, customerName: 'E2E', siteAddress: 'E2E site 2', purpose: 'retired tag', tagIds: [tag.body.id],
      }).expect(400);
      // Keeping a retired tag on the visit that already has it is fine.
      await http().patch(`/api/v1/site-visits/${visit.body.id}`).set(as('supervisor'))
        .send({ purpose: 'edited', tagIds: [tag.body.id] }).expect(200);

      const unused = await http().post('/api/v1/site-visit-tags').set(as('admin')).send({ name: 'e2e-unused' }).expect(201);
      await http().delete(`/api/v1/site-visit-tags/${unused.body.id}`).set(as('admin')).expect(204);
    });
  });

  describe('HR: leave, holidays, LOP, allowances', () => {
    const tokens: Record<string, string> = {};
    const ids: Record<string, string> = {};
    const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
    const http = () => request(app.getHttpServer());
    const today = new Date().toISOString().slice(0, 10);
    // Far-future dates so nothing collides with seed data. 2027-03-01 is a Monday.
    const MON = '2027-03-01';
    const WED = '2027-03-03';

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }

    beforeAll(async () => {
      for (const [who, email] of Object.entries({
        admin: 'admin@precon.local', sales: 'sales@precon.local', telecaller: 'telecaller@precon.local', tech: 'tech@precon.local',
      })) {
        const res = await login(email);
        tokens[who] = res.body.accessToken;
        ids[who] = res.body.user.id;
      }
    });

    afterAll(async () => {
      const db = await prisma();
      await db.leaveApplication.deleteMany({ where: { reason: { startsWith: 'e2e' } } });
      await db.absence.deleteMany({ where: { note: 'e2e' } });
      await db.holiday.deleteMany({ where: { name: 'e2e holiday' } });
      await db.allowance.deleteMany({ where: { description: { startsWith: 'e2e' } } });
    });

    it('apply: working days only, no overlaps, paid balance enforced', async () => {
      const leave = await http().post('/api/v1/leave').set(as('sales'))
        .send({ type: 'CASUAL', startDate: MON, endDate: WED, reason: 'e2e trip' }).expect(201);
      expect(leave.body.days).toBe(3);
      expect(leave.body.status).toBe('PENDING');
      ids.leave = leave.body.id;

      await http().post('/api/v1/leave').set(as('sales'))
        .send({ type: 'SICK', startDate: WED, endDate: WED, reason: 'e2e overlap' }).expect(409);
      await http().post('/api/v1/leave').set(as('sales'))
        .send({ type: 'CASUAL', startDate: '2027-03-07', endDate: '2027-03-07', reason: 'e2e sunday' }).expect(400);
      const tooMuch = await http().post('/api/v1/leave').set(as('sales'))
        .send({ type: 'CASUAL', startDate: '2027-05-03', endDate: '2027-05-18', reason: 'e2e too long' }).expect(400);
      expect(tooMuch.body.message).toMatch(/unpaid/);

      // Adding a holiday inside the leave shrinks its day count (days are always computed).
      await http().post('/api/v1/holidays').set(as('sales')).send({ date: '2027-03-02', name: 'e2e holiday' }).expect(403);
      const h = await http().post('/api/v1/holidays').set(as('admin')).send({ date: '2027-03-02', name: 'e2e holiday' }).expect(201);
      const mine = await http().get('/api/v1/leave/mine?year=2027').set(as('sales')).expect(200);
      expect(mine.body.find((l: { id: string }) => l.id === ids.leave).days).toBe(2);
      await http().delete(`/api/v1/holidays/${h.body.id}`).set(as('admin')).expect(204);
    });

    it('decide: only approvers, never your own, reject needs a reason; balance updates', async () => {
      await http().post(`/api/v1/leave/${ids.leave}/approve`).set(as('sales')).send({}).expect(403);
      await http().post(`/api/v1/leave/${ids.leave}/reject`).set(as('admin')).send({}).expect(400);
      const ok = await http().post(`/api/v1/leave/${ids.leave}/approve`).set(as('admin')).send({ note: 'Enjoy' }).expect(200);
      expect(ok.body.status).toBe('APPROVED');
      await http().post(`/api/v1/leave/${ids.leave}/approve`).set(as('admin')).send({}).expect(400); // not pending

      const bal = await http().get('/api/v1/leave/balance?year=2027').set(as('sales')).expect(200);
      expect(bal.body.paid.find((p: { type: string }) => p.type === 'CASUAL').taken).toBe(3);

      const own = await http().post('/api/v1/leave').set(as('admin'))
        .send({ type: 'CASUAL', startDate: MON, endDate: MON, reason: 'e2e admin own' }).expect(201);
      await http().post(`/api/v1/leave/${own.body.id}/approve`).set(as('admin')).send({}).expect(403);

      // Approved but not started yet: the employee can still withdraw it.
      const cancelled = await http().post(`/api/v1/leave/${ids.leave}/cancel`).set(as('sales')).expect(200);
      expect(cancelled.body.status).toBe('CANCELLED');
    });

    it('LOP: approved unpaid leave and recorded absences count; paid leave does not', async () => {
      const unpaid = await http().post('/api/v1/leave').set(as('telecaller'))
        .send({ type: 'UNPAID', startDate: '2027-04-05', endDate: '2027-04-05', reason: 'e2e unpaid' }).expect(201);
      await http().post(`/api/v1/leave/${unpaid.body.id}/approve`).set(as('admin')).send({}).expect(200);
      const summary = await http().get(`/api/v1/lop/summary?month=2027-04&userId=${ids.telecaller}`).set(as('admin')).expect(200);
      expect(summary.body.rows[0].unpaidLeaveDays).toBe(1);
      expect(summary.body.rows[0].lopDays).toBe(1);
      expect(summary.body.rows[0].paidDays).toBe(summary.body.workingDays - 1);
      await http().get('/api/v1/lop/summary?month=2027-04').set(as('telecaller')).expect(403);
      const mine = await http().get('/api/v1/leave/lop/mine?month=2027-04').set(as('telecaller')).expect(200);
      expect(mine.body.row.lopDays).toBe(1);

      // Absences: past working days only, not over approved leave, one per day.
      await http().post('/api/v1/lop/absences').set(as('admin'))
        .send({ userId: ids.telecaller, date: '2099-01-05', note: 'e2e' }).expect(400); // future
      const lastSunday = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 7) % 7 || 7)); return d.toISOString().slice(0, 10); })();
      await http().post('/api/v1/lop/absences').set(as('admin'))
        .send({ userId: ids.telecaller, date: lastSunday, note: 'e2e' }).expect(400); // weekly off
      await http().post('/api/v1/lop/absences').set(as('sales'))
        .send({ userId: ids.telecaller, date: '2026-09-01', note: 'e2e' }).expect(403);
      const absence = await http().post('/api/v1/lop/absences').set(as('admin'))
        .send({ userId: ids.telecaller, date: '2026-09-01', note: 'e2e' }).expect(201);
      await http().post('/api/v1/lop/absences').set(as('admin'))
        .send({ userId: ids.telecaller, date: '2026-09-01', note: 'e2e' }).expect(409);
      const sept = await http().get(`/api/v1/lop/summary?month=2026-09&userId=${ids.telecaller}`).set(as('admin')).expect(200);
      expect(sept.body.rows[0].absentWithoutApproval).toBe(1);
      await http().delete(`/api/v1/lop/absences/${absence.body.id}`).set(as('admin')).expect(204);
    });

    it('allowances: claims are pending until approved; scope and links enforced', async () => {
      const claim = await http().post('/api/v1/allowances').set(as('sales'))
        .send({ type: 'TRAVEL', amount: 250.5, date: today, description: 'e2e bus fare' }).expect(201);
      expect(claim.body.status).toBe('PENDING');
      expect(claim.body.amount).toBe('250.50');

      await http().post('/api/v1/allowances').set(as('sales'))
        .send({ userId: ids.tech, type: 'FOOD', amount: 10, date: today, description: 'e2e for someone else' }).expect(403);
      const techVisit = await (await prisma()).siteVisit.findFirst({ where: { personId: ids.tech }, select: { id: true } });
      await http().post('/api/v1/allowances').set(as('sales'))
        .send({ type: 'SITE', amount: 10, date: today, description: 'e2e not my visit', siteVisitId: techVisit!.id }).expect(400);
      await http().post('/api/v1/allowances').set(as('sales'))
        .send({ type: 'FOOD', amount: 10, date: '2099-01-01', description: 'e2e future' }).expect(400);

      await http().post(`/api/v1/allowances/${claim.body.id}/approve`).set(as('sales')).send({}).expect(403);
      const approved = await http().post(`/api/v1/allowances/${claim.body.id}/approve`).set(as('admin')).send({}).expect(200);
      expect(approved.body.status).toBe('APPROVED');
      await http().delete(`/api/v1/allowances/${claim.body.id}`).set(as('sales')).expect(400); // no longer pending

      const added = await http().post('/api/v1/allowances').set(as('admin'))
        .send({ userId: ids.tech, type: 'SITE', amount: 300, date: today, description: 'e2e added by admin', siteVisitId: techVisit!.id })
        .expect(201);
      expect(added.body.status).toBe('APPROVED');
      await http().post(`/api/v1/allowances/${added.body.id}/reject`).set(as('admin')).send({ note: 'x' }).expect(400); // not pending

      const month = today.slice(0, 7);
      const mine = await http().get(`/api/v1/allowances/summary?month=${month}`).set(as('sales')).expect(200);
      expect(mine.body.rows.every((r: { employee: { id: string } }) => r.employee.id === ids.sales)).toBe(true);
      await http().get(`/api/v1/allowances?userId=${ids.tech}`).set(as('sales')).expect(403);
    });
  });

  describe('Users: role presets', () => {
    const email = 'e2e.newuser@precon.local';
    let admin: string;
    let sales: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      sales = (await login('sales@precon.local')).body.accessToken;
    });

    afterAll(async () => {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      await app.get(PrismaService).user.deleteMany({ where: { email } });
    });

    it('a new user gets exactly their role preset; changing role swaps the preset and clears custom tags', async () => {
      await http().post('/api/v1/users').set(as(sales))
        .send({ fullName: 'E2E New', email, roleKey: 'telecaller', password: 'secret123' }).expect(403);
      const created = await http().post('/api/v1/users').set(as(admin))
        .send({ fullName: 'E2E New', email: 'E2E.NewUser@precon.local', roleKey: 'telecaller', password: 'secret123' })
        .expect(201);
      expect(created.body.email).toBe(email);
      await http().post('/api/v1/users').set(as(admin))
        .send({ fullName: 'Dup', email, roleKey: 'sales', password: 'secret123' }).expect(409);

      const loginAsNew = () => http().post('/api/v1/auth/login').send({ email, password: 'secret123' });
      const asTelecaller = (await loginAsNew().expect(200)).body.user;
      expect(asTelecaller.permissions).toEqual(
        ['allowances.claim', 'allowances.read', 'followups.write', 'leads.auto_assign', 'leads.qualify', 'leads.read', 'leave.apply', 'leave.read', 'reports.view'],
      );

      // Give a custom tag, then change role: the custom tag is cleared, preset applies.
      await http().put(`/api/v1/users/${created.body.id}/permissions`).set(as(admin))
        .send({ grant: ['stock.read'], revoke: [] }).expect(200);
      const changed = await http().patch(`/api/v1/users/${created.body.id}`).set(as(admin))
        .send({ roleKey: 'factory_supervisor' }).expect(200);
      expect(changed.body.role.key).toBe('factory_supervisor');
      expect(changed.body.customTagCount).toBe(0);
      const asSupervisor = (await loginAsNew().expect(200)).body.user;
      expect(asSupervisor.permissions).toContain('installations.write');
      expect(asSupervisor.permissions).not.toContain('leads.read');

      // Deactivate: can no longer sign in.
      await http().patch(`/api/v1/users/${created.body.id}`).set(as(admin)).send({ isActive: false }).expect(200);
      await loginAsNew().expect(401);
    });

    it("admins can't change their own role or deactivate themselves", async () => {
      const me = (await http().get('/api/v1/auth/me').set(as(admin))).body;
      await http().patch(`/api/v1/users/${me.id}`).set(as(admin)).send({ roleKey: 'sales' }).expect(400);
      await http().patch(`/api/v1/users/${me.id}`).set(as(admin)).send({ isActive: false }).expect(400);
      await http().patch(`/api/v1/users/${me.id}`).set(as(admin)).send({ fullName: 'Asha Admin' }).expect(200);
    });
  });

  describe('Lead intake: import, public API, Meta webhook', () => {
    let admin: string;
    let sales: string;
    let telecaller: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const savedEnv = { ...process.env };

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      sales = (await login('sales@precon.local')).body.accessToken;
      telecaller = (await login('telecaller@precon.local')).body.accessToken;
      process.env.META_VERIFY_TOKEN = 'e2e-verify';
      process.env.META_APP_SECRET = 'e2e-secret';
    });

    afterAll(async () => {
      process.env.META_VERIFY_TOKEN = savedEnv.META_VERIFY_TOKEN;
      process.env.META_APP_SECRET = savedEnv.META_APP_SECRET;
      const db = await prisma();
      await db.lead.deleteMany({
        where: {
          OR: [
            { sourceDetail: { startsWith: 'Import: e2e' } },
            { sourceDetail: { startsWith: 'API key: E2E' } },
            { externalRef: { startsWith: 'meta:leadgen:e2e-' } },
          ],
        },
      });
      await db.apiKey.deleteMany({ where: { name: { startsWith: 'E2E' } } });
    });

    it('import: creates valid rows, skips duplicates, reports invalid rows with reasons', async () => {
      const csv = [
        'Name,Phone,City,Product,Sump Size,Source,Assigned Salesperson,Notes,Extra column',
        'E2E Import Sump,+91 90000 81001,Salem,Sump,"10,000 L",Facebook,sales@precon.local,first,x',
        'E2E Import Microbes,9000081002,Erode,microbes,,referral,,,',
        'E2E Dup Of Seed,9840012345,Coimbatore,Sump,,,,,', // Ramesh Kumar's phone from the seed
        'E2E Dup In File,900-008-1001,Salem,Sump,,,,,', // same as row 2
        'E2E Bad Phone,12345,Salem,Sump,,,,,',
        'E2E Bad Size,9000081003,Salem,Sump,7000,,,,',
        'Example - Ravi Kumar,9000081004,Coimbatore,Sump,10000,Meta,,,',
      ].join('\n');
      const res = await http().post('/api/v1/leads/import').set(as(admin))
        .attach('file', Buffer.from(csv), 'e2e-leads.csv').expect(200);
      expect(res.body.totalRows).toBe(7);
      expect(res.body.created).toBe(2);
      expect(res.body.duplicates.map((d: { row: number }) => d.row)).toEqual([4, 5]);
      expect(res.body.failed.map((f: { row: number }) => f.row)).toEqual([6, 7, 8]);
      expect(res.body.failed[1].errors[0]).toMatch(/Sump size/);
      expect(res.body.ignoredColumns).toEqual(['Extra column']);

      const db = await prisma();
      const sump = await db.lead.findFirstOrThrow({ where: { name: 'E2E Import Sump' }, include: { assignedTo: true } });
      expect(sump.source).toBe('META');
      expect(sump.sumpSizeLitres).toBe(10000);
      expect(sump.assignedTo?.email).toBe('sales@precon.local');
    });

    it("import by a salesperson: blank rows go round-robin, own email keeps it, others can't be named", async () => {
      const csv = 'name,phone,product,assigned salesperson\n' +
        'E2E Sales Row,9000081010,Sump,\n' +
        'E2E Sales Mine,9000081012,Sump,sales@precon.local\n' +
        'E2E Sales Other,9000081011,Sump,Priya Sales\n';
      const res = await http().post('/api/v1/leads/import').set(as(sales))
        .attach('file', Buffer.from(csv), 'e2e-sales.csv').expect(200);
      expect(res.body.created).toBe(2);
      expect(res.body.failed[0].errors[0]).toMatch(/someone else/);
      const db = await prisma();
      const roundRobin = await db.lead.findFirstOrThrow({ where: { name: 'E2E Sales Row' }, include: { assignedTo: { include: { role: true } } } });
      expect(roundRobin.autoAssigned).toBe(true);
      expect(roundRobin.assignedTo?.role.key).toBe('telecaller');
      const mine = await db.lead.findFirstOrThrow({ where: { name: 'E2E Sales Mine' }, include: { assignedTo: true } });
      expect(mine.assignedTo?.email).toBe('sales@precon.local');
      expect(mine.autoAssigned).toBe(false);
    });

    it('import: bad files import nothing; telecaller (no leads.write) is refused', async () => {
      const wrongType = await http().post('/api/v1/leads/import').set(as(admin))
        .attach('file', Buffer.from('hello'), 'e2e-notes.txt').expect(400);
      expect(wrongType.body.message).toMatch(/\.csv or \.xlsx/);
      const noPhone = await http().post('/api/v1/leads/import').set(as(admin))
        .attach('file', Buffer.from('name,product\nE2E No Phone,Sump\n'), 'e2e-nophone.csv').expect(400);
      expect(noPhone.body.message).toMatch(/Missing required column\(s\): phone/);
      await http().post('/api/v1/leads/import').set(as(admin))
        .attach('file', Buffer.from('not a spreadsheet'), 'e2e-broken.xlsx').expect(400);
      await http().post('/api/v1/leads/import').set(as(telecaller))
        .attach('file', Buffer.from('name,phone,product\nX,9000081020,Sump\n'), 'e2e-t.csv').expect(403);
    });

    it('import: reads .xlsx files (template layout)', async () => {
      const tpl = await http().get('/api/v1/leads/import/template?format=xlsx').set(as(admin))
        .buffer(true).parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        }).expect(200);
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(tpl.body);
      const ws = wb.getWorksheet('Leads')!;
      ws.spliceRows(2, 2); // remove the example rows, as the user would
      ws.addRow(['E2E Xlsx Lead', 9000081030, 'Karur', 'Sump', 6000, 'Website', '', 'from excel']);
      const file = Buffer.from(await wb.xlsx.writeBuffer());
      const res = await http().post('/api/v1/leads/import').set(as(admin)).attach('file', file, 'e2e-leads.xlsx').expect(200);
      expect(res.body.created).toBe(1);
      const lead = await (await prisma()).lead.findFirstOrThrow({ where: { name: 'E2E Xlsx Lead' } });
      expect(lead.phone).toBe('+919000081030');
      expect(lead.sumpSizeLitres).toBe(6000);
    });

    it('API keys: admin-only; full key shown once; revoked keys stop working', async () => {
      await http().get('/api/v1/api-keys').set(as(sales)).expect(403);
      const created = await http().post('/api/v1/api-keys').set(as(admin)).send({ name: 'E2E Partner' }).expect(201);
      const key: string = created.body.key;
      expect(key).toMatch(/^precon_/);
      const list = await http().get('/api/v1/api-keys').set(as(admin)).expect(200);
      const row = list.body.find((k: { id: string }) => k.id === created.body.id);
      expect(row.key).toBeUndefined();
      expect(row.keyHash).toBeUndefined();
      expect(key.startsWith(row.prefix)).toBe(true);

      const body = { name: 'E2E Api Lead', phone: '9000081040', product: 'SUMP', sumpSizeLitres: 5000, externalId: 'e2e-1' };
      const first = await http().post('/api/v1/public/leads').set('X-API-Key', key).send(body).expect(201);
      expect(first.body.status).toBe('created');
      const lead = await (await prisma()).lead.findUniqueOrThrow({ where: { id: first.body.leadId } });
      expect(lead.source).toBe('API');
      expect(lead.sourceDetail).toBe('API key: E2E Partner');

      const samePhone = await http().post('/api/v1/public/leads').set('X-API-Key', key)
        .send({ ...body, externalId: 'e2e-2', phone: '+91 9000081040' }).expect(200);
      expect(samePhone.body).toMatchObject({ status: 'duplicate', reason: 'phone' });
      const sameId = await http().post('/api/v1/public/leads').set('X-API-Key', key)
        .send({ ...body, phone: '9000081041' }).expect(200);
      expect(sameId.body).toMatchObject({ status: 'duplicate', reason: 'externalId' });

      await http().post('/api/v1/public/leads').send(body).expect(401);
      await http().post('/api/v1/public/leads').set('X-API-Key', 'precon_wrongwrongwrongwrong').send(body).expect(401);
      await http().post(`/api/v1/api-keys/${created.body.id}/revoke`).set(as(admin)).expect(200);
      await http().post('/api/v1/public/leads').set('X-API-Key', key).send({ ...body, phone: '9000081042' }).expect(401);
    });

    it('Meta webhook: verify handshake, signed leadgen creates a lead once, bad signatures refused', async () => {
      const ok = await http().get('/api/v1/webhooks/meta')
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'e2e-verify', 'hub.challenge': '424242' }).expect(200);
      expect(ok.text).toBe('424242');
      await http().get('/api/v1/webhooks/meta')
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' }).expect(403);

      const { createHmac } = await import('node:crypto');
      const payload = JSON.stringify({
        object: 'page',
        entry: [{ id: 'p', time: 1, changes: [{ field: 'leadgen', value: {
          leadgen_id: 'e2e-lg-1', form_id: 'f1',
          field_data: [
            { name: 'full_name', values: ['E2E Meta Lead'] },
            { name: 'phone_number', values: ['+919000081050'] },
            { name: 'sump_size', values: ['12000'] },
          ],
        } }] }],
      });
      const sign = (body: string) => 'sha256=' + createHmac('sha256', 'e2e-secret').update(body).digest('hex');
      const send = (sig: string) => http().post('/api/v1/webhooks/meta')
        .set('Content-Type', 'application/json').set('X-Hub-Signature-256', sig).send(payload);

      const first = await send(sign(payload)).expect(200);
      expect(first.body.results[0].status).toBe('created');
      const again = await send(sign(payload)).expect(200);
      expect(again.body.results[0].status).toBe('duplicate');
      await send('sha256=' + '0'.repeat(64)).expect(403);

      const lead = await (await prisma()).lead.findUniqueOrThrow({ where: { externalRef: 'meta:leadgen:e2e-lg-1' } });
      // A size answer alone means a sump; the lead goes to a telecaller in the rotation.
      expect(lead).toMatchObject({ source: 'META', productInterest: 'SUMP', sumpSizeLitres: 12000, name: 'E2E Meta Lead', autoAssigned: true });
      expect(lead.assignedToId).not.toBeNull();

      // Not configured: answer 503, don't crash.
      delete process.env.META_VERIFY_TOKEN;
      delete process.env.META_APP_SECRET;
      await http().get('/api/v1/webhooks/meta').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'x', 'hub.challenge': '1' }).expect(503);
      await send(sign(payload)).expect(503);
      await http().get('/api/v1/health').expect(200);
    });

    it("telecallers qualify their own leads (leads.qualify) but can't change phone/source, touch others' leads, create or import", async () => {
      const db = await prisma();
      const tara = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const created = await http().post('/api/v1/leads').set(as(admin))
        .send({ name: 'E2E Qualify', phone: '9000083001', source: 'META', assignedToId: tara.id }).expect(201);
      const id = created.body.id;
      const other = await http().post('/api/v1/leads').set(as(admin))
        .send({ name: 'E2E Qualify Other', phone: '9000083002', source: 'META' }).expect(201);
      try {
        expect(created.body.productInterest).toBeNull();
        // After the call: fill in what the customer said and move it along. Same phone/source sent back is fine.
        const updated = await http().patch(`/api/v1/leads/${id}`).set(as(telecaller)).send({
          name: 'E2E Qualify Ravi', phone: '9000083001', source: 'META', city: 'Salem',
          productInterest: 'SUMP', sumpSizeLitres: 10000, status: 'QUALIFIED', notes: 'Needs it in 2 weeks',
        }).expect(200);
        expect(updated.body).toMatchObject({ name: 'E2E Qualify Ravi', city: 'Salem', productInterest: 'SUMP', sumpSizeLitres: 10000, status: 'QUALIFIED' });

        const phone = await http().patch(`/api/v1/leads/${id}`).set(as(telecaller)).send({ phone: '9000083009' }).expect(403);
        expect(phone.body.message).toMatch(/phone/);
        await http().patch(`/api/v1/leads/${id}`).set(as(telecaller)).send({ source: 'WEBSITE' }).expect(403);
        await http().patch(`/api/v1/leads/${id}`).set(as(telecaller)).send({ assignedToId: null }).expect(403);
        await http().patch(`/api/v1/leads/${other.body.id}`).set(as(telecaller)).send({ city: 'X' }).expect(404);
        await http().post('/api/v1/leads').set(as(telecaller)).send({ name: 'E2E No', phone: '9000083003', source: 'MANUAL' }).expect(403);
        // A salesperson (leads.write) can still change the phone on their own lead.
        const salesUser = await db.user.findUniqueOrThrow({ where: { email: 'sales@precon.local' } });
        await http().patch(`/api/v1/leads/${id}`).set(as(admin)).send({ assignedToId: salesUser.id }).expect(200);
        await http().patch(`/api/v1/leads/${id}`).set(as(sales)).send({ phone: '9000083004' }).expect(200);
      } finally {
        await db.lead.deleteMany({ where: { id: { in: [id, other.body.id] } } });
      }
    });

    describe('round-robin assignment', () => {
      type Member = { id: string; fullName: string; autoAssignEnabled: boolean };
      let members: Member[] = [];
      const distribution = async () => (await http().get('/api/v1/lead-assignment').set(as(admin)).expect(200)).body;
      const csvOf = (prefix: string, phones: string[]) =>
        Buffer.from('full_name,phone_number\n' + phones.map((p, i) => `${prefix} ${i + 1},p:+91${p}`).join('\n') + '\n');

      beforeAll(async () => {
        members = (await distribution()).members;
        // Start from a known state: every telecaller switched on.
        for (const m of members) await http().patch(`/api/v1/lead-assignment/members/${m.id}`).set(as(admin)).send({ enabled: true }).expect(200);
      });
      afterAll(async () => {
        for (const m of members) {
          await http().patch(`/api/v1/lead-assignment/members/${m.id}`).set(as(admin)).send({ enabled: m.autoAssignEnabled });
        }
      });

      it('the rotation is the three seeded telecallers (not the admin)', () => {
        expect(members.map((m) => m.fullName).sort()).toEqual(['Arjun Telecaller', 'Kavya Telecaller', 'Tara Telecaller']);
      });

      it('a name+phone Meta export splits evenly, in turn, and the turn carries over to the API', async () => {
        const before = await distribution();
        const phones = Array.from({ length: 9 }, (_, i) => String(9000082001 + i));
        const res = await http().post('/api/v1/leads/import').set(as(admin)).field('defaultSource', 'META')
          .attach('file', csvOf('E2E RR', phones), 'e2e-rr.csv').expect(200);
        expect(res.body.created).toBe(9);
        expect(res.body.ignoredColumns).toEqual([]);
        expect(res.body.assignments.map((a: { count: number }) => a.count)).toEqual([3, 3, 3]);
        // In turn: rows 1-3 go to three different people, starting with whoever was next.
        const order = res.body.createdRows.map((r: { assignedTo: string }) => r.assignedTo);
        expect(order[0]).toBe(before.nextUp.fullName);
        expect(new Set(order.slice(0, 3)).size).toBe(3);
        expect(order.slice(3, 6)).toEqual(order.slice(0, 3));

        const db = await prisma();
        const imported = await db.lead.findFirstOrThrow({ where: { name: 'E2E RR 1' } });
        expect(imported).toMatchObject({ source: 'META', productInterest: null, phone: '+919000082001', autoAssigned: true });

        // The next lead, from the API, continues the same rotation.
        const key = (await http().post('/api/v1/api-keys').set(as(admin)).send({ name: 'E2E Rotation' }).expect(201)).body.key;
        const api = await http().post('/api/v1/public/leads').set('X-API-Key', key)
          .send({ name: 'E2E RR Api', phone: '9000082010' }).expect(201);
        expect(api.body.assignedTo).toBe(order[0]);

        const after = await distribution();
        expect(after.total - before.total).toBe(10);
        for (const m of after.members) {
          const was = before.members.find((b: { id: string }) => b.id === m.id)!;
          expect([3, 4]).toContain(m.leads - was.leads);
        }
      });

      it('duplicates use no turn; a switched-off telecaller is skipped; reassigning by hand clears the flag', async () => {
        const off = members[0];
        await http().patch(`/api/v1/lead-assignment/members/${off.id}`).set(as(admin)).send({ enabled: false }).expect(200);
        try {
          const phones = ['9000082101', '9000082102', '9000082101', '9840012345', '9000082103', '9000082104'];
          const res = await http().post('/api/v1/leads/import').set(as(admin))
            .attach('file', csvOf('E2E Off', phones), 'e2e-off.csv').expect(200);
          expect(res.body.created).toBe(4);
          expect(res.body.duplicates).toHaveLength(2);
          expect(res.body.assignments.map((a: { userId: string }) => a.userId)).not.toContain(off.id);
          expect(res.body.assignments.map((a: { count: number }) => a.count)).toEqual([2, 2]);
          expect((await distribution()).nextUp.id).not.toBe(off.id);
        } finally {
          await http().patch(`/api/v1/lead-assignment/members/${off.id}`).set(as(admin)).send({ enabled: true }).expect(200);
        }
        // Back on: they've waited longest, so they're next.
        expect((await distribution()).nextUp.id).toBe(off.id);

        const db = await prisma();
        const lead = await db.lead.findFirstOrThrow({ where: { name: 'E2E Off 1' } });
        const salesUser = await db.user.findUniqueOrThrow({ where: { email: 'sales@precon.local' } });
        await http().patch(`/api/v1/leads/${lead.id}`).set(as(admin)).send({ assignedToId: salesUser.id }).expect(200);
        expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).autoAssigned).toBe(false);
      });

      it('the checklist: only ticked telecallers share the upload, even one switched off; nobody ticked is refused; switches are untouched', async () => {
        const checklist = (await http().get('/api/v1/leads/import/telecallers').set(as(admin)).expect(200)).body as
          { id: string; fullName: string; inRoundRobin: boolean }[];
        expect(checklist.map((t) => t.fullName).sort()).toEqual(['Arjun Telecaller', 'Kavya Telecaller', 'Tara Telecaller']);
        const [first, second, onLeave] = checklist;
        // The third is on leave for this upload only; the second is switched off globally but ticked anyway.
        await http().patch(`/api/v1/lead-assignment/members/${second.id}`).set(as(admin)).send({ enabled: false }).expect(200);
        try {
          const phones = Array.from({ length: 6 }, (_, i) => String(9000082301 + i));
          const res = await http().post('/api/v1/leads/import').set(as(admin))
            .field('telecallerIds', `${first.id},${second.id}`)
            .attach('file', csvOf('E2E Ticked', phones), 'e2e-ticked.csv').expect(200);
          expect(res.body.created).toBe(6);
          expect(res.body.assignments.map((a: { userId: string }) => a.userId).sort()).toEqual([first.id, second.id].sort());
          expect(res.body.assignments.map((a: { count: number }) => a.count)).toEqual([3, 3]);
          expect(res.body.assignments.map((a: { userId: string }) => a.userId)).not.toContain(onLeave.id);

          const none = await http().post('/api/v1/leads/import').set(as(admin)).field('telecallerIds', '')
            .attach('file', csvOf('E2E Nobody', ['9000082311']), 'e2e-nobody.csv').expect(400);
          expect(none.body.message).toBe('Select at least one telecaller to receive these leads.');
          const db = await prisma();
          expect(await db.lead.count({ where: { name: 'E2E Nobody 1' } })).toBe(0);

          // Global switches are as they were: the per-upload choice changed nobody's status.
          const after = (await distribution()).members as Member[];
          expect(after.find((m) => m.id === first.id)!.autoAssignEnabled).toBe(true);
          expect(after.find((m) => m.id === second.id)!.autoAssignEnabled).toBe(false);
          expect(after.find((m) => m.id === onLeave.id)!.autoAssignEnabled).toBe(true);

          // The automatic paths still use the global switch: the API never gives a lead to the switched-off one.
          const key = (await http().post('/api/v1/api-keys').set(as(admin)).send({ name: 'E2E Checklist' }).expect(201)).body.key;
          for (const phone of ['9000082321', '9000082322', '9000082323']) {
            const api = await http().post('/api/v1/public/leads').set('X-API-Key', key).send({ phone }).expect(201);
            expect(api.body.assignedTo).not.toBe(second.fullName);
          }
        } finally {
          await http().patch(`/api/v1/lead-assignment/members/${second.id}`).set(as(admin)).send({ enabled: true }).expect(200);
        }
      });

      it('leads.import: telecallers have no import until an admin grants it; then the page and endpoint open up', async () => {
        const db = await prisma();
        const tara = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
        const file = () => csvOf('E2E Tara Import', ['9000082401', '9000082402']);
        await http().get('/api/v1/leads/import/telecallers').set(as(telecaller)).expect(403);
        await http().get('/api/v1/leads/import/template?format=csv').set(as(telecaller)).expect(403);
        await http().post('/api/v1/leads/import').set(as(telecaller)).attach('file', file(), 'e2e-tara.csv').expect(403);

        const access = (await http().get('/api/v1/users/import-access').set(as(admin)).expect(200)).body as
          { id: string; canImport: boolean; fromRole: boolean; role: { key: string } }[];
        expect(access.find((u) => u.id === tara.id)).toMatchObject({ canImport: false, fromRole: false });
        expect(access.filter((u) => u.role.key === 'sales').every((u) => u.canImport && u.fromRole)).toBe(true);
        expect(access.some((u) => u.role.key === 'admin')).toBe(false);
        await http().put(`/api/v1/users/${tara.id}/import-access`).set(as(sales)).send({ enabled: true }).expect(403);

        const before = await http().get(`/api/v1/users/${tara.id}/permissions`).set(as(admin)).expect(200);
        try {
          const granted = await http().put(`/api/v1/users/${tara.id}/import-access`).set(as(admin)).send({ enabled: true }).expect(200);
          expect(granted.body).toMatchObject({ canImport: true, fromRole: false });
          const fresh = (await login('telecaller@precon.local')).body.accessToken;
          const checklist = (await http().get('/api/v1/leads/import/telecallers').set(as(fresh)).expect(200)).body as { id: string }[];
          const res = await http().post('/api/v1/leads/import').set(as(fresh))
            .field('telecallerIds', checklist.map((t) => t.id).join(','))
            .attach('file', file(), 'e2e-tara.csv').expect(200);
          expect(res.body.created).toBe(2);
          // Importing doesn't let a telecaller create or reassign leads by hand.
          await http().post('/api/v1/leads').set(as(fresh)).send({ phone: '9000082403', source: 'MANUAL' }).expect(403);
        } finally {
          await http().put(`/api/v1/users/${tara.id}/permissions`).set(as(admin))
            .send({ grant: before.body.granted, revoke: before.body.revoked }).expect(200);
        }
        const revoked = (await login('telecaller@precon.local')).body.accessToken;
        await http().post('/api/v1/leads/import').set(as(revoked)).attach('file', file(), 'e2e-tara.csv').expect(403);
        await http().put(`/api/v1/users/${(await db.user.findUniqueOrThrow({ where: { email: 'admin@precon.local' } })).id}/import-access`)
          .set(as(admin)).send({ enabled: false }).expect(400);
      });

      it('reads Meta\'s own download (UTF-16, tab-separated) and refuses non-members and non-admins', async () => {
        const tsv = 'id\tcreated_time\tad_name\tfull_name\tphone_number\n' +
          'l:1\t2026-10-28T09:00:00+0530\tSump offer\tE2E Tsv Lead\tp:+919000082201\n';
        const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tsv, 'utf16le')]);
        const res = await http().post('/api/v1/leads/import').set(as(admin)).attach('file', utf16, 'e2e-meta-export.csv').expect(200);
        expect(res.body.created).toBe(1);
        expect(res.body.ignoredColumns).toEqual(['id', 'created_time', 'ad_name']);

        // The factory supervisor is in neither rotation (telecallers or sales).
        const supervisor = await (await prisma()).user.findUniqueOrThrow({ where: { email: 'supervisor@precon.local' } });
        const notMember = await http().patch(`/api/v1/lead-assignment/members/${supervisor.id}`).set(as(admin)).send({ enabled: true }).expect(400);
        expect(notMember.body.message).toMatch(/leads.auto_assign/);
        await http().get('/api/v1/lead-assignment').set(as(sales)).expect(403);
        await http().get('/api/v1/lead-assignment').set(as(telecaller)).expect(403);
      });
    });
  });

  describe('Telecaller → sales workflow: calls, callbacks, qualify, check-ins, dashboards', () => {
    let admin: string;
    let tara: string;
    let kavya: string;
    let sales: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    const created: string[] = [];
    let salesTeam: { id: string; fullName: string; autoAssignEnabled: boolean }[] = [];

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    const userByEmail = async (email: string) => (await prisma()).user.findUniqueOrThrow({ where: { email } });
    /** A fresh lead assigned to Tara, as if the round-robin gave it to her. */
    async function taraLead(name: string, phone: string) {
      const taraUser = await userByEmail('telecaller@precon.local');
      const res = await http().post('/api/v1/leads').set(as(admin)).send({ name, phone, source: 'META', assignedToId: taraUser.id }).expect(201);
      created.push(res.body.id);
      return res.body.id as string;
    }

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
      kavya = (await login('telecaller2@precon.local')).body.accessToken;
      sales = (await login('sales@precon.local')).body.accessToken;
      salesTeam = (await http().get('/api/v1/lead-assignment').set(as(admin)).expect(200)).body.sales.members;
      for (const m of salesTeam) await http().patch(`/api/v1/lead-assignment/members/${m.id}`).set(as(admin)).send({ enabled: true }).expect(200);
    });

    afterAll(async () => {
      for (const m of salesTeam) await http().patch(`/api/v1/lead-assignment/members/${m.id}`).set(as(admin)).send({ enabled: m.autoAssignEnabled });
      const db = await prisma();
      await db.siteVisit.deleteMany({ where: { notes: { startsWith: 'E2E' } } });
      await db.lead.deleteMany({ where: { id: { in: created } } });
    });

    it('the sales rotation is the two salespeople, and it can be switched off and on', async () => {
      expect(salesTeam.map((m) => m.fullName).sort()).toEqual(['Priya Sales', 'Suresh Sales']);
      const off = salesTeam[0];
      await http().patch(`/api/v1/lead-assignment/members/${off.id}`).set(as(admin)).send({ enabled: false }).expect(200);
      const team = (await http().get('/api/v1/sales-team').set(as(tara)).expect(200)).body;
      expect(team.members.find((m: { id: string }) => m.id === off.id).inRotation).toBe(false);
      expect(team.nextUp.id).not.toBe(off.id);
      await http().patch(`/api/v1/lead-assignment/members/${off.id}`).set(as(admin)).send({ enabled: true }).expect(200);
    });

    it('log call: records it, moves New → Contacted, sets and reschedules the callback, rejects bad input', async () => {
      const id = await taraLead('E2E Flow Call', '9000084001');
      const db = await prisma();
      await http().post(`/api/v1/leads/${id}/calls`).set(as(tara)).send({ outcome: 'NO_ANSWER', nextCallbackAt: inHours(1) }).expect(201);
      expect((await db.lead.findUniqueOrThrow({ where: { id } })).status).toBe('CONTACTED');
      expect(await db.callLog.count({ where: { leadId: id } })).toBe(1);
      const pending = await db.followUp.findMany({ where: { leadId: id, completedAt: null } });
      expect(pending).toHaveLength(1);

      // Move the callback: the same follow-up is rescheduled, not duplicated.
      const moved = await http().put(`/api/v1/leads/${id}/next-callback`).set(as(tara)).send({ scheduledAt: inHours(48) }).expect(200);
      expect(moved.body.id).toBe(pending[0].id);
      expect(await db.followUp.count({ where: { leadId: id, completedAt: null } })).toBe(1);
      await http().put(`/api/v1/leads/${id}/next-callback`).set(as(tara)).send({ scheduledAt: inHours(-1) }).expect(400);

      // On the workbench, in the right bucket.
      let bench = (await http().get('/api/v1/dashboards/telecaller').set(as(tara)).expect(200)).body;
      expect(bench.items.find((i: { id: string }) => i.id === id).bucket).toBe('later');

      // A call with no new callback completes the old one: "called, no callback set".
      await http().post(`/api/v1/leads/${id}/calls`).set(as(tara)).send({ outcome: 'CALL_BACK', note: 'E2E busy now' }).expect(201);
      const done = await db.followUp.findUniqueOrThrow({ where: { id: pending[0].id } });
      expect(done.completedAt).not.toBeNull();
      expect(done.outcome).toBe('CALL_BACK');
      bench = (await http().get('/api/v1/dashboards/telecaller').set(as(tara)).expect(200)).body;
      const item = bench.items.find((i: { id: string }) => i.id === id);
      expect(item).toMatchObject({ bucket: 'no_next_step', callCount: 2 });
      expect(item.lastCall.outcome).toBe('CALL_BACK');

      await http().post(`/api/v1/leads/${id}/calls`).set(as(tara)).send({ outcome: 'NO_ANSWER', nextCallbackAt: inHours(-2) }).expect(400);
      await http().post(`/api/v1/leads/${id}/calls`).set(as(tara)).send({ outcome: 'WRONG_NUMBER', nextCallbackAt: inHours(2) }).expect(400);
      await http().post(`/api/v1/leads/${id}/calls`).set(as(tara)).send({ outcome: 'MAYBE' }).expect(400);
      // Another telecaller can't touch Tara's lead.
      await http().post(`/api/v1/leads/${id}/calls`).set(as(kavya)).send({ outcome: 'NO_ANSWER' }).expect(404);

      const history = (await http().get(`/api/v1/leads/${id}/calls`).set(as(tara)).expect(200)).body;
      expect(history.map((c: { outcome: string }) => c.outcome)).toEqual(['CALL_BACK', 'NO_ANSWER']);
      expect(history[0].caller.fullName).toBe('Tara Telecaller');
    });

    it('a never-called lead is "new" on the workbench; "not interested" closes it as Lost and it leaves the list', async () => {
      const id = await taraLead('E2E Flow Lost', '9000084002');
      let bench = (await http().get('/api/v1/dashboards/telecaller').set(as(tara)).expect(200)).body;
      expect(bench.items.find((i: { id: string }) => i.id === id).bucket).toBe('new');
      const before = bench.counts.callsToday;
      await http().post(`/api/v1/leads/${id}/calls`).set(as(tara)).send({ outcome: 'NOT_INTERESTED' }).expect(201);
      const lead = await (await prisma()).lead.findUniqueOrThrow({ where: { id } });
      expect(lead.status).toBe('LOST');
      expect(lead.closedAt).not.toBeNull();
      bench = (await http().get('/api/v1/dashboards/telecaller').set(as(tara)).expect(200)).body;
      expect(bench.items.find((i: { id: string }) => i.id === id)).toBeUndefined();
      expect(bench.counts.callsToday).toBe(before + 1);
    });

    it('qualify: fills details, hands to sales by round-robin (or a chosen person), closes the callback, adds a sales follow-up', async () => {
      const db = await prisma();
      const first = await taraLead('E2E Flow Qualify A', '9000084003');
      const second = await taraLead('E2E Flow Qualify B', '9000084004');
      await http().post(`/api/v1/leads/${first}/calls`).set(as(tara)).send({ outcome: 'INTERESTED', nextCallbackAt: inHours(3) }).expect(201);

      const a = await http().post(`/api/v1/leads/${first}/qualify`).set(as(tara)).send({
        productInterest: 'SUMP', sumpSizeLitres: 10000, city: 'Erode', notes: 'E2E wants it in 3 weeks', salesFollowUpAt: inHours(20),
      }).expect(200);
      // Handing over changes who has the lead, not its stage: it stays where the conversation is (Contacted).
      expect(a.body).toMatchObject({ status: 'CONTACTED', roundRobin: true });
      const lead = await db.lead.findUniqueOrThrow({ where: { id: first }, include: { assignedTo: { include: { role: true } } } });
      const taraUser = await userByEmail('telecaller@precon.local');
      expect(lead).toMatchObject({ status: 'CONTACTED', productInterest: 'SUMP', sumpSizeLitres: 10000, city: 'Erode', qualifiedById: taraUser.id, telecallerId: taraUser.id });
      expect(lead.assignedTo?.role.key).toBe('sales');
      expect(lead.notes).toMatch(/Qualified by Tara Telecaller.*E2E wants it in 3 weeks/s);
      // Tara's callback is closed; the salesperson has the new follow-up.
      const pending = await db.followUp.findMany({ where: { leadId: first, completedAt: null } });
      expect(pending).toHaveLength(1);
      expect(pending[0].note).toMatch(/Qualified lead from Tara/);

      // It left Tara's worklist, but she can still open it (she handled it).
      const bench = (await http().get('/api/v1/dashboards/telecaller').set(as(tara)).expect(200)).body;
      expect(bench.items.find((i: { id: string }) => i.id === first)).toBeUndefined();
      await http().get(`/api/v1/leads/${first}`).set(as(tara)).expect(200);

      // The next one goes to the other salesperson.
      const b = await http().post(`/api/v1/leads/${second}/qualify`).set(as(tara)).send({ productInterest: 'MICROBES' }).expect(200);
      expect(b.body.handedTo.id).not.toBe(a.body.handedTo.id);

      // Can't qualify twice, can't hand to a non-salesperson, microbes have no size.
      await http().post(`/api/v1/leads/${first}/qualify`).set(as(admin)).send({ productInterest: 'SUMP' }).expect(400);
      const third = await taraLead('E2E Flow Qualify C', '9000084005');
      const kavyaUser = await userByEmail('telecaller2@precon.local');
      await http().post(`/api/v1/leads/${third}/qualify`).set(as(tara)).send({ productInterest: 'SUMP', salesUserId: kavyaUser.id }).expect(400);
      await http().post(`/api/v1/leads/${third}/qualify`).set(as(tara)).send({ productInterest: 'MICROBES', sumpSizeLitres: 5000 }).expect(400);
      // A chosen salesperson.
      const suresh = await userByEmail('sales@precon.local');
      const c = await http().post(`/api/v1/leads/${third}/qualify`).set(as(tara)).send({ productInterest: 'SUMP', salesUserId: suresh.id }).expect(200);
      expect(c.body).toMatchObject({ roundRobin: false, handedTo: { id: suresh.id } });

      // It shows on Suresh's sales dashboard as a lead from Tara, in the stage it was in (never called: New).
      const dash = (await http().get('/api/v1/dashboards/sales').set(as(sales)).expect(200)).body;
      const card = dash.open.find((l: { id: string }) => l.id === third);
      expect(card).toMatchObject({ status: 'NEW', qualifiedBy: { fullName: 'Tara Telecaller' } });
      expect(typeof card.source).toBe('string'); // mobile: WhatsApp leads open their chat in one tap
    });

    it('GPS check-in: sales stores one reading on their lead; shown on their dashboard and the master map', async () => {
      const id = await taraLead('E2E Flow Visit', '9000084006');
      const suresh = await userByEmail('sales@precon.local');
      await http().post(`/api/v1/leads/${id}/qualify`).set(as(tara)).send({ productInterest: 'SUMP', salesUserId: suresh.id }).expect(200);

      const res = await http().post('/api/v1/check-ins').set(as(sales))
        .send({ latitude: 11.0168, longitude: 76.9558, accuracyMeters: 15, leadId: id, note: 'E2E at site' }).expect(201);
      expect(res.body).toMatchObject({ latitude: 11.0168, longitude: 76.9558, accuracyMeters: 15, lead: { id }, person: { id: suresh.id } });
      expect(new Date(res.body.checkedInAt).getTime()).toBeGreaterThan(Date.now() - 60_000);

      const mine = (await http().get('/api/v1/check-ins/mine').set(as(sales)).expect(200)).body;
      expect(mine[0].id).toBe(res.body.id);
      const dash = (await http().get('/api/v1/dashboards/sales').set(as(sales)).expect(200)).body;
      expect(dash.visits.map((v: { id: string }) => v.id)).toContain(res.body.id);
      const master = (await http().get('/api/v1/dashboards/master').set(as(admin)).expect(200)).body;
      expect(master.visits.map((v: { id: string }) => v.id)).toContain(res.body.id);

      await http().post('/api/v1/check-ins').set(as(sales)).send({ latitude: 200, longitude: 76.9 }).expect(400);
      await http().post('/api/v1/check-ins').set(as(sales)).send({ longitude: 76.9 }).expect(400);
      // Not one of Suresh's leads -> 404; telecallers can't check in at all.
      const other = await taraLead('E2E Flow Not Mine', '9000084007');
      await http().post('/api/v1/check-ins').set(as(sales)).send({ latitude: 11, longitude: 77, leadId: other, note: 'E2E x' }).expect(404);
      await http().post('/api/v1/check-ins').set(as(tara)).send({ latitude: 11, longitude: 77 }).expect(403);
    });

    it("the owner's overview (CEO dashboard) adds up and moves with new leads and calls", async () => {
      const db = await prisma();
      const get = async () => (await http().get('/api/v1/dashboards/master').set(as(admin)).expect(200)).body;
      const before = await get();
      const o = before.overview;
      // Shapes and internal consistency.
      expect(o.leadFlow.daily).toHaveLength(14);
      expect(o.pipeline.stages.map((s: { key: string }) => s.key)).toEqual(['NEW', 'CONTACTED', 'QUALIFIED', 'QUOTED']);
      expect(o.pipeline.active).toBe(o.pipeline.stages.reduce((n: number, s: { leads: number }) => n + s.leads, 0));
      expect(o.pipeline.active).toBe(await db.lead.count({ where: { status: { in: ['NEW', 'CONTACTED', 'QUALIFIED', 'QUOTED'] } } }));
      expect(o.leadFlow.thisWeek).toBe(o.leadFlow.bySource.reduce((n: number, s: { thisWeek: number }) => n + s.thisWeek, 0));
      expect(o.leadFlow.daily.at(-1).leads).toBe(o.leadFlow.today);
      expect(Number(o.revenue.monthToDate)).toBeCloseTo(Number(before.team.revenueMonth), 2);
      expect(o.activity.followUpCompliance === null || (o.activity.followUpCompliance >= 0 && o.activity.followUpCompliance <= 1)).toBe(true);

      // A new lead today and a call on it move the right numbers.
      const id = await taraLead('E2E Flow Overview', '9000084020');
      await http().post(`/api/v1/leads/${id}/calls`).set(as(tara)).send({ outcome: 'NO_ANSWER', nextCallbackAt: inHours(2) }).expect(201);
      const after = (await get()).overview;
      expect(after.leadFlow.today).toBe(o.leadFlow.today + 1);
      expect(after.leadFlow.thisWeek).toBe(o.leadFlow.thisWeek + 1);
      expect(after.leadFlow.daily.at(-1).leads).toBe(o.leadFlow.daily.at(-1).leads + 1);
      const meta = (x: typeof o) => x.leadFlow.bySource.find((r: { source: string }) => r.source === 'META')?.thisWeek ?? 0;
      expect(meta(after)).toBe(meta(o) + 1);
      expect(after.activity.callsToday).toBe(o.activity.callsToday + 1);
      expect(after.activity.leadsWorkedToday).toBe(o.activity.leadsWorkedToday + 1);
      expect(after.pipeline.stages.find((s: { key: string }) => s.key === 'CONTACTED').leads).toBe(
        o.pipeline.stages.find((s: { key: string }) => s.key === 'CONTACTED').leads + 1,
      );
      // Only admin (leads.read_all + leads.assign) gets it.
      await http().get('/api/v1/dashboards/master').set(as(sales)).expect(403);
    });

    it('dashboards are role-scoped; the master scorecards count the calls just logged', async () => {
      await http().get('/api/v1/dashboards/master').set(as(tara)).expect(403);
      await http().get('/api/v1/dashboards/master').set(as(sales)).expect(403);
      const before = (await http().get('/api/v1/dashboards/master').set(as(admin)).expect(200)).body;
      expect(before.telecallers.map((t: { fullName: string }) => t.fullName).sort()).toEqual(['Arjun Telecaller', 'Kavya Telecaller', 'Tara Telecaller']);
      expect(before.sales.map((t: { fullName: string }) => t.fullName).sort()).toEqual(['Priya Sales', 'Suresh Sales']);

      const id = await taraLead('E2E Flow Score', '9000084008');
      const notCalledBefore = before.telecallers.find((t: { fullName: string }) => t.fullName === 'Tara Telecaller');
      let after = (await http().get('/api/v1/dashboards/master').set(as(admin)).expect(200)).body;
      let row = after.telecallers.find((t: { fullName: string }) => t.fullName === 'Tara Telecaller');
      expect(row.notCalled).toBe(notCalledBefore.notCalled + 1);
      expect(after.flags.some((f: { person: string; message: string }) => f.person === 'Tara Telecaller' && /not called/.test(f.message))).toBe(true);

      await http().post(`/api/v1/leads/${id}/calls`).set(as(tara)).send({ outcome: 'NO_ANSWER', nextCallbackAt: inHours(1) }).expect(201);
      after = (await http().get('/api/v1/dashboards/master').set(as(admin)).expect(200)).body;
      row = after.telecallers.find((t: { fullName: string }) => t.fullName === 'Tara Telecaller');
      expect(row.callsToday).toBe(notCalledBefore.callsToday + 1);
      expect(row.notCalled).toBe(notCalledBefore.notCalled);
    });
  });

  describe('WhatsApp quick-contact: templates, wa.me link, activity log', () => {
    let admin: string;
    let tara: string;
    let kavya: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const leadIds: string[] = [];

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    async function taraLead(name: string, phone: string, extra: Record<string, unknown> = {}) {
      const taraUser = await (await prisma()).user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const res = await http().post('/api/v1/leads').set(as(admin)).send({ name, phone, source: 'META', assignedToId: taraUser.id, ...extra }).expect(201);
      leadIds.push(res.body.id);
      return res.body.id as string;
    }

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
      kavya = (await login('telecaller2@precon.local')).body.accessToken;
    });
    afterAll(async () => {
      const db = await prisma();
      await db.lead.deleteMany({ where: { id: { in: leadIds } } });
      await db.messageTemplate.deleteMany({ where: { name: { startsWith: 'E2E' } } });
    });

    it('everyone with leads sees the active templates; only admins manage them', async () => {
      const list = (await http().get('/api/v1/message-templates').set(as(tara)).expect(200)).body;
      // The starters, in order (admins may have added their own around them).
      const starters = list.map((t: { name: string }) => t.name).filter((n: string) => ['Intro message', 'Follow-up message', 'Quotation message'].includes(n));
      expect(starters).toEqual(['Intro message', 'Follow-up message', 'Quotation message']);
      expect(list.every((t: { isActive: boolean }) => t.isActive)).toBe(true);
      await http().get('/api/v1/message-templates?all=true').set(as(tara)).expect(403);
      await http().post('/api/v1/message-templates').set(as(tara)).send({ name: 'E2E Nope', body: 'Hello there' }).expect(403);
      const placeholders = (await http().get('/api/v1/message-templates/placeholders').set(as(tara)).expect(200)).body;
      expect(placeholders.map((p: { key: string }) => p.key)).toContain('{name}');
    });

    it('fills the template from the lead, adds 91 to the number, logs it on the lead', async () => {
      const id = await taraLead('E2E Wa Ravi Kumar', '98765 01234', { city: 'Erode', productInterest: 'SUMP', sumpSizeLitres: 10000 });
      const tpl = (await http().post('/api/v1/message-templates').set(as(admin))
        .send({ name: 'E2E Quote', body: 'Hi {first_name}, {my_name} from {company}: your {product} for {city}. {Name}', sortOrder: 9 }).expect(201)).body;
      await http().post('/api/v1/message-templates').set(as(admin)).send({ name: 'E2E Quote', body: 'Duplicate name' }).expect(409);

      const res = await http().post(`/api/v1/leads/${id}/whatsapp`).set(as(tara)).send({ templateId: tpl.id }).expect(201);
      expect(res.body.phone).toBe('919876501234');
      expect(res.body.message).toBe('Hi E2E, Tara Telecaller from Precon: your Sump · 10,000 L for Erode. E2E Wa Ravi Kumar');
      expect(res.body.url).toBe(`https://wa.me/919876501234?text=${encodeURIComponent(res.body.message)}`);

      // Without a template: just opens the chat.
      const blank = await http().post(`/api/v1/leads/${id}/whatsapp`).set(as(tara)).send({}).expect(201);
      expect(blank.body.url).toBe('https://wa.me/919876501234');

      const log = (await http().get(`/api/v1/leads/${id}/messages`).set(as(tara)).expect(200)).body;
      expect(log).toHaveLength(2);
      expect(log[1]).toMatchObject({ type: 'WHATSAPP', templateName: 'E2E Quote', user: { fullName: 'Tara Telecaller' } });

      // Deleting the template keeps the history readable; switched-off templates can't be used.
      await http().delete(`/api/v1/message-templates/${tpl.id}`).set(as(admin)).expect(204);
      const after = (await http().get(`/api/v1/leads/${id}/messages`).set(as(tara)).expect(200)).body;
      expect(after[1].templateName).toBe('E2E Quote');
      const off = (await http().post('/api/v1/message-templates').set(as(admin)).send({ name: 'E2E Off', body: 'Hello {name}', isActive: false }).expect(201)).body;
      await http().post(`/api/v1/leads/${id}/whatsapp`).set(as(tara)).send({ templateId: off.id }).expect(400);
      expect((await http().get('/api/v1/message-templates?all=true').set(as(admin)).expect(200)).body.map((t: { name: string }) => t.name)).toContain('E2E Off');
    });

    it('admin creates, edits, switches off and deletes templates; the picker shows active ones in order; others cannot manage', async () => {
      const sales = (await login('sales@precon.local')).body.accessToken;
      const picker = async () => (await http().get('/api/v1/message-templates').set(as(tara)).expect(200)).body.map((t: { name: string }) => t.name);

      // Create: name and a real body are required.
      await http().post('/api/v1/message-templates').set(as(admin)).send({ name: 'E2E Visit', body: '   ' }).expect(400);
      const noName = await http().post('/api/v1/message-templates').set(as(admin)).send({ name: ' ', body: 'Hello {name}' }).expect(400);
      expect(noName.body.message.join(' ')).toMatch(/Give the template a name/);
      const created = (await http().post('/api/v1/message-templates').set(as(admin))
        .send({ name: '  E2E Visit  ', body: '  Hi {first_name}, {my_name} will visit {city} tomorrow.  ', sortOrder: 0 }).expect(201)).body;
      expect(created).toMatchObject({ name: 'E2E Visit', body: 'Hi {first_name}, {my_name} will visit {city} tomorrow.', isActive: true });
      // Order: sortOrder, then name. Sort 0 comes before the starters (1, 2, 3).
      let names = await picker();
      expect(names.indexOf('E2E Visit')).toBeLessThan(names.indexOf('Intro message'));

      // Edit (also works on a seeded starter): rename, new body, move down the list.
      const edited = (await http().patch(`/api/v1/message-templates/${created.id}`).set(as(admin))
        .send({ name: 'E2E Visit confirm', body: 'Hi {name}, confirming the site visit in {city}.', sortOrder: 50 }).expect(200)).body;
      expect(edited).toMatchObject({ name: 'E2E Visit confirm', body: 'Hi {name}, confirming the site visit in {city}.', sortOrder: 50 });
      names = await picker();
      expect(names.indexOf('E2E Visit confirm')).toBeGreaterThan(names.indexOf('Quotation message'));
      await http().patch(`/api/v1/message-templates/${created.id}`).set(as(admin)).send({ body: 'x' }).expect(400);
      await http().patch(`/api/v1/message-templates/${created.id}`).set(as(admin)).send({ name: 'Intro message' }).expect(409);

      // Switch off: hidden from the picker, still listed for admin.
      await http().patch(`/api/v1/message-templates/${created.id}`).set(as(admin)).send({ isActive: false }).expect(200);
      expect(await picker()).not.toContain('E2E Visit confirm');
      const all = (await http().get('/api/v1/message-templates?all=true').set(as(admin)).expect(200)).body;
      expect(all.find((t: { id: string }) => t.id === created.id).isActive).toBe(false);

      // Telecallers and sales can use templates but not manage them.
      for (const token of [tara, sales]) {
        await http().post('/api/v1/message-templates').set(as(token)).send({ name: 'E2E Nope', body: 'Hello there' }).expect(403);
        await http().patch(`/api/v1/message-templates/${created.id}`).set(as(token)).send({ isActive: true }).expect(403);
        await http().delete(`/api/v1/message-templates/${created.id}`).set(as(token)).expect(403);
      }

      // Delete.
      await http().delete(`/api/v1/message-templates/${created.id}`).set(as(admin)).expect(204);
      await http().delete(`/api/v1/message-templates/${created.id}`).set(as(admin)).expect(404);
      expect((await http().get('/api/v1/message-templates?all=true').set(as(admin)).expect(200)).body.map((t: { id: string }) => t.id)).not.toContain(created.id);
      expect(await picker()).not.toContain('E2E Visit confirm');
    });

    it("refuses other people's leads and numbers WhatsApp can't use", async () => {
      const id = await taraLead('E2E Wa Scope', '9876501235');
      await http().post(`/api/v1/leads/${id}/whatsapp`).set(as(kavya)).send({}).expect(404);
      await http().get(`/api/v1/leads/${id}/messages`).set(as(kavya)).expect(404);
      const landline = await taraLead('E2E Wa Landline', '0422 2345678');
      const res = await http().post(`/api/v1/leads/${landline}/whatsapp`).set(as(tara)).send({}).expect(400);
      expect(res.body.message).toMatch(/WhatsApp/);
    });
  });

  describe('Reports: date ranges, role scope, CSV / Excel export', () => {
    let admin: string;
    let tara: string;
    let kavya: string;
    let sales: string;
    let supervisor: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const range = '?from=2026-01-01&to=2028-12-31'; // within the 3-year limit
    const leadIds: string[] = [];

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
      kavya = (await login('telecaller2@precon.local')).body.accessToken;
      sales = (await login('sales@precon.local')).body.accessToken;
      supervisor = (await login('supervisor@precon.local')).body.accessToken;
    });
    afterAll(async () => {
      await (await prisma()).lead.deleteMany({ where: { id: { in: leadIds } } });
    });

    it('admin sees every report for everyone; telecallers get no revenue; others no reports at all', async () => {
      const mine = (await http().get('/api/v1/reports').set(as(admin)).expect(200)).body;
      expect(mine.map((r: { key: string }) => r.key)).toEqual(['leads-by-source', 'telecallers', 'pipeline', 'revenue', 'follow-ups']);
      expect(mine.every((r: { scope: string }) => r.scope === 'all')).toBe(true);
      const tc = (await http().get('/api/v1/reports').set(as(tara)).expect(200)).body;
      expect(tc.map((r: { key: string }) => r.key)).not.toContain('revenue');
      expect(tc[0].scope).toBe('own');
      await http().get(`/api/v1/reports/revenue${range}`).set(as(tara)).expect(403);
      await http().get('/api/v1/reports').set(as(supervisor)).expect(403);
      await http().get('/api/v1/reports/nope').set(as(admin)).expect(404);
      await http().get('/api/v1/reports/pipeline?from=2026-10-10&to=2026-10-01').set(as(admin)).expect(400);
      await http().get('/api/v1/reports/pipeline?from=2026-13-40').set(as(admin)).expect(400);
      await http().get('/api/v1/reports/pipeline?from=2020-01-01&to=2026-01-01').set(as(admin)).expect(400); // over 3 years
    });

    it('a salesperson only sees their own revenue and follow-ups; admin sees both salespeople', async () => {
      const all = (await http().get(`/api/v1/reports/revenue${range}`).set(as(admin)).expect(200)).body;
      expect(all.rows.map((r: { salesperson: string }) => r.salesperson).sort()).toEqual(['Priya Sales', 'Suresh Sales']);
      const totalRevenue = all.rows.reduce((n: number, r: { revenue: string }) => n + Number(r.revenue), 0);
      expect(Number(all.totals.revenue)).toBeCloseTo(totalRevenue, 2);

      const own = (await http().get(`/api/v1/reports/revenue${range}`).set(as(sales)).expect(200)).body;
      expect(own.scope).toBe('own');
      expect(own.rows.map((r: { salesperson: string }) => r.salesperson)).toEqual(['Suresh Sales']);
      expect(own.rows[0].revenue).toBe(all.rows.find((r: { salesperson: string }) => r.salesperson === 'Suresh Sales').revenue);

      const fu = (await http().get(`/api/v1/reports/follow-ups${range}`).set(as(sales)).expect(200)).body;
      expect(fu.rows.map((r: { person: string }) => r.person)).toEqual(['Suresh Sales']);
      const tel = (await http().get(`/api/v1/reports/telecallers${range}`).set(as(sales)).expect(200)).body;
      expect(tel.rows.map((r: { telecaller: string }) => r.telecaller)).toEqual(['Suresh Sales']);
      const allTel = (await http().get(`/api/v1/reports/telecallers${range}`).set(as(admin)).expect(200)).body;
      expect(allTel.rows.map((r: { telecaller: string }) => r.telecaller)).toEqual(['Arjun Telecaller', 'Kavya Telecaller', 'Tara Telecaller']);
    });

    it("telecallers' lead reports count only their own leads", async () => {
      const before = (await http().get(`/api/v1/reports/pipeline${range}`).set(as(tara)).expect(200)).body;
      const kavyaBefore = (await http().get(`/api/v1/reports/pipeline${range}`).set(as(kavya)).expect(200)).body;
      const taraUser = await (await prisma()).user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const res = await http().post('/api/v1/leads').set(as(admin)).send({ name: 'E2E Report Lead', phone: '9000085001', source: 'REFERRAL', assignedToId: taraUser.id }).expect(201);
      leadIds.push(res.body.id);
      const after = (await http().get(`/api/v1/reports/pipeline${range}`).set(as(tara)).expect(200)).body;
      expect(after.totals.leads).toBe(before.totals.leads + 1);
      expect(after.rows.reduce((n: number, r: { leads: number }) => n + r.leads, 0)).toBe(after.totals.leads);
      expect((await http().get(`/api/v1/reports/pipeline${range}`).set(as(kavya)).expect(200)).body.totals.leads).toBe(kavyaBefore.totals.leads);
      const bySource = (await http().get(`/api/v1/reports/leads-by-source${range}`).set(as(tara)).expect(200)).body;
      expect(bySource.rows.find((r: { source: string }) => r.source === 'Referral').leads).toBeGreaterThanOrEqual(1);
    });

    it('exports to CSV and Excel with the same numbers', async () => {
      const json = (await http().get(`/api/v1/reports/leads-by-source${range}`).set(as(admin)).expect(200)).body;
      const csv = await http().get(`/api/v1/reports/leads-by-source${range}&format=csv`).set(as(admin)).expect(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.headers['content-disposition']).toMatch(/precon-leads-by-source-2026-01-01-to-2028-12-31\.csv/);
      const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
      expect(lines[0]).toBe('Source,Leads,Qualified,Won,Lost,Qualified rate (%),Win rate (%)');
      expect(lines).toHaveLength(json.rows.length + 2); // header + rows + total
      expect(lines.at(-1)).toMatch(new RegExp(`^Total,${json.totals.leads},`));

      const xlsx = await http().get(`/api/v1/reports/revenue${range}&format=xlsx`).set(as(admin)).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsx.body);
      const ws = wb.worksheets[0];
      expect(ws.getCell('A1').value).toBe('Revenue by salesperson');
      expect(ws.getRow(4).values).toEqual([undefined, 'Salesperson', 'Orders', 'Revenue', 'Average order', 'Leads won']);
      expect(ws.getColumn(3).numFmt).toMatch(/#,##0\.00/);

      // A salesperson's export is their own data only.
      const ownCsv = await http().get(`/api/v1/reports/revenue${range}&format=csv`).set(as(sales)).expect(200);
      expect(ownCsv.text).toMatch(/Suresh Sales/);
      expect(ownCsv.text).not.toMatch(/Priya Sales/);
    });
  });

  describe('Notifications: bell, reminders, mark as read', () => {
    let admin: string;
    let tara: string;
    let kavya: string;
    let sales: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const leadIds: string[] = [];
    const bell = async (token: string) => (await http().get('/api/v1/notifications').set(as(token)).expect(200)).body;

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
      kavya = (await login('telecaller2@precon.local')).body.accessToken;
      sales = (await login('sales@precon.local')).body.accessToken;
    });
    afterAll(async () => {
      await (await prisma()).lead.deleteMany({ where: { id: { in: leadIds } } });
    });

    it('a lead assigned to you shows in your bell (not the assigner’s); mark one / all read', async () => {
      const db = await prisma();
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const before = await bell(tara);
      const adminBefore = await bell(admin);
      const res = await http().post('/api/v1/leads').set(as(admin)).send({ name: 'E2E Bell Lead', phone: '9000086001', source: 'META', assignedToId: taraUser.id }).expect(201);
      leadIds.push(res.body.id);

      const after = await bell(tara);
      expect(after.unread).toBe(before.unread + 1);
      expect(after.updates[0]).toMatchObject({ type: 'LEAD_ASSIGNED', title: 'New lead: E2E Bell Lead', readAt: null, lead: { id: res.body.id } });
      expect(after.updates[0].body).toMatch(/Assigned by Asha Admin/);
      expect((await bell(admin)).updates.length).toBe(adminBefore.updates.length);

      // Only the owner can mark it read.
      await http().post(`/api/v1/notifications/${after.updates[0].id}/read`).set(as(kavya)).expect(404);
      await http().post(`/api/v1/notifications/${after.updates[0].id}/read`).set(as(tara)).expect(200);
      expect((await bell(tara)).unread).toBe(before.unread);
      await http().post('/api/v1/notifications/read-all').set(as(tara)).expect(200);
      expect((await bell(tara)).unread).toBe(0);
    });

    it('due and overdue callbacks become reminders once, and clear when the call is logged', async () => {
      const db = await prisma();
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const res = await http().post('/api/v1/leads').set(as(admin)).send({ name: 'E2E Bell Callback', phone: '9000086002', source: 'META', assignedToId: taraUser.id }).expect(201);
      leadIds.push(res.body.id);
      await db.followUp.create({ data: { leadId: res.body.id, scheduledAt: new Date(Date.now() - 3_600_000), note: 'E2E call back', createdById: taraUser.id } });

      let feed = await bell(tara);
      const reminder = feed.reminders.find((r: { lead: { id: string } }) => r.lead.id === res.body.id);
      expect(reminder).toMatchObject({ type: 'FOLLOW_UP_DUE', overdue: true, title: 'Call E2E Bell Callback', body: 'E2E call back' });
      feed = await bell(tara); // checking again doesn't duplicate it
      expect(feed.reminders.filter((r: { lead: { id: string } }) => r.lead.id === res.body.id)).toHaveLength(1);
      const summary = (await http().get('/api/v1/notifications/summary').set(as(tara)).expect(200)).body;
      expect(summary.overdue.map((f: { lead: { id: string } }) => f.lead.id)).toContain(res.body.id);

      const unread = feed.unread;
      await http().post(`/api/v1/leads/${res.body.id}/calls`).set(as(tara)).send({ outcome: 'NO_ANSWER' }).expect(201);
      feed = await bell(tara);
      expect(feed.reminders.find((r: { lead: { id: string } }) => r.lead.id === res.body.id)).toBeUndefined();
      expect(feed.unread).toBe(unread - 1);
    });

    it('a qualified lead handed to sales notifies the salesperson; round-robin leads notify the telecaller', async () => {
      const db = await prisma();
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const suresh = await db.user.findUniqueOrThrow({ where: { email: 'sales@precon.local' } });
      const res = await http().post('/api/v1/leads').set(as(admin)).send({ name: 'E2E Bell Handover', phone: '9000086003', source: 'META', assignedToId: taraUser.id }).expect(201);
      leadIds.push(res.body.id);
      await http().post(`/api/v1/leads/${res.body.id}/qualify`).set(as(tara)).send({ productInterest: 'SUMP', salesUserId: suresh.id }).expect(200);
      const feed = await bell(sales);
      expect(feed.updates[0]).toMatchObject({ type: 'LEAD_HANDED_OVER', title: 'Qualified lead from Tara Telecaller: E2E Bell Handover', readAt: null });
      expect((await http().get('/api/v1/notifications/summary').set(as(sales)).expect(200)).body.handedToday).toBeGreaterThanOrEqual(1);

      // An import shared round-robin notifies whoever got each lead.
      const csv = 'name,phone\nE2E Bell Import,9000086004\n';
      const imported = await http().post('/api/v1/leads/import').set(as(admin)).attach('file', Buffer.from(csv), 'e2e-bell.csv').expect(200);
      leadIds.push(imported.body.createdRows[0].leadId);
      const owner = await db.lead.findUniqueOrThrow({ where: { id: imported.body.createdRows[0].leadId }, select: { assignedToId: true } });
      const note = await db.notification.findFirstOrThrow({ where: { leadId: imported.body.createdRows[0].leadId } });
      expect(note).toMatchObject({ userId: owner.assignedToId, type: 'LEAD_ASSIGNED' });
      expect(note.body).toMatch(/^Round-robin · Import: e2e-bell\.csv/);
    });
  });

  describe('Product switch: operations modules behind OPERATIONS_ENABLED', () => {
    let admin: string;
    let sales: string;
    let tara: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    // One representative route per hidden module, each readable by admin.
    const OPERATIONS_ROUTES = [
      '/api/v1/sales-orders',
      '/api/v1/finance/overdue-balances',
      '/api/v1/vendors',
      '/api/v1/stock',
      '/api/v1/installations',
      '/api/v1/service-jobs',
      '/api/v1/leave/mine',
      '/api/v1/holidays',
      '/api/v1/allowances',
      '/api/v1/lop/summary?month=2026-10',
      '/api/v1/hr/employees',
    ];
    const CRM_ROUTES = [
      '/api/v1/leads',
      '/api/v1/follow-ups',
      '/api/v1/dashboards/master',
      '/api/v1/reports',
      '/api/v1/message-templates',
      '/api/v1/notifications',
      '/api/v1/lead-assignment',
      '/api/v1/site-visits',
    ];

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      sales = (await login('sales@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
    });
    afterAll(() => {
      process.env.OPERATIONS_ENABLED = 'true';
    });

    it('when OFF (the default): operations routes answer 404 for everyone, admin included; the CRM works', async () => {
      delete process.env.OPERATIONS_ENABLED; // unset = off
      expect((await http().get('/api/v1/config').expect(200)).body).toEqual({ operationsEnabled: false });
      for (const path of OPERATIONS_ROUTES) {
        const res = await http().get(path).set(as(admin));
        expect({ path, status: res.status }).toEqual({ path, status: 404 });
        expect(res.body.message).toMatch(/switched off/);
      }
      await http().get('/api/v1/sales-orders').set(as(sales)).expect(404);
      await http().get('/api/v1/leave/mine').set(as(tara)).expect(404);
      for (const path of CRM_ROUTES) {
        const res = await http().get(path).set(as(admin));
        expect({ path, status: res.status }).toEqual({ path, status: 200 });
      }
      await http().get('/api/v1/dashboards/telecaller').set(as(tara)).expect(200);
      await http().get('/api/v1/dashboards/sales').set(as(sales)).expect(200);
      // Unknown or "false" values also mean off.
      process.env.OPERATIONS_ENABLED = 'false';
      await http().get('/api/v1/stock').set(as(admin)).expect(404);
    });

    it('when ON: the same routes are available again, with the usual permissions', async () => {
      process.env.OPERATIONS_ENABLED = 'true';
      expect((await http().get('/api/v1/config').expect(200)).body).toEqual({ operationsEnabled: true });
      for (const path of OPERATIONS_ROUTES) {
        const res = await http().get(path).set(as(admin));
        expect({ path, status: res.status }).toEqual({ path, status: 200 });
      }
      // Permissions apply as before: a telecaller still can't open finance.
      await http().get('/api/v1/finance/overdue-balances').set(as(tara)).expect(403);
    });
  });

  describe('Handover & accountability: who sees what, both edit, site visits on leads, admin history', () => {
    let admin: string;
    let tara: string;
    let kavya: string;
    let suresh: string;
    let priya: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const leadIds: string[] = [];
    let leadId = '';
    const ids: Record<string, string> = {};

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
      kavya = (await login('telecaller2@precon.local')).body.accessToken;
      suresh = (await login('sales@precon.local')).body.accessToken;
      priya = (await login('sales2@precon.local')).body.accessToken;
      const db = await prisma();
      for (const [k, email] of Object.entries({ tara: 'telecaller@precon.local', suresh: 'sales@precon.local', priya: 'sales2@precon.local', kavya: 'telecaller2@precon.local' })) {
        ids[k] = (await db.user.findUniqueOrThrow({ where: { email } })).id;
      }
      // A lead the round-robin gave Tara (so she is its telecaller).
      const res = await http().post('/api/v1/leads/import').set(as(admin))
        .attach('file', Buffer.from('name,phone,assigned salesperson\nE2E Handover Lead,9000087001,telecaller@precon.local\n'), 'e2e-handover.csv').expect(200);
      leadId = res.body.createdRows[0].leadId;
      leadIds.push(leadId);
    });
    afterAll(async () => {
      const db = await prisma();
      await db.siteVisit.deleteMany({ where: { leadId: { in: leadIds } } });
      await db.lead.deleteMany({ where: { id: { in: leadIds } } });
    });

    it('a salesperson sees only the leads assigned to them; admin sees all', async () => {
      const list = (await http().get('/api/v1/leads?pageSize=100').set(as(suresh)).expect(200)).body;
      expect(list.items.length).toBeGreaterThan(0);
      expect(list.items.every((l: { assignedTo: { id: string } | null }) => l.assignedTo?.id === ids.suresh)).toBe(true);
      // Tara's (not yet handed) lead, Priya's leads and unassigned leads are hidden from Suresh.
      await http().get(`/api/v1/leads/${leadId}`).set(as(suresh)).expect(404);
      const db = await prisma();
      const priyas = await db.lead.findFirstOrThrow({ where: { assignedToId: ids.priya } });
      await http().get(`/api/v1/leads/${priyas.id}`).set(as(suresh)).expect(404);
      const unassigned = await db.lead.findFirst({ where: { assignedToId: null } });
      if (unassigned) await http().get(`/api/v1/leads/${unassigned.id}`).set(as(suresh)).expect(404);
      const all = (await http().get('/api/v1/leads?pageSize=1').set(as(admin)).expect(200)).body;
      expect(all.total).toBeGreaterThan(list.total);
      const dash = (await http().get('/api/v1/dashboards/sales').set(as(suresh)).expect(200)).body;
      expect(dash.open.every((l: { id: string }) => list.items.some((m: { id: string }) => m.id === l.id))).toBe(true);
    });

    it('after handover both the telecaller and the salesperson can view and edit; others cannot', async () => {
      await http().post(`/api/v1/leads/${leadId}/calls`).set(as(tara)).send({ outcome: 'INTERESTED' }).expect(201);
      await http().post(`/api/v1/leads/${leadId}/qualify`).set(as(tara))
        .send({ productInterest: 'SUMP', sumpSizeLitres: 8000, city: 'Erode', salesUserId: ids.suresh, salesFollowUpAt: new Date(Date.now() + 86_400_000).toISOString() }).expect(200);

      // Both see it; another telecaller doesn't.
      expect((await http().get(`/api/v1/leads/${leadId}`).set(as(suresh)).expect(200)).body.assignedTo.id).toBe(ids.suresh);
      const asTara = (await http().get(`/api/v1/leads/${leadId}`).set(as(tara)).expect(200)).body;
      expect(asTara).toMatchObject({ telecaller: { id: ids.tara }, qualifiedBy: { id: ids.tara } });
      await http().get(`/api/v1/leads/${leadId}`).set(as(kavya)).expect(404);
      expect((await http().get('/api/v1/leads?pageSize=100').set(as(tara)).expect(200)).body.items.map((l: { id: string }) => l.id)).toContain(leadId);

      // Salesperson moves it to Quoted and edits notes -> the telecaller sees it.
      await http().patch(`/api/v1/leads/${leadId}`).set(as(suresh)).send({ status: 'QUOTED', notes: 'E2E quote sent: 2 x 8,000 L' }).expect(200);
      expect((await http().get(`/api/v1/leads/${leadId}`).set(as(tara)).expect(200)).body).toMatchObject({ status: 'QUOTED', notes: 'E2E quote sent: 2 x 8,000 L' });
      // Telecaller edits notes and adds a follow-up -> the salesperson sees it.
      await http().patch(`/api/v1/leads/${leadId}`).set(as(tara)).send({ notes: 'E2E quote sent: 2 x 8,000 L. Customer asked for a discount.' }).expect(200);
      await http().post(`/api/v1/leads/${leadId}/follow-ups`).set(as(tara)).send({ scheduledAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), note: 'E2E check discount' }).expect(201);
      const asSuresh = (await http().get(`/api/v1/leads/${leadId}`).set(as(suresh)).expect(200)).body;
      expect(asSuresh.notes).toMatch(/discount/);
      expect(asSuresh.followUps.map((f: { note: string }) => f.note)).toContain('E2E check discount');
      // Still no phone/source changes for the telecaller.
      await http().patch(`/api/v1/leads/${leadId}`).set(as(tara)).send({ phone: '9000087999' }).expect(403);

      // A telecaller's call on a handed lead doesn't tick off the salesperson's follow-ups.
      const openBefore = await (await prisma()).followUp.count({ where: { leadId, completedAt: null } });
      await http().post(`/api/v1/leads/${leadId}/calls`).set(as(tara)).send({ outcome: 'CALL_BACK', note: 'E2E courtesy call' }).expect(201);
      expect(await (await prisma()).followUp.count({ where: { leadId, completedAt: null } })).toBe(openBefore);
    });

    it('only an admin can change the salesperson afterwards', async () => {
      // Reassigning is admin-only: the telecaller who handed it over, salespeople and other telecallers can't.
      await http().put(`/api/v1/leads/${leadId}/salesperson`).set(as(kavya)).send({ salesUserId: ids.priya }).expect(403);
      await http().put(`/api/v1/leads/${leadId}/salesperson`).set(as(suresh)).send({ salesUserId: ids.priya }).expect(403);
      await http().put(`/api/v1/leads/${leadId}/salesperson`).set(as(tara)).send({ salesUserId: ids.priya }).expect(403);
      await http().put(`/api/v1/leads/${leadId}/salesperson`).set(as(admin)).send({ salesUserId: ids.kavya }).expect(400);
      await http().put(`/api/v1/leads/${leadId}/salesperson`).set(as(admin)).send({ salesUserId: ids.suresh }).expect(400); // already his
      const res = await http().put(`/api/v1/leads/${leadId}/salesperson`).set(as(admin)).send({ salesUserId: ids.priya }).expect(200);
      expect(res.body.salesperson.id).toBe(ids.priya);
      await http().get(`/api/v1/leads/${leadId}`).set(as(suresh)).expect(404);
      await http().get(`/api/v1/leads/${leadId}`).set(as(priya)).expect(200);
      const note = await (await prisma()).notification.findFirst({ where: { userId: ids.priya, leadId, type: 'LEAD_ASSIGNED' } });
      expect(note).not.toBeNull();
      // Not yet handed over -> use Qualify instead.
      const fresh = await http().post('/api/v1/leads').set(as(admin)).send({ name: 'E2E Not Handed', phone: '9000087002', source: 'META', assignedToId: ids.tara }).expect(201);
      leadIds.push(fresh.body.id);
      await http().put(`/api/v1/leads/${fresh.body.id}/salesperson`).set(as(admin)).send({ salesUserId: ids.priya }).expect(400);
    });

    it("a site visit must be for one of the salesperson's own leads, and shows on that lead", async () => {
      const mine = (await http().get('/api/v1/check-ins/leads').set(as(priya)).expect(200)).body;
      expect(mine.map((l: { id: string }) => l.id)).toContain(leadId);
      const db = await prisma();
      const ownIds = (await db.lead.findMany({ where: { assignedToId: ids.priya, status: { not: 'LOST' } }, select: { id: true } })).map((l) => l.id);
      expect(mine.map((l: { id: string }) => l.id).sort()).toEqual(ownIds.sort());

      await http().post('/api/v1/check-ins').set(as(priya)).send({ latitude: 11.34, longitude: 77.72 }).expect(400); // no lead
      await http().post('/api/v1/check-ins').set(as(suresh)).send({ latitude: 11.34, longitude: 77.72, leadId }).expect(404); // not his
      const visit = (await http().post('/api/v1/check-ins').set(as(priya))
        .send({ latitude: 11.3421, longitude: 77.7172, accuracyMeters: 12, leadId, note: 'E2E measured the pit' }).expect(201)).body;
      expect(visit.lead.id).toBe(leadId);

      // On the lead for everyone connected to it.
      for (const token of [priya, tara, admin]) {
        const visits = (await http().get(`/api/v1/leads/${leadId}/visits`).set(as(token)).expect(200)).body;
        expect(visits.map((v: { id: string }) => v.id)).toContain(visit.id);
      }
      await http().get(`/api/v1/leads/${leadId}/visits`).set(as(suresh)).expect(404);
      // A salesperson's site-visit list holds only their own visits.
      const list = (await http().get('/api/v1/site-visits').set(as(suresh)).expect(200)).body;
      expect(list.every((v: { person: { id: string } }) => v.person.id === ids.suresh)).toBe(true);
      await http().get(`/api/v1/site-visits/${visit.id}`).set(as(suresh)).expect(404);

      // Admin sees every visit with its GPS reading, for the map; the visitor sees their own.
      const adminList = (await http().get('/api/v1/site-visits').set(as(admin)).expect(200)).body;
      expect(new Set(adminList.map((v: { person: { id: string } }) => v.person.id)).size).toBeGreaterThan(1);
      const listed = adminList.find((v: { id: string }) => v.id === visit.id);
      expect(listed).toMatchObject({ latitude: 11.3421, longitude: 77.7172, accuracyMeters: 12, notes: 'E2E measured the pit', person: { id: ids.priya }, lead: { id: leadId } });
      expect(typeof listed.checkedInAt).toBe('string');
      const one = (await http().get(`/api/v1/site-visits/${visit.id}`).set(as(admin)).expect(200)).body;
      expect(one).toMatchObject({ latitude: 11.3421, longitude: 77.7172, lead: { id: leadId } });
      await http().get(`/api/v1/site-visits/${visit.id}`).set(as(priya)).expect(200);
    });

    it('admin sees the full change history (who, what from -> to, when); telecaller and sales do not', async () => {
      const followUp = await (await prisma()).followUp.findFirstOrThrow({ where: { leadId, completedAt: null, note: 'E2E check discount' } });
      await http().post(`/api/v1/follow-ups/${followUp.id}/complete`).set(as(priya)).send({ outcome: 'CONNECTED' }).expect(200);
      const tpl = (await http().get('/api/v1/message-templates').set(as(priya)).expect(200)).body[0];
      await http().post(`/api/v1/leads/${leadId}/whatsapp`).set(as(priya)).send({ templateId: tpl.id }).expect(201);

      for (const token of [tara, priya, suresh]) await http().get(`/api/v1/leads/${leadId}/history`).set(as(token)).expect(403);
      const history = (await http().get(`/api/v1/leads/${leadId}/history`).set(as(admin)).expect(200)).body as {
        type: string; message: string; createdAt: string; user: { fullName: string }; changes: { field: string; from: string | null; to: string | null }[] | null;
      }[];
      const types = history.map((h) => h.type);
      for (const t of ['CREATED', 'ASSIGNED', 'CALL_LOGGED', 'HANDED_OVER', 'FOLLOW_UP_CREATED', 'STATUS_CHANGED', 'NOTES_EDITED', 'FOLLOW_UP_COMPLETED', 'SITE_VISIT', 'WHATSAPP']) {
        expect(types).toContain(t);
      }
      const byType = (t: string) => history.filter((h) => h.type === t);
      expect(byType('HANDED_OVER')[0]).toMatchObject({ user: { fullName: 'Tara Telecaller' }, message: 'Qualified and handed to Suresh Sales' });
      // Handing over records the change of owner and leaves the stage alone; stage changes record names, old -> new.
      expect(byType('HANDED_OVER')[0].changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'assignedTo', from: 'Tara Telecaller', to: 'Suresh Sales' })]));
      expect(byType('HANDED_OVER')[0].changes!.some((c) => c.field === 'stage')).toBe(false);
      expect(byType('STATUS_CHANGED')[0]).toMatchObject({ user: { fullName: 'Suresh Sales' }, message: 'Stage: Contacted → Quoted', changes: [{ field: 'stage', from: 'Contacted', to: 'Quoted' }] });
      const salespersonChange = byType('ASSIGNED').find((h) => h.message.startsWith('Reassigned by'));
      expect(salespersonChange).toMatchObject({ user: { fullName: 'Asha Admin' }, message: 'Reassigned by Asha Admin: Suresh Sales → Priya Sales', changes: [{ from: 'Suresh Sales', to: 'Priya Sales' }] });
      const notes = byType('NOTES_EDITED');
      expect(notes.map((n) => n.user.fullName).sort()).toEqual(['Suresh Sales', 'Tara Telecaller']);
      expect(notes.find((n) => n.user.fullName === 'Tara Telecaller')!.changes![0]).toMatchObject({ from: 'E2E quote sent: 2 x 8,000 L', to: expect.stringMatching(/discount/) });
      expect(byType('FOLLOW_UP_COMPLETED')[0]).toMatchObject({ user: { fullName: 'Priya Sales' } });
      expect(byType('SITE_VISIT')[0].message).toMatch(/GPS 11\.34210, 77\.71720, ±12 m.*E2E measured the pit/);
      // Newest first, every entry has who and when.
      const times = history.map((h) => h.createdAt);
      expect(times).toEqual([...times].sort().reverse());
      expect(history.every((h) => h.user.fullName && h.createdAt)).toBe(true);

      // Everyone else still gets just calls and WhatsApp messages, not the audit trail.
      const messages = (await http().get(`/api/v1/leads/${leadId}/messages`).set(as(tara)).expect(200)).body;
      expect(messages.every((m: { type: string }) => m.type === 'WHATSAPP')).toBe(true);
    });

    it("follow-up lists hold each person's own work: the salesperson's, not the telecaller's or another salesperson's", async () => {
      const pendingIds = async (token: string) =>
        (await http().get('/api/v1/follow-ups?state=pending').set(as(token)).expect(200)).body
          .filter((f: { lead: { id: string } }) => f.lead.id === leadId)
          .map((f: { id: string }) => f.id);
      const open = await (await prisma()).followUp.findMany({ where: { leadId, completedAt: null }, select: { id: true } });
      expect(open.length).toBeGreaterThan(0);
      expect((await pendingIds(priya)).sort()).toEqual(open.map((f) => f.id).sort()); // the lead is Priya's now
      expect(await pendingIds(tara)).toEqual([]); // handed over: not on Tara's own list...
      expect(await pendingIds(suresh)).toEqual([]); // ...nor on the previous salesperson's
      // ...but Tara still sees them on the lead itself.
      const asTara = (await http().get(`/api/v1/leads/${leadId}`).set(as(tara)).expect(200)).body;
      expect(asTara.followUps.filter((f: { completedAt: string | null }) => !f.completedAt).length).toBe(open.length);
    });

    it('admin can change the salesperson too; field edits and follow-up moves/reopens are in the history', async () => {
      // Admin moves the lead back to Suresh.
      await http().put(`/api/v1/leads/${leadId}/salesperson`).set(as(admin)).send({ salesUserId: ids.suresh }).expect(200);
      await http().get(`/api/v1/leads/${leadId}`).set(as(priya)).expect(404);
      await http().get(`/api/v1/leads/${leadId}`).set(as(suresh)).expect(200);

      // Telecaller edits a field; the salesperson moves one follow-up and reopens a done one.
      await http().patch(`/api/v1/leads/${leadId}`).set(as(tara)).send({ city: 'Salem' }).expect(200);
      const db = await prisma();
      const open = await db.followUp.findFirstOrThrow({ where: { leadId, completedAt: null }, orderBy: { scheduledAt: 'asc' } });
      const newTime = new Date(Date.now() + 3 * 86_400_000);
      await http().patch(`/api/v1/follow-ups/${open.id}`).set(as(suresh)).send({ scheduledAt: newTime.toISOString() }).expect(200);
      const done = await db.followUp.findFirstOrThrow({ where: { leadId, note: 'E2E check discount' } });
      await http().post(`/api/v1/follow-ups/${done.id}/reopen`).set(as(suresh)).expect(200);

      await http().get(`/api/v1/leads/${leadId}/history`).set(as(suresh)).expect(403);
      const history = (await http().get(`/api/v1/leads/${leadId}/history`).set(as(admin)).expect(200)).body as {
        type: string; message: string; user: { fullName: string }; changes: { field: string; from: string | null; to: string | null }[] | null;
      }[];
      const adminChange = history.find((h) => h.type === 'ASSIGNED' && h.user.fullName === 'Asha Admin' && h.message === 'Reassigned by Asha Admin: Priya Sales → Suresh Sales');
      expect(adminChange?.changes).toEqual([expect.objectContaining({ from: 'Priya Sales', to: 'Suresh Sales' })]);
      const field = history.find((h) => h.type === 'FIELD_CHANGED');
      expect(field).toMatchObject({ user: { fullName: 'Tara Telecaller' }, message: 'City: Erode → Salem' });
      expect(field?.changes).toEqual([expect.objectContaining({ field: 'city', from: 'Erode', to: 'Salem' })]);
      const moved = history.find((h) => h.type === 'FOLLOW_UP_RESCHEDULED');
      expect(moved?.user.fullName).toBe('Suresh Sales');
      expect(moved?.changes).toEqual([expect.objectContaining({ field: 'scheduledAt', from: open.scheduledAt.toISOString(), to: newTime.toISOString() })]);
      const reopened = history.find((h) => h.type === 'FOLLOW_UP_REOPENED');
      expect(reopened).toMatchObject({ user: { fullName: 'Suresh Sales' }, changes: [{ field: 'outcome', from: 'CONNECTED', to: null }] });
    });
  });

  describe('Date filters on Won and Follow-ups (narrow what each user can already see)', () => {
    let admin: string;
    let suresh: string;
    let priya: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const leadIds: string[] = [];
    const ids: Record<string, string> = {};
    const lead: Record<string, string> = {};

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      suresh = (await login('sales@precon.local')).body.accessToken;
      priya = (await login('sales2@precon.local')).body.accessToken;
      const db = await prisma();
      const adminId = (await db.user.findUniqueOrThrow({ where: { email: 'admin@precon.local' } })).id;
      ids.suresh = (await db.user.findUniqueOrThrow({ where: { email: 'sales@precon.local' } })).id;
      ids.priya = (await db.user.findUniqueOrThrow({ where: { email: 'sales2@precon.local' } })).id;
      // Won leads in 2025 (far from the demo data). Times are UTC; India is UTC+5:30.
      const won = [
        { key: 'sureshMar', name: 'E2E Won Suresh Mar 10', owner: ids.suresh, closedAt: '2025-03-10T06:00:00Z', source: 'META' },
        { key: 'sureshMarEnd', name: 'E2E Won Suresh Mar 31 late', owner: ids.suresh, closedAt: '2025-03-31T18:00:00Z', source: 'REFERRAL' }, // 23:30 IST, 31 Mar
        { key: 'sureshApr', name: 'E2E Won Suresh Apr 1 early', owner: ids.suresh, closedAt: '2025-03-31T18:40:00Z', source: 'META' }, // 00:10 IST, 1 Apr
        { key: 'priyaMar', name: 'E2E Won Priya Mar 20', owner: ids.priya, closedAt: '2025-03-20T06:00:00Z', source: 'META' },
      ] as const;
      for (const [i, w] of won.entries()) {
        const l = await db.lead.create({
          data: { name: w.name, phone: `90000880${10 + i}`, source: w.source, status: 'WON', closedAt: new Date(w.closedAt), assignedToId: w.owner, createdById: adminId },
        });
        lead[w.key] = l.id;
        leadIds.push(l.id);
      }
      // Follow-ups due in May 2031 on one lead each.
      const fu = [
        { lead: lead.sureshMar, at: '2031-05-05T04:30:00Z', note: 'E2E FU Suresh Mon' }, // Mon 5 May, 10:00 IST
        { lead: lead.sureshMar, at: '2031-05-11T17:00:00Z', note: 'E2E FU Suresh Sun late' }, // Sun 11 May, 22:30 IST
        { lead: lead.sureshMar, at: '2031-05-11T18:40:00Z', note: 'E2E FU Suresh next Mon' }, // Mon 12 May, 00:10 IST
        { lead: lead.priyaMar, at: '2031-05-06T04:30:00Z', note: 'E2E FU Priya Tue' },
      ];
      for (const f of fu) await db.followUp.create({ data: { leadId: f.lead, scheduledAt: new Date(f.at), note: f.note, createdById: adminId } });
    });
    afterAll(async () => {
      await (await prisma()).lead.deleteMany({ where: { id: { in: leadIds } } });
    });

    const won = async (token: string, q: string) => (await http().get(`/api/v1/leads?status=WON&pageSize=100&${q}`).set(as(token)).expect(200)).body;

    it('Won: a month range counts only that month (inclusive at both ends) and only the user’s own', async () => {
      const mine = await won(suresh, 'wonFrom=2025-03-01&wonTo=2025-03-31');
      expect(mine.items.map((l: { name: string }) => l.name)).toEqual(['E2E Won Suresh Mar 31 late', 'E2E Won Suresh Mar 10']); // newest win first
      expect(mine.total).toBe(2);
      // Admin sees Priya's too, still sorted by win date.
      const all = await won(admin, 'wonFrom=2025-03-01&wonTo=2025-03-31');
      expect(all.items.map((l: { name: string }) => l.name)).toEqual(['E2E Won Suresh Mar 31 late', 'E2E Won Priya Mar 20', 'E2E Won Suresh Mar 10']);
      expect(all.total).toBe(3);
      // 00:10 on 1 April (India time) belongs to April.
      const april = await won(admin, 'wonFrom=2025-04-01&wonTo=2025-04-30');
      expect(april.items.map((l: { name: string }) => l.name)).toEqual(['E2E Won Suresh Apr 1 early']);
      // A single day.
      expect((await won(admin, 'wonFrom=2025-03-31&wonTo=2025-03-31')).total).toBe(1);
      // Priya never sees Suresh's.
      expect((await won(priya, 'wonFrom=2025-03-01&wonTo=2025-04-30')).items.map((l: { name: string }) => l.name)).toEqual(['E2E Won Priya Mar 20']);
    });

    it('Won: the date filter combines with source, product, salesperson and search; bad ranges are refused', async () => {
      expect((await won(admin, 'wonFrom=2025-03-01&wonTo=2025-03-31&source=META')).total).toBe(2);
      expect((await won(admin, 'wonFrom=2025-03-01&wonTo=2025-03-31&assignedToId=' + ids.priya)).total).toBe(1);
      expect((await won(admin, 'wonFrom=2025-03-01&wonTo=2025-03-31&search=Mar%2031')).total).toBe(1);
      expect((await won(admin, 'wonFrom=2025-03-01&wonTo=2025-03-31&productInterest=MICROBES')).total).toBe(0);
      // Open-ended ranges work too.
      expect((await won(admin, 'wonFrom=2025-03-15&wonTo=2025-04-30')).total).toBe(3);
      const unfiltered = await won(admin, '');
      expect(unfiltered.total).toBeGreaterThanOrEqual(4);
      await http().get('/api/v1/leads?status=WON&wonFrom=2025-04-01&wonTo=2025-03-01').set(as(admin)).expect(400);
      await http().get('/api/v1/leads?status=WON&wonFrom=2025-13-01').set(as(admin)).expect(400);
    });

    it('Follow-ups: a week range (Mon-Sun, India time) on each tab, only the user’s own, combined with "only mine"', async () => {
      const notes = async (token: string, q: string) =>
        (await http().get(`/api/v1/follow-ups?${q}`).set(as(token)).expect(200)).body
          .map((f: { note: string }) => f.note)
          .filter((n: string) => n?.startsWith('E2E FU'));
      const week = 'fromDate=2031-05-05&toDate=2031-05-11';
      expect(await notes(suresh, `state=upcoming&${week}`)).toEqual(['E2E FU Suresh Mon', 'E2E FU Suresh Sun late']); // due-date order
      expect(await notes(admin, `state=upcoming&${week}`)).toEqual(['E2E FU Suresh Mon', 'E2E FU Priya Tue', 'E2E FU Suresh Sun late']);
      expect(await notes(priya, `state=upcoming&${week}`)).toEqual(['E2E FU Priya Tue']);
      expect(await notes(admin, `state=upcoming&${week}&assignedTo=me`)).toEqual([]);
      expect(await notes(suresh, 'state=upcoming&fromDate=2031-05-12&toDate=2031-05-18')).toEqual(['E2E FU Suresh next Mon']);
      expect(await notes(suresh, `state=overdue&${week}`)).toEqual([]);

      // Completing one moves it from Upcoming to Completed within the same range.
      const fu = await (await prisma()).followUp.findFirstOrThrow({ where: { note: 'E2E FU Suresh Mon' } });
      await http().post(`/api/v1/follow-ups/${fu.id}/complete`).set(as(suresh)).send({ outcome: 'CONNECTED' }).expect(200);
      expect(await notes(suresh, `state=upcoming&${week}`)).toEqual(['E2E FU Suresh Sun late']);
      expect(await notes(suresh, `state=completed&${week}`)).toEqual(['E2E FU Suresh Mon']);
      await http().get('/api/v1/follow-ups?fromDate=2031-05-11&toDate=2031-05-05').set(as(suresh)).expect(400);
    });
  });

  describe('Pipeline stages: admin-managed middle, protected New/Won/Lost, handover by identity', () => {
    let admin: string;
    let sales: string;
    let tara: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    type Stage = { id: string; key: string; name: string; kind: string; phase: string; isHandover: boolean; isActive: boolean; leads: number };
    const list = async (): Promise<Stage[]> => (await http().get('/api/v1/pipeline-stages').set(as(admin)).expect(200)).body;
    const leadIds: string[] = [];
    let original: Stage[] = [];
    const byName = (stages: Stage[], name: string) => stages.find((s) => s.name === name)!;

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    async function newLead(name: string, phone: string, assignee: 'tara' | 'suresh') {
      const db = await prisma();
      const id = (await db.user.findUniqueOrThrow({ where: { email: assignee === 'tara' ? 'telecaller@precon.local' : 'sales@precon.local' } })).id;
      const res = await http().post('/api/v1/leads').set(as(admin)).send({ name, phone, source: 'META', assignedToId: id }).expect(201);
      leadIds.push(res.body.id);
      return res.body.id as string;
    }

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      sales = (await login('sales@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
      original = await list();
    });
    afterAll(async () => {
      // Put everything back exactly as it was.
      const db = await prisma();
      await db.lead.deleteMany({ where: { id: { in: leadIds } } });
      const now = await list();
      for (const st of now.filter((x) => !original.some((o) => o.id === x.id))) await db.pipelineStage.delete({ where: { id: st.id } });
      for (const o of original.filter((x) => x.kind === 'MIDDLE')) {
        await http().patch(`/api/v1/pipeline-stages/${o.id}`).set(as(admin)).send({ name: o.name, isActive: o.isActive }).expect(200);
      }
      await http().put('/api/v1/pipeline-stages/order').set(as(admin)).send({ ids: original.filter((x) => x.kind === 'MIDDLE').map((x) => x.id) }).expect(200);
    });

    it('starts as New → Contacted → Qualified → Quoted → Won → Lost; only admins manage stages', async () => {
      const stages = original;
      expect(stages.map((x) => x.name)).toEqual(['New', 'Contacted', 'Qualified', 'Quoted', 'Won', 'Lost']);
      expect(stages.map((x) => x.kind)).toEqual(['ENTRY', 'MIDDLE', 'MIDDLE', 'MIDDLE', 'WON', 'LOST']);
      expect(stages.filter((x) => x.isHandover).map((x) => x.name)).toEqual(['Qualified']);
      expect(stages.map((x) => x.phase)).toEqual(['NEW', 'CONTACTED', 'QUALIFIED', 'QUOTED', 'WON', 'LOST']);
      await http().get('/api/v1/pipeline-stages').set(as(sales)).expect(200);
      await http().post('/api/v1/pipeline-stages').set(as(sales)).send({ name: 'E2E Nope' }).expect(403);
      await http().patch(`/api/v1/pipeline-stages/${byName(stages, 'Quoted').id}`).set(as(tara)).send({ name: 'X Y' }).expect(403);
    });

    it('protected stages and the handover stage cannot be renamed, moved out of place, switched off or deleted', async () => {
      const st = original;
      const [n, won, lost, qualified] = [byName(st, 'New'), byName(st, 'Won'), byName(st, 'Lost'), byName(st, 'Qualified')];
      await http().patch(`/api/v1/pipeline-stages/${n.id}`).set(as(admin)).send({ name: 'Fresh' }).expect(400);
      await http().patch(`/api/v1/pipeline-stages/${won.id}`).set(as(admin)).send({ isActive: false }).expect(400);
      await http().delete(`/api/v1/pipeline-stages/${lost.id}`).set(as(admin)).expect(400);
      await http().patch(`/api/v1/pipeline-stages/${qualified.id}`).set(as(admin)).send({ isActive: false }).expect(400);
      await http().delete(`/api/v1/pipeline-stages/${qualified.id}`).set(as(admin)).expect(400);
      const middleIds = st.filter((x) => x.kind === 'MIDDLE').map((x) => x.id);
      await http().put('/api/v1/pipeline-stages/order').set(as(admin)).send({ ids: [n.id, ...middleIds] }).expect(400); // New in the middle
      await http().put('/api/v1/pipeline-stages/order').set(as(admin)).send({ ids: middleIds.slice(1) }).expect(400); // one missing
      await http().post('/api/v1/pipeline-stages').set(as(admin)).send({ name: 'E2E After Won', afterStageId: won.id }).expect(400);
      await http().post('/api/v1/pipeline-stages').set(as(admin)).send({ name: ' ' }).expect(400);
    });

    it('admin adds a stage between Qualified and Quoted; leads move into it by id; history records the stage names', async () => {
      const created = (await http().post('/api/v1/pipeline-stages').set(as(admin))
        .send({ name: 'E2E Site visit done', afterStageId: byName(original, 'Qualified').id }).expect(201)).body;
      expect(created).toMatchObject({ kind: 'MIDDLE', phase: 'QUOTED', isActive: true, isHandover: false });
      expect((await list()).map((x) => x.name)).toEqual(['New', 'Contacted', 'Qualified', 'E2E Site visit done', 'Quoted', 'Won', 'Lost']);
      await http().post('/api/v1/pipeline-stages').set(as(admin)).send({ name: 'e2e SITE visit DONE' }).expect(409);

      const id = await newLead('E2E Stage Lead', '9000089001', 'suresh');
      const moved = (await http().patch(`/api/v1/leads/${id}`).set(as(sales)).send({ stageId: created.id }).expect(200)).body;
      expect(moved).toMatchObject({ status: 'QUOTED', stage: { id: created.id, name: 'E2E Site visit done' } });
      const history = (await http().get(`/api/v1/leads/${id}/history`).set(as(admin)).expect(200)).body;
      expect(history.find((h: { type: string }) => h.type === 'STATUS_CHANGED')).toMatchObject({
        message: 'Stage: New → E2E Site visit done',
        changes: [{ field: 'stage', from: 'New', to: 'E2E Site visit done' }],
      });
      // The older way (status) still works: a status in the same phase keeps the stage; a new phase lands in its own stage.
      const same = (await http().patch(`/api/v1/leads/${id}`).set(as(sales)).send({ status: 'QUOTED' }).expect(200)).body;
      expect(same.stage.name).toBe('E2E Site visit done');
      expect((await http().patch(`/api/v1/leads/${id}`).set(as(sales)).send({ status: 'QUALIFIED' }).expect(200)).body.stage.name).toBe('Qualified');
      expect((await http().patch(`/api/v1/leads/${id}`).set(as(sales)).send({ status: 'QUOTED' }).expect(200)).body.stage.name).toBe('Quoted');
      await http().patch(`/api/v1/leads/${id}`).set(as(sales)).send({ stageId: created.id }).expect(200);

      // It shows in the funnel (master), the sales board, the pipeline report and the leads filter, in order.
      const master = (await http().get('/api/v1/dashboards/master').set(as(admin)).expect(200)).body;
      const names = master.overview.pipeline.stages.map((x: { name: string }) => x.name);
      expect(names.indexOf('E2E Site visit done')).toBe(names.indexOf('Qualified') + 1);
      expect(master.overview.pipeline.stages.find((x: { name: string }) => x.name === 'E2E Site visit done').leads).toBeGreaterThanOrEqual(1);
      const salesDash = (await http().get('/api/v1/dashboards/sales').set(as(sales)).expect(200)).body;
      expect(salesDash.stages.map((x: { name: string }) => x.name)).toEqual(['Qualified', 'E2E Site visit done', 'Quoted']);
      expect(salesDash.stages[1].leads).toBe(1);
      const report = (await http().get('/api/v1/reports/pipeline?from=2026-01-01&to=2028-12-31').set(as(admin)).expect(200)).body;
      expect(report.rows.map((r: { status: string }) => r.status)).toEqual(['New', 'Contacted', 'Qualified', 'E2E Site visit done', 'Quoted', 'Won', 'Lost']);
      const filtered = (await http().get(`/api/v1/leads?stageId=${created.id}`).set(as(admin)).expect(200)).body;
      expect(filtered.items.map((l: { id: string }) => l.id)).toEqual([id]);
    });

    it("a stage with leads can't be deleted, only switched off; switched off it keeps its leads but takes no new ones", async () => {
      const custom = byName(await list(), 'E2E Site visit done');
      const blocked = await http().delete(`/api/v1/pipeline-stages/${custom.id}`).set(as(admin)).expect(409);
      expect(blocked.body.message).toMatch(/has 1 lead.*Switch it off instead/);
      await http().patch(`/api/v1/pipeline-stages/${custom.id}`).set(as(admin)).send({ isActive: false }).expect(200);
      const other = await newLead('E2E Stage Other', '9000089002', 'suresh');
      const refused = await http().patch(`/api/v1/leads/${other}`).set(as(sales)).send({ stageId: custom.id }).expect(400);
      expect(refused.body.message).toMatch(/switched off/);
      const kept = (await http().get(`/api/v1/leads/${leadIds[0]}`).set(as(admin)).expect(200)).body;
      expect(kept.stage).toMatchObject({ id: custom.id, isActive: false });
      const report = (await http().get('/api/v1/reports/pipeline?from=2026-01-01&to=2028-12-31').set(as(admin)).expect(200)).body;
      expect(report.rows.map((r: { status: string }) => r.status)).toContain('E2E Site visit done (switched off)');
      await http().patch(`/api/v1/pipeline-stages/${custom.id}`).set(as(admin)).send({ isActive: true }).expect(200);

      // An empty stage can be deleted.
      const empty = (await http().post('/api/v1/pipeline-stages').set(as(admin)).send({ name: 'E2E Empty' }).expect(201)).body;
      await http().delete(`/api/v1/pipeline-stages/${empty.id}`).set(as(admin)).expect(204);
      expect((await list()).map((x) => x.name)).not.toContain('E2E Empty');
    });

    it('reordering across the handover changes which side a stage (and its leads) counts as', async () => {
      const st = await list();
      const middle = st.filter((x) => x.kind === 'MIDDLE');
      const custom = byName(st, 'E2E Site visit done');
      // Move it before Qualified: it becomes telecaller-side, and its lead follows.
      const order = middle.map((x) => x.id).filter((x) => x !== custom.id);
      order.splice(order.indexOf(byName(st, 'Qualified').id), 0, custom.id);
      const after = (await http().put('/api/v1/pipeline-stages/order').set(as(admin)).send({ ids: order }).expect(200)).body as Stage[];
      expect(after.map((x) => x.name)).toEqual(['New', 'Contacted', 'E2E Site visit done', 'Qualified', 'Quoted', 'Won', 'Lost']);
      expect(byName(after, 'E2E Site visit done').phase).toBe('CONTACTED');
      const lead = await (await prisma()).lead.findUniqueOrThrow({ where: { id: leadIds[0] } });
      expect(lead).toMatchObject({ status: 'CONTACTED', stageId: custom.id }); // same stage, new phase
      // And back after Qualified.
      await http().put('/api/v1/pipeline-stages/order').set(as(admin)).send({ ids: middle.map((x) => x.id) }).expect(200);
      expect((await (await prisma()).lead.findUniqueOrThrow({ where: { id: leadIds[0] } })).status).toBe('QUOTED');
    });

    it('handing over never changes the stage, even a renamed handover stage; won/lost logic is untouched', async () => {
      const qualified = byName(await list(), 'Qualified');
      await http().patch(`/api/v1/pipeline-stages/${qualified.id}`).set(as(admin)).send({ name: 'E2E Ready for sales' }).expect(200);
      const id = await newLead('E2E Stage Handover', '9000089003', 'tara');
      // First call: New -> the first telecaller-side stage.
      const call = (await http().post(`/api/v1/leads/${id}/calls`).set(as(tara)).send({ outcome: 'INTERESTED' }).expect(201)).body;
      expect(call.stage).toBe('Contacted');
      const suresh = (await (await prisma()).user.findUniqueOrThrow({ where: { email: 'sales@precon.local' } })).id;
      await http().post(`/api/v1/leads/${id}/qualify`).set(as(tara)).send({ productInterest: 'SUMP', salesUserId: suresh }).expect(200);
      const lead = (await http().get(`/api/v1/leads/${id}`).set(as(admin)).expect(200)).body;
      // With Suresh now, still marked Contacted: the stage is where the conversation is, not who has it.
      expect(lead).toMatchObject({ status: 'CONTACTED', stage: { name: 'Contacted' }, assignedTo: { id: suresh } });
      // Suresh marks it with the (renamed) handover stage himself; it stays his.
      const marked = (await http().patch(`/api/v1/leads/${id}`).set(as(sales)).send({ stageId: qualified.id }).expect(200)).body;
      expect(marked).toMatchObject({ status: 'QUALIFIED', stage: { name: 'E2E Ready for sales' }, assignedTo: { id: suresh } });
      // Won still drives the Won list and closedAt; Lost still closes it.
      const won = (await http().patch(`/api/v1/leads/${id}`).set(as(sales)).send({ stageId: byName(original, 'Won').id }).expect(200)).body;
      expect(won).toMatchObject({ status: 'WON', stage: { name: 'Won' } });
      expect(won.closedAt).not.toBeNull();
      expect((await http().get('/api/v1/leads?status=WON&pageSize=100').set(as(admin)).expect(200)).body.items.map((l: { id: string }) => l.id)).toContain(id);
      const lost = await newLead('E2E Stage Lost', '9000089004', 'tara');
      await http().post(`/api/v1/leads/${lost}/calls`).set(as(tara)).send({ outcome: 'WRONG_NUMBER' }).expect(201);
      expect((await http().get(`/api/v1/leads/${lost}`).set(as(admin)).expect(200)).body).toMatchObject({ status: 'LOST', stage: { name: 'Lost' } });
    });
  });

  describe('File library: admin uploads, public links, shared as WhatsApp links', () => {
    let admin: string;
    let tara: string;
    let suresh: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const leadIds: string[] = [];
    const fileIds: string[] = [];
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0]);
    type Lib = { id: string; title: string; kind: string; category: string; categoryLabel: string; url: string; sizeBytes: number };

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    const upload = (token: string, data: Buffer, filename: string, fields: Record<string, string>, contentType?: string) => {
      let req = http().post('/api/v1/files').set(as(token));
      for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
      return req.attach('file', data, { filename, contentType: contentType ?? 'application/octet-stream' });
    };
    const pathOf = (url: string) => new URL(url).pathname;

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
      suresh = (await login('sales@precon.local')).body.accessToken;
      process.env.PUBLIC_FILE_BASE_URL = 'https://crm.example.test/'; // the public site customers open links on
    });
    afterAll(async () => {
      delete process.env.PUBLIC_FILE_BASE_URL;
      const db = await prisma();
      await db.lead.deleteMany({ where: { id: { in: leadIds } } });
      for (const id of fileIds) await http().delete(`/api/v1/files/${id}`).set(as(admin)); // removes the stored files too
    });

    it('admin uploads a PDF and images; anyone opens the public link without logging in', async () => {
      const brochure: Lib = (await upload(admin, pdf, 'brochure.pdf', { title: 'E2E Sump brochure', category: 'BROCHURE' }, 'application/pdf').expect(201)).body;
      fileIds.push(brochure.id);
      expect(brochure).toMatchObject({ title: 'E2E Sump brochure', kind: 'pdf', category: 'BROCHURE', categoryLabel: 'Brochure', sizeBytes: pdf.length });
      expect(brochure).not.toHaveProperty('token');
      expect(brochure).not.toHaveProperty('storedName');
      // Hard to guess: a 32-character random token, then a readable name.
      expect(brochure.url.startsWith('https://crm.example.test/api/v1/f/')).toBe(true); // trailing slash trimmed
      expect(pathOf(brochure.url)).toMatch(/^\/api\/v1\/f\/[A-Za-z0-9_-]{32}\/e2e-sump-brochure\.pdf$/);

      const open = await http().get(pathOf(brochure.url)).expect(200); // no Authorization header
      expect(open.headers['content-type']).toBe('application/pdf');
      expect(open.headers['content-disposition']).toBe('inline; filename="e2e-sump-brochure.pdf"');
      expect(open.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.compare(Buffer.from(open.body), pdf)).toBe(0);
      const token = pathOf(brochure.url).split('/')[4];
      await http().get(`/api/v1/f/${token}`).expect(200); // the name part is optional
      await http().get(`/api/v1/f/${token.slice(0, -1)}x`).expect(404);
      await http().get('/api/v1/f/short').expect(404);

      // Images: JPG and PNG; the type comes from the bytes, not the name.
      const photo: Lib = (await upload(admin, png, 'photo.jpeg', { title: 'E2E Sump photo', category: 'PRODUCT_IMAGE' }).expect(201)).body;
      const chart: Lib = (await upload(admin, jpg, 'sizes.jpg', { title: 'E2E Size chart' }).expect(201)).body;
      fileIds.push(photo.id, chart.id);
      expect(photo.url).toMatch(/\.png$/);
      expect(chart).toMatchObject({ kind: 'image', category: 'OTHER' });
      expect((await http().get(pathOf(photo.url)).expect(200)).headers['content-type']).toBe('image/png');
      expect(pathOf(photo.url)).not.toBe(pathOf(chart.url));
    });

    it('rejects other types, videos, files over 10 MB, and missing title or file, with clear messages', async () => {
      const fake = await upload(admin, Buffer.from('<html><script>alert(1)</script></html>'), 'price-list.pdf', { title: 'E2E Fake' }, 'application/pdf').expect(400);
      expect(fake.body.message).toMatch(/isn't a PDF, JPG or PNG file/);
      const video = await upload(admin, Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]), 'demo.mp4', { title: 'E2E Video' }, 'video/mp4').expect(400);
      expect(video.body.message).toMatch(/videos are not supported yet/);
      const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(10 * 1024 * 1024)]);
      const tooBig = await upload(admin, big, 'huge.pdf', { title: 'E2E Huge' }, 'application/pdf').expect(413);
      expect(tooBig.body.message).toBe('That file is larger than 10 MB, the limit per file.');
      expect((await http().post('/api/v1/files').set(as(admin)).field('title', 'E2E No file').expect(400)).body.message).toMatch(/Choose a file/);
      await upload(admin, pdf, 'x.pdf', {}).expect(400);
      await upload(admin, pdf, 'x.pdf', { title: 'E2E Bad category', category: 'VIDEO' }).expect(400);
      expect(await (await prisma()).libraryFile.count({ where: { title: { in: ['E2E Fake', 'E2E Video', 'E2E Huge'] } } })).toBe(0);
    });

    it('staff can see and pick files but only admin uploads, renames or deletes', async () => {
      const list: Lib[] = (await http().get('/api/v1/files').set(as(tara)).expect(200)).body;
      expect(list.map((f) => f.title)).toEqual(expect.arrayContaining(['E2E Sump brochure', 'Precon Sump brochure (demo)', 'Sump product photo (demo)']));
      expect((await http().get('/api/v1/files/categories').set(as(suresh)).expect(200)).body.map((c: { label: string }) => c.label)).toContain('Price list');
      await upload(tara, pdf, 'x.pdf', { title: 'E2E Tara' }).expect(403);
      await upload(suresh, pdf, 'x.pdf', { title: 'E2E Suresh' }).expect(403);
      await http().patch(`/api/v1/files/${fileIds[0]}`).set(as(tara)).send({ title: 'Nope' }).expect(403);
      await http().delete(`/api/v1/files/${fileIds[0]}`).set(as(suresh)).expect(403);
      await http().get('/api/v1/files').expect(401);
      // Renaming keeps the secret token (old links keep working).
      const before = list.find((f) => f.id === fileIds[2])!;
      const renamed = (await http().patch(`/api/v1/files/${fileIds[2]}`).set(as(admin)).send({ title: 'E2E Size chart 2026', category: 'SPEC_SHEET' }).expect(200)).body;
      expect(renamed.categoryLabel).toBe('Spec sheet');
      expect(pathOf(renamed.url).split('/')[4]).toBe(pathOf(before.url).split('/')[4]);
      await http().get(pathOf(before.url)).expect(200);
    });

    it('a telecaller sends a WhatsApp message with a brochure: the link is in the message and logged on the lead', async () => {
      const db = await prisma();
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ name: 'E2E Files Lead', phone: '9000077001', source: 'META', assignedToId: taraUser.id }).expect(201)).body;
      leadIds.push(lead.id);
      const tpl = await db.messageTemplate.findFirstOrThrow({ where: { name: 'Intro message' } });
      const list: Lib[] = (await http().get('/api/v1/files').set(as(tara)).expect(200)).body;
      const [brochure, photo] = [list.find((f) => f.id === fileIds[0])!, list.find((f) => f.id === fileIds[1])!];

      const res = await http().post(`/api/v1/leads/${lead.id}/whatsapp`).set(as(tara)).send({ templateId: tpl.id, fileIds: [brochure.id, photo.id] }).expect(201);
      expect(res.body.message).toMatch(/^Hi E2E, this is Tara Telecaller/);
      expect(res.body.message).toContain(`\n\nE2E Sump brochure: ${brochure.url}\nE2E Sump photo: ${photo.url}`);
      expect(decodeURIComponent(new URL(res.body.url).searchParams.get('text')!)).toBe(res.body.message);
      expect(res.body.files.map((f: { title: string }) => f.title)).toEqual(['E2E Sump brochure', 'E2E Sump photo']);

      // Just the links, no template.
      const bare = await http().post(`/api/v1/leads/${lead.id}/whatsapp`).set(as(tara)).send({ fileIds: [brochure.id] }).expect(201);
      expect(bare.body.message).toBe(`E2E Sump brochure: ${brochure.url}`);

      // Logged on the lead: everyone on it sees which files went out; admin's history too.
      const messages = (await http().get(`/api/v1/leads/${lead.id}/messages`).set(as(tara)).expect(200)).body;
      expect(messages[1]).toMatchObject({ templateName: 'Intro message', attachments: [
        { id: brochure.id, title: 'E2E Sump brochure', category: 'Brochure', kind: 'pdf', url: brochure.url },
        { id: photo.id, title: 'E2E Sump photo', category: 'Product image', kind: 'image', url: photo.url },
      ] });
      const history = (await http().get(`/api/v1/leads/${lead.id}/history`).set(as(admin)).expect(200)).body;
      expect(history.filter((h: { type: string }) => h.type === 'WHATSAPP').every((h: { attachments: unknown[] }) => h.attachments.length > 0)).toBe(true);

      // Bad picks.
      await http().post(`/api/v1/leads/${lead.id}/whatsapp`).set(as(tara)).send({ fileIds: ['not-a-uuid'] }).expect(400);
      const gone = await http().post(`/api/v1/leads/${lead.id}/whatsapp`).set(as(tara)).send({ fileIds: ['00000000-0000-4000-8000-000000000000'] }).expect(400);
      expect(gone.body.message).toMatch(/removed from the library/);
      await http().post(`/api/v1/leads/${lead.id}/whatsapp`).set(as(tara)).send({ fileIds: Array(6).fill(brochure.id) }).expect(400);
      // A plain message without files still has no attachments.
      await http().post(`/api/v1/leads/${lead.id}/whatsapp`).set(as(tara)).send({}).expect(201);
      expect((await http().get(`/api/v1/leads/${lead.id}/messages`).set(as(tara)).expect(200)).body[0].attachments).toBeNull();
    });

    it('deleting a file kills its link and removes it from disk; lead history keeps its name', async () => {
      const db = await prisma();
      const { storageDir } = await import('./../src/files/files.service.js');
      const { existsSync } = await import('node:fs');
      const path = await import('node:path');
      const row = await db.libraryFile.findUniqueOrThrow({ where: { id: fileIds[0] } });
      const onDisk = path.join(storageDir(), row.storedName);
      expect(existsSync(onDisk)).toBe(true);
      await http().delete(`/api/v1/files/${fileIds[0]}`).set(as(admin)).expect(204);
      expect(existsSync(onDisk)).toBe(false);
      await http().get(`/api/v1/f/${row.token}`).expect(404);
      await http().delete(`/api/v1/files/${fileIds[0]}`).set(as(admin)).expect(404);
      const messages = (await http().get(`/api/v1/leads/${leadIds[0]}/messages`).set(as(tara)).expect(200)).body;
      expect(messages.some((m: { attachments: { title: string }[] | null }) => m.attachments?.some((a) => a.title === 'E2E Sump brochure'))).toBe(true);
      fileIds.shift();
    });
  });

  describe('Click-to-call: tapping Call logs an attempt on the lead', () => {
    let admin: string;
    let tara: string;
    let kavya: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const leadIds: string[] = [];

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    async function taraLead(name: string, phone: string) {
      const taraUser = await (await prisma()).user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const res = await http().post('/api/v1/leads').set(as(admin)).send({ name, phone, source: 'META', assignedToId: taraUser.id }).expect(201);
      leadIds.push(res.body.id);
      return res.body.id as string;
    }

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
      kavya = (await login('telecaller2@precon.local')).body.accessToken;
    });
    afterAll(async () => {
      await (await prisma()).lead.deleteMany({ where: { id: { in: leadIds } } });
    });

    it('records who started the call and when, in the history and the contact list', async () => {
      const id = await taraLead('E2E Dial Ravi', '9000066001');
      const before = Date.now();
      const res = await http().post(`/api/v1/leads/${id}/call-attempts`).set(as(tara)).expect(201);
      expect(res.body.leadId).toBe(id);
      expect(new Date(res.body.startedAt).getTime()).toBeGreaterThanOrEqual(before - 1000);

      const history = (await http().get(`/api/v1/leads/${id}/history`).set(as(admin)).expect(200)).body;
      expect(history.find((h: { type: string }) => h.type === 'CALL_ATTEMPT')).toMatchObject({
        message: 'Call started to +919000066001',
        user: { fullName: 'Tara Telecaller', role: { name: 'Telecaller' } },
      });
      const attempts = (await http().get(`/api/v1/leads/${id}/call-attempts`).set(as(tara)).expect(200)).body;
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({ message: 'Call started to +919000066001', user: { fullName: 'Tara Telecaller' } });
      expect(attempts[0].createdAt).toBeTruthy();
    });

    it('is only an attempt: no outcome, no stage move, callbacks stay open, not in the call counts', async () => {
      const id = await taraLead('E2E Dial Meena', '9000066002');
      const scheduledAt = new Date(Date.now() + 86_400_000).toISOString();
      await http().post(`/api/v1/leads/${id}/follow-ups`).set(as(tara)).send({ scheduledAt, note: 'Call back' }).expect(201);
      const counts = async () => (await http().get('/api/v1/dashboards/telecaller').set(as(tara)).expect(200)).body.counts;
      const callsBefore = (await counts()).callsToday;

      await http().post(`/api/v1/leads/${id}/call-attempts`).set(as(tara)).expect(201);

      const lead = (await http().get(`/api/v1/leads/${id}`).set(as(tara)).expect(200)).body;
      expect(lead).toMatchObject({ status: 'NEW', stage: { name: 'New' } });
      expect(lead.followUps.filter((f: { completedAt: string | null }) => !f.completedAt)).toHaveLength(1);
      expect((await http().get(`/api/v1/leads/${id}/calls`).set(as(tara)).expect(200)).body).toEqual([]);
      expect((await counts()).callsToday).toBe(callsBefore);

      // Logging the outcome afterwards is the existing flow, and both show in the history.
      await http().post(`/api/v1/leads/${id}/calls`).set(as(tara)).send({ outcome: 'NO_ANSWER' }).expect(201);
      const types = (await http().get(`/api/v1/leads/${id}/history`).set(as(admin)).expect(200)).body.map((h: { type: string }) => h.type);
      expect(types).toEqual(expect.arrayContaining(['CALL_ATTEMPT', 'CALL_LOGGED']));
      expect((await counts()).callsToday).toBe(callsBefore + 1);
    });

    it("refuses other people's leads and anyone not logged in", async () => {
      const id = await taraLead('E2E Dial Private', '9000066003');
      await http().post(`/api/v1/leads/${id}/call-attempts`).set(as(kavya)).expect(404);
      await http().get(`/api/v1/leads/${id}/call-attempts`).set(as(kavya)).expect(404);
      await http().post(`/api/v1/leads/${id}/call-attempts`).expect(401);
      expect((await http().get(`/api/v1/leads/${id}/call-attempts`).set(as(tara)).expect(200)).body).toEqual([]);
      await http().post(`/api/v1/leads/${id}/call-attempts`).set(as(admin)).expect(201); // admins see every lead
    });
  });

  describe('Quick add: WhatsApp enquiries, round-robin to telecallers, duplicates flagged', () => {
    let admin: string;
    let tara: string;
    let sales: string;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const PHONES = ['9000088101', '9000088102', '9000088103', '9000088104', '9000088105', '9000088106', '9000088107', '9000088108'];
    const quickAdd = (token: string, body: Record<string, unknown>) => http().post('/api/v1/leads/quick-add').set(as(token)).send(body);

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    const leadsWithPhone = async (digits: string) => (await prisma()).lead.findMany({ where: { phone: { endsWith: digits } } });

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
      sales = (await login('sales@precon.local')).body.accessToken;
    });
    afterAll(async () => {
      const db = await prisma();
      await db.lead.deleteMany({ where: { OR: PHONES.map((p) => ({ phone: { endsWith: p } })) } });
      await db.userPermission.deleteMany({ where: { user: { email: 'telecaller@precon.local' }, permission: { key: 'leads.quick_add' } } });
    });

    it('three numbers in a row go round-robin to different telecallers, as WhatsApp leads with +91', async () => {
      const rotation = (await http().get('/api/v1/lead-assignment').set(as(admin)).expect(200)).body.members.filter(
        (m: { autoAssignEnabled: boolean }) => m.autoAssignEnabled,
      );
      const results = [];
      for (const phone of PHONES.slice(0, 3)) results.push((await quickAdd(admin, { phone }).expect(200)).body);

      expect(results.map((r) => r.status)).toEqual(['created', 'created', 'created']);
      const assignees = results.map((r) => r.assignedTo?.fullName);
      expect(assignees.every(Boolean)).toBe(true);
      expect(new Set(assignees).size).toBe(Math.min(3, rotation.length));
      expect(results[2].addedToday).toBe(results[0].addedToday + 2);

      const [lead] = await leadsWithPhone(PHONES[0]);
      expect(lead).toMatchObject({ phone: `+91${PHONES[0]}`, source: 'WHATSAPP', status: 'NEW', autoAssigned: true, productInterest: null });
      expect(lead.name).toBeNull(); // no stand-in name: screens show the phone
      expect(lead.telecallerId).toBe(lead.assignedToId);
    });

    it('the assigned telecaller sees the new lead at the top of their worklist as not called yet', async () => {
      const added = (await quickAdd(admin, { phone: `+91 ${PHONES[3]}`, name: 'Ravi', note: 'Hi, 5000 L sump price?' }).expect(200)).body;
      const owner = await (await prisma()).user.findUniqueOrThrow({ where: { id: added.assignedTo.id } });
      const token = (await login(owner.email)).body.accessToken;
      const worklist = (await http().get('/api/v1/dashboards/telecaller').set(as(token)).expect(200)).body;
      const item = worklist.items.find((i: { id: string }) => i.id === added.lead.id);
      expect(item).toMatchObject({ name: 'Ravi', bucket: 'new', notes: 'Hi, 5000 L sump price?' });
    });

    it('a number that is already an open lead is flagged, however it is written, and nothing is created', async () => {
      const first = (await quickAdd(admin, { phone: PHONES[4] }).expect(200)).body;
      for (const written of [`+91 ${PHONES[4]}`, `0${PHONES[4]}`, `91-${PHONES[4]}`]) {
        const again = (await quickAdd(admin, { phone: written, name: 'Someone else' }).expect(200)).body;
        expect(again).toMatchObject({ status: 'duplicate', existing: { id: first.lead.id, status: 'NEW', assignedTo: first.assignedTo } });
      }
      expect(await leadsWithPhone(PHONES[4])).toHaveLength(1);
    });

    it('two adds of the same number at the same moment create one lead', async () => {
      const [a, b] = await Promise.all([quickAdd(admin, { phone: PHONES[5] }), quickAdd(admin, { phone: PHONES[5] })]);
      expect([a.body.status, b.body.status].sort((x, y) => x.localeCompare(y))).toEqual(['created', 'duplicate']);
      expect(await leadsWithPhone(PHONES[5])).toHaveLength(1);
    });

    it('a past Lost customer enquiring again gets a new lead that points to the old one', async () => {
      const old = (await quickAdd(admin, { phone: PHONES[6] }).expect(200)).body;
      await (await prisma()).lead.update({ where: { id: old.lead.id }, data: { status: 'LOST', closedAt: new Date() } });
      const again = (await quickAdd(admin, { phone: PHONES[6] }).expect(200)).body;
      expect(again).toMatchObject({ status: 'created', previous: { id: old.lead.id, status: 'LOST' } });
      expect(again.lead.id).not.toBe(old.lead.id);
    });

    it('refuses what is not a mobile number', async () => {
      for (const phone of ['12345', '1234567890', 'call me', '']) await quickAdd(admin, { phone }).expect(400);
      await quickAdd(admin, {}).expect(400);
      await quickAdd(admin, { phone: PHONES[7], assignedToId: 'x' }).expect(400);
      expect(await leadsWithPhone(PHONES[7])).toHaveLength(0);
    });

    it('needs the leads.quick_add tag: admins have it; a telecaller can be given it on its own', async () => {
      await quickAdd(tara, { phone: PHONES[7] }).expect(403);
      await quickAdd(sales, { phone: PHONES[7] }).expect(403);
      await http().get('/api/v1/leads/quick-add/today').set(as(tara)).expect(403);
      await http().post('/api/v1/leads/quick-add').send({ phone: PHONES[7] }).expect(401);

      const db = await prisma();
      const [user, tag] = await Promise.all([
        db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } }),
        db.permission.findUniqueOrThrow({ where: { key: 'leads.quick_add' } }),
      ]);
      await db.userPermission.create({ data: { userId: user.id, permissionId: tag.id, effect: 'GRANT' } });
      expect((await quickAdd(tara, { phone: PHONES[7] }).expect(200)).body.status).toBe('created');
      // Still no general lead creation.
      await http().post('/api/v1/leads').set(as(tara)).send({ name: 'Nope', phone: '9000088199', source: 'MANUAL' }).expect(403);
      const today = (await http().get('/api/v1/leads/quick-add/today').set(as(tara)).expect(200)).body;
      expect(today.addedByYou).toBe(1);
    });

    it("today's numbers: your count, everyone's, and each telecaller's share", async () => {
      const today = (await http().get('/api/v1/leads/quick-add/today').set(as(admin)).expect(200)).body;
      expect(today.addedByYou).toBeGreaterThanOrEqual(7);
      expect(today.addedByEveryone).toBeGreaterThanOrEqual(today.addedByYou + 1);
      expect(today.telecallers.length).toBeGreaterThan(0);
      expect(today.telecallers[0]).toEqual(expect.objectContaining({ fullName: expect.any(String), leadsToday: expect.any(Number) }));
    });
  });

  describe('Call-log sync: real call durations from the phone, talk-time on the master dashboard', () => {
    let admin: string;
    let tara: string;
    let kavya: string;
    let taraId: string;
    let sequence = 0;
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const leadIds: string[] = [];

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    async function taraLead(name: string, phone: string) {
      const res = await http().post('/api/v1/leads').set(as(admin)).send({ name, phone, source: 'META', assignedToId: taraId }).expect(201);
      leadIds.push(res.body.id);
      return res.body.id as string;
    }
    const call = (overrides: Record<string, unknown> = {}) => ({
      deviceCallId: `e2e-${++sequence}`,
      phone: '+919000077001',
      direction: 'OUTGOING',
      startedAt: new Date().toISOString(),
      durationSeconds: 120,
      ...overrides,
    });
    const sync = (token: string, calls: unknown[]) => http().post('/api/v1/device-calls/sync').set(as(token)).send({ calls });
    const history = async (leadId: string) => (await prisma()).leadActivity.findMany({ where: { leadId, type: 'CALL_SYNCED' } });

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
      kavya = (await login('telecaller2@precon.local')).body.accessToken;
      taraId = (await (await prisma()).user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } })).id;
    });
    afterAll(async () => {
      const db = await prisma();
      await db.deviceCall.deleteMany({ where: { deviceCallId: { startsWith: 'e2e-' } } });
      await db.lead.deleteMany({ where: { id: { in: leadIds } } });
    });

    it('stores a call against the logged-in user and matches the lead however its number is written', async () => {
      const id = await taraLead('E2E Sync Match', '9000077001'); // stored without +91; the phone reports it with
      const res = await sync(tara, [call({ durationSeconds: 192 })]).expect(200);
      expect(res.body).toEqual({ received: 1, stored: 1, duplicates: 0, rejected: 0, matchedToLeads: 1, callbacks: 0, toLog: [] });

      const calls = (await http().get(`/api/v1/leads/${id}/device-calls`).set(as(tara)).expect(200)).body;
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ direction: 'OUTGOING', durationSeconds: 192, user: { id: taraId } });
      expect((await history(id)).map((h) => h.message)).toEqual(['Outgoing call, 3m 12s (from phone call log)']);
    });

    it('sending the same call again stores nothing and adds nothing to the history', async () => {
      const id = await taraLead('E2E Sync Dedupe', '9000077002');
      const one = call({ phone: '+919000077002' });
      await sync(tara, [one]).expect(200);
      const again = await sync(tara, [one, one]).expect(200);
      expect(again.body).toMatchObject({ received: 2, stored: 0, duplicates: 2, matchedToLeads: 0 });
      expect(await history(id)).toHaveLength(1);
    });

    it('the same device id on a different call or for a different person is a separate call', async () => {
      const deviceCallId = `e2e-shared-${Date.now()}`;
      const startedAt = new Date().toISOString();
      const earlier = new Date(Date.now() - 3_600_000).toISOString();
      expect((await sync(tara, [call({ deviceCallId, startedAt })]).expect(200)).body.stored).toBe(1);
      expect((await sync(tara, [call({ deviceCallId, startedAt: earlier })]).expect(200)).body.stored).toBe(1);
      expect((await sync(kavya, [call({ deviceCallId, startedAt })]).expect(200)).body.stored).toBe(1);
    });

    it('you can only send your own calls: a user id in the request is refused', async () => {
      await sync(kavya, [call({ userId: taraId })]).expect(400);
      await http().post('/api/v1/device-calls/sync').set(as(kavya)).send({ userId: taraId, calls: [call()] }).expect(400);
    });

    it("can't attach a call to someone else's lead, or to a lead with a different number", async () => {
      const id = await taraLead('E2E Sync Private', '9000077003');
      const spoofed = await sync(kavya, [call({ phone: '+919000077003', leadId: id })]).expect(200);
      expect(spoofed.body).toMatchObject({ stored: 1, matchedToLeads: 0 });
      const other = await sync(tara, [call({ phone: '+919000077999', leadId: id })]).expect(200);
      expect(other.body).toMatchObject({ stored: 1, matchedToLeads: 0 });
      expect(await history(id)).toHaveLength(0);
      await http().get(`/api/v1/leads/${id}/device-calls`).set(as(kavya)).expect(404);
    });

    it('a number that matches no lead is stored without a lead', async () => {
      const deviceCallId = `e2e-nolead-${Date.now()}`;
      expect((await sync(tara, [call({ deviceCallId, phone: '+919000077888' })]).expect(200)).body).toMatchObject({ stored: 1, matchedToLeads: 0 });
      const row = await (await prisma()).deviceCall.findFirstOrThrow({ where: { deviceCallId } });
      expect(row).toMatchObject({ userId: taraId, leadId: null });
    });

    it('refuses bad data, oversized batches and anyone not logged in; drops calls from a wrong future clock', async () => {
      await sync(tara, [call({ durationSeconds: -1 })]).expect(400);
      await sync(tara, [call({ direction: 'SIDEWAYS' })]).expect(400);
      await sync(tara, [call({ startedAt: 'yesterday' })]).expect(400);
      await sync(tara, []).expect(400);
      await sync(tara, Array.from({ length: 201 }, () => call())).expect(400);
      await http().post('/api/v1/device-calls/sync').send({ calls: [call()] }).expect(401);

      const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
      expect((await sync(tara, [call({ startedAt: future })]).expect(200)).body).toMatchObject({ received: 1, stored: 0, rejected: 1 });
    });

    it('gives the app only the numbers of leads you can see', async () => {
      const id = await taraLead('E2E Sync Numbers', '9000077004');
      const numbers = async (token: string) =>
        (await http().get('/api/v1/device-calls/lead-numbers').set(as(token)).expect(200)).body.leads as { id: string; phone: string }[];
      expect((await numbers(tara)).some((l) => l.id === id)).toBe(true);
      expect((await numbers(kavya)).some((l) => l.id === id)).toBe(false);
    });

    it('master dashboard adds up talk-time per telecaller for today, this week and this month', async () => {
      const { businessPeriods } = await import('./../src/workflow/business-periods.js');
      const p = businessPeriods();
      const talk = async () => {
        const data = (await http().get('/api/v1/dashboards/master').set(as(admin)).expect(200)).body.talkTime;
        return { row: data.rows.find((r: { id: string }) => r.id === taraId), totals: data.totals };
      };
      const before = await talk();

      const minuteAfter = (d: Date) => new Date(d.getTime() + 60_000);
      const weekCall = minuteAfter(p.weekStart);
      const monthCall = minuteAfter(p.monthStart);
      const counted = (at: Date, from: Date) => at >= from;
      await sync(tara, [
        call({ durationSeconds: 100 }), // today
        call({ durationSeconds: 0 }), // today, not answered
        call({ startedAt: weekCall.toISOString(), durationSeconds: 200 }),
        call({ startedAt: monthCall.toISOString(), durationSeconds: 400 }),
        // Last month, and before this week too (on the 1st, the week can start in last month).
        call({ startedAt: new Date(Math.min(p.monthStart.getTime(), p.weekStart.getTime()) - 86_400_000).toISOString(), durationSeconds: 800 }),
      ]).expect(200);

      const after = await talk();
      const change = (period: 'today' | 'week' | 'month') => ({
        calls: after.row[period].calls - before.row[period].calls,
        connected: after.row[period].connected - before.row[period].connected,
        talkSeconds: after.row[period].talkSeconds - before.row[period].talkSeconds,
      });
      const expected = (from: Date, base: { calls: number; connected: number; talkSeconds: number }) => {
        for (const [at, seconds] of [[weekCall, 200], [monthCall, 400]] as const) {
          if (counted(at, from)) {
            base.calls += 1;
            base.connected += 1;
            base.talkSeconds += seconds;
          }
        }
        return base;
      };
      expect(change('today')).toEqual(expected(p.todayStart, { calls: 2, connected: 1, talkSeconds: 100 }));
      expect(change('week')).toEqual(expected(p.weekStart, { calls: 2, connected: 1, talkSeconds: 100 }));
      expect(change('month')).toEqual(expected(p.monthStart, { calls: 2, connected: 1, talkSeconds: 100 }));
      expect(after.totals.month.talkSeconds - before.totals.month.talkSeconds).toBe(change('month').talkSeconds);
      expect(after.row.lastSyncAt).not.toBeNull();

      await http().get('/api/v1/dashboards/master').set(as(tara)).expect(403);
    });
  });

  describe('Phone is the only required field on every lead path', () => {
    let admin: string;
    const leadIds: string[] = [];
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
    });
    afterAll(async () => {
      const db = await prisma();
      await db.lead.deleteMany({ where: { OR: [{ id: { in: leadIds } }, { phone: { endsWith: '900009100' } }, { phone: { in: ['+919000091011', '+919000091012', '+919000091013'] } }] } });
      await db.apiKey.deleteMany({ where: { name: 'E2E Phone Only' } });
    });

    it('New lead by hand: just a phone is saved (no name, source Manual), stored as +91', async () => {
      const res = await http().post('/api/v1/leads').set(as(admin)).send({ phone: '90000 91001' }).expect(201);
      leadIds.push(res.body.id);
      expect(res.body).toMatchObject({ name: null, phone: '+919000091001', source: 'MANUAL', productInterest: null, city: null });
      // Nothing else is required, and the change history and list cope with no name.
      const history = (await http().get(`/api/v1/leads/${res.body.id}/history`).set(as(admin)).expect(200)).body;
      expect(history.some((h: { type: string }) => h.type === 'CREATED')).toBe(true);
      const found = (await http().get('/api/v1/leads?search=%2B91%2090000%2091001').set(as(admin)).expect(200)).body;
      expect(found.items.map((l: { id: string }) => l.id)).toContain(res.body.id);
    });

    it('the same number again, written with or without +91, is refused as a duplicate and names the open lead', async () => {
      const first = leadIds[0];
      for (const phone of ['9000091001', '+91 90000 91001', '090000 91001']) {
        const dup = await http().post('/api/v1/leads').set(as(admin)).send({ phone, name: 'Second try' }).expect(409);
        expect(dup.body).toMatchObject({ existingLeadId: first });
        expect(dup.body.message).toBe('+91 90000 91001 is already an open lead (New, not assigned). Open that lead instead.');
      }
      // Quick add flags it too, rather than adding a second lead.
      const qa = await http().post('/api/v1/leads/quick-add').set(as(admin)).send({ phone: '+919000091001' }).expect(200);
      expect(qa.body).toMatchObject({ status: 'duplicate', existing: { id: first, name: null, phone: '+919000091001' } });
    });

    it('a name can be added later, and cleared again; the phone is never required to change', async () => {
      const id = leadIds[0];
      expect((await http().patch(`/api/v1/leads/${id}`).set(as(admin)).send({ name: 'Ravi Kumar' }).expect(200)).body.name).toBe('Ravi Kumar');
      expect((await http().patch(`/api/v1/leads/${id}`).set(as(admin)).send({ name: '' }).expect(200)).body.name).toBeNull();
      // Re-sending the same number in another format is not a change (and not a duplicate of itself).
      await http().patch(`/api/v1/leads/${id}`).set(as(admin)).send({ phone: '9000091001' }).expect(200);
      const edits = (await http().get(`/api/v1/leads/${id}/history`).set(as(admin)).expect(200)).body.filter((h: { type: string }) => h.type === 'FIELD_CHANGED');
      expect(edits.map((h: { message: string }) => h.message)).toEqual(['Name: Ravi Kumar → (empty)', 'Name: (empty) → Ravi Kumar']);
    });

    it('a bad number is the one thing refused', async () => {
      for (const phone of ['12345', '1234567890', 'call me', '']) await http().post('/api/v1/leads').set(as(admin)).send({ phone }).expect(400);
      await http().post('/api/v1/leads').set(as(admin)).send({ name: 'No phone' }).expect(400);
    });

    it('import and the public API accept a phone with nothing else', async () => {
      const csv = 'phone\n9000091011\n+91 90000 91012\n';
      const imported = (await http().post('/api/v1/leads/import').set(as(admin)).attach('file', Buffer.from(csv), 'e2e-phone-only.csv').expect(200)).body;
      expect(imported).toMatchObject({ created: 2, failed: [] });
      expect(imported.createdRows.map((r: { name: string }) => r.name)).toEqual(['+91 90000 91011', '+91 90000 91012']);
      const db = await prisma();
      expect((await db.lead.findFirstOrThrow({ where: { phone: '+919000091011' } })).name).toBeNull();

      const key = (await http().post('/api/v1/api-keys').set(as(admin)).send({ name: 'E2E Phone Only' }).expect(201)).body.key as string;
      const api = await http().post('/api/v1/public/leads').set('X-API-Key', key).send({ phone: '9000091013' }).expect(201);
      expect((await db.lead.findUniqueOrThrow({ where: { id: api.body.leadId } })).phone).toBe('+919000091013');
      // An import row or API call for a number that's already a lead is skipped, not created twice.
      const again = await http().post('/api/v1/public/leads').set('X-API-Key', key).send({ phone: '+91 90000 91013' }).expect(200);
      expect(again.body).toMatchObject({ status: 'duplicate', reason: 'phone', leadId: api.body.leadId });
    });
  });

  describe('Voice notes: record on a lead, play back with the lead\'s visibility', () => {
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const created: string[] = [];
    let dir: string;
    const savedDir = process.env.VOICE_NOTE_DIR;
    // A real-looking M4A header (what the phone app records) and a 3GP/AMR one (refused).
    const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), Buffer.alloc(4000, 7)]);
    const amr = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp3gp4'), Buffer.alloc(400, 1)]);
    const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }

    beforeAll(async () => {
      const { mkdtempSync } = await import('node:fs');
      const { tmpdir } = await import('node:os');
      const path = await import('node:path');
      dir = mkdtempSync(path.join(tmpdir(), 'e2e-voice-'));
      process.env.VOICE_NOTE_DIR = dir;
    });
    afterAll(async () => {
      const db = await prisma();
      await db.lead.deleteMany({ where: { id: { in: created } } });
      const { rmSync } = await import('node:fs');
      rmSync(dir, { recursive: true, force: true });
      if (savedDir === undefined) delete process.env.VOICE_NOTE_DIR;
      else process.env.VOICE_NOTE_DIR = savedDir;
    });

    it('the telecaller records, everyone on the lead plays it, others get 404, and the history says who', async () => {
      const db = await prisma();
      const admin = (await login('admin@precon.local')).body.accessToken;
      const tara = (await login('telecaller@precon.local')).body.accessToken;
      const kavya = (await login('telecaller2@precon.local')).body.accessToken;
      const sales = (await login('sales@precon.local')).body.accessToken;
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const salesUser = await db.user.findUniqueOrThrow({ where: { email: 'sales@precon.local' } });
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000095001', source: 'META', assignedToId: taraUser.id }).expect(201)).body;
      created.push(lead.id);
      const base = `/api/v1/leads/${lead.id}/voice-notes`;

      const saved = await http().post(base).set(as(tara)).field('durationMs', '42000')
        .attach('audio', m4a, { filename: 'voice-note.m4a', contentType: 'audio/mp4' }).expect(201);
      expect(saved.body).toMatchObject({ durationMs: 42000, mimeType: 'audio/mp4', author: { fullName: 'Tara Telecaller' } });
      expect(saved.body).not.toHaveProperty('storedName');
      // A second note on the same lead.
      await http().post(base).set(as(tara)).field('durationMs', '3000').attach('audio', m4a, 'b.m4a').expect(201);

      const { readdirSync } = await import('node:fs');
      const files = readdirSync(dir);
      expect(files).toHaveLength(2);
      for (const f of files) expect(f).toMatch(/^[A-Za-z0-9_-]{32}\.m4a$/);

      // Playback: the telecaller and admin get the exact bytes; nobody needs a public link.
      for (const token of [tara, admin]) {
        const audio = await http().get(`${base}/${saved.body.id}/audio`).set(as(token)).buffer(true).parse(binary).expect(200);
        expect(audio.headers['content-type']).toBe('audio/mp4');
        expect(Buffer.compare(audio.body as Buffer, m4a)).toBe(0);
      }
      const ranged = await http().get(`${base}/${saved.body.id}/audio`).set(as(tara)).set('Range', 'bytes=0-15').buffer(true).parse(binary).expect(206);
      expect((ranged.body as Buffer).length).toBe(16);
      await http().get(`${base}/${saved.body.id}/audio`).expect(401);

      // Lead scope: another telecaller and a salesperson not on the lead see nothing.
      await http().get(base).set(as(kavya)).expect(404);
      await http().get(`${base}/${saved.body.id}/audio`).set(as(kavya)).expect(404);
      await http().post(base).set(as(kavya)).field('durationMs', '3000').attach('audio', m4a, 'c.m4a').expect(404);
      await http().get(base).set(as(sales)).expect(404);

      // Handed to the salesperson: now they can list and play, and the telecaller still can.
      await http().patch(`/api/v1/leads/${lead.id}`).set(as(admin)).send({ assignedToId: salesUser.id }).expect(200);
      const list = (await http().get(base).set(as(sales)).expect(200)).body;
      expect(list.map((n: { durationMs: number; author: { fullName: string } }) => [n.author.fullName, n.durationMs])).toEqual([
        ['Tara Telecaller', 42000],
        ['Tara Telecaller', 3000],
      ]);
      await http().get(`${base}/${saved.body.id}/audio`).set(as(sales)).expect(200);
      // Moved by hand (not qualified and handed over by Tara), so it isn't hers any more: same rule as every lead screen.
      await http().get(base).set(as(tara)).expect(404);

      const history = (await http().get(`/api/v1/leads/${lead.id}/history`).set(as(admin)).expect(200)).body as { type: string; message: string }[];
      expect(history.filter((h) => h.type === 'VOICE_NOTE').map((h) => h.message).sort()).toEqual([
        'Voice note added by Tara Telecaller (0:03)',
        'Voice note added by Tara Telecaller (0:42)',
      ]);
      // Typed notes still work alongside.
      await http().post(`/api/v1/leads/${lead.id}/notes`).set(as(sales)).send({ body: 'Also typed: call after 6 pm' }).expect(201);
    });

    it('after Tara qualifies and hands over, she, the salesperson who got it, and admin all play it', async () => {
      const db = await prisma();
      const admin = (await login('admin@precon.local')).body.accessToken;
      const tara = (await login('telecaller@precon.local')).body.accessToken;
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000095003', source: 'META', assignedToId: taraUser.id }).expect(201)).body;
      created.push(lead.id);
      const base = `/api/v1/leads/${lead.id}/voice-notes`;
      const note = (await http().post(base).set(as(tara)).field('durationMs', '8000').attach('audio', m4a, 'v.m4a').expect(201)).body;

      const handed = await http().post(`/api/v1/leads/${lead.id}/qualify`).set(as(tara)).send({ productInterest: 'SUMP' }).expect(200);
      const salesEmail = (await db.user.findUniqueOrThrow({ where: { id: handed.body.handedTo.id } })).email;
      const salesperson = (await login(salesEmail)).body.accessToken;
      for (const token of [tara, salesperson, admin]) {
        await http().get(`${base}/${note.id}/audio`).set(as(token)).expect(200);
      }
      // The salesperson adds their own; both show, oldest first, each with who recorded it.
      await http().post(base).set(as(salesperson)).field('durationMs', '4000').attach('audio', m4a, 's.m4a').expect(201);
      const list = (await http().get(base).set(as(tara)).expect(200)).body as { author: { id: string } }[];
      expect(list.map((n) => n.author.id)).toEqual([taraUser.id, handed.body.handedTo.id]);
      // Tara was told about the salesperson's note.
      expect(await db.notification.count({ where: { userId: taraUser.id, leadId: lead.id, title: { startsWith: 'Voice note from' } } })).toBe(1);
    });

    it('refuses formats browsers cannot play, over-long notes and missing audio; nothing is written', async () => {
      const db = await prisma();
      const admin = (await login('admin@precon.local')).body.accessToken;
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000095002', source: 'META' }).expect(201)).body;
      created.push(lead.id);
      const base = `/api/v1/leads/${lead.id}/voice-notes`;
      const { readdirSync } = await import('node:fs');
      const before = readdirSync(dir).length;

      const bad = await http().post(base).set(as(admin)).field('durationMs', '5000').attach('audio', amr, 'x.3gp').expect(400);
      expect(bad.body.message).toMatch(/supported recording/);
      const html = await http().post(base).set(as(admin)).field('durationMs', '5000').attach('audio', Buffer.from('<html><script>alert(1)</script></html>'), 'x.m4a').expect(400);
      expect(html.body.message).toMatch(/supported recording/);
      const long = await http().post(base).set(as(admin)).field('durationMs', '300000').attach('audio', m4a, 'x.m4a').expect(400);
      expect(JSON.stringify(long.body.message)).toMatch(/2 minutes/);
      await http().post(base).set(as(admin)).field('durationMs', '5000').expect(400);
      const big = await http().post(base).set(as(admin)).field('durationMs', '5000').attach('audio', Buffer.concat([m4a, Buffer.alloc(3.5 * 1024 * 1024)]), 'big.m4a');
      expect(big.status).toBe(413);

      expect(readdirSync(dir).length).toBe(before);
      expect(await db.leadVoiceNote.count({ where: { leadId: lead.id } })).toBe(0);
    });
  });

  describe('Stage is a label: it never changes who owns a lead; only hand-over and reassign do', () => {
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const created: string[] = [];
    type Stage = { id: string; key: string; name: string };
    let stage: Record<string, Stage> = {};

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    const tokens = async () => ({
      admin: (await login('admin@precon.local')).body.accessToken as string,
      tara: (await login('telecaller@precon.local')).body.accessToken as string,
      sales: (await login('sales@precon.local')).body.accessToken as string,
    });
    const worklist = async (token: string) =>
      ((await http().get('/api/v1/dashboards/telecaller').set(as(token)).expect(200)).body.items as { id: string }[]).map((i) => i.id);
    const salesOpen = async (token: string) =>
      ((await http().get('/api/v1/dashboards/sales').set(as(token)).expect(200)).body.open as { id: string }[]).map((i) => i.id);
    const history = async (admin: string, id: string) =>
      (await http().get(`/api/v1/leads/${id}/history`).set(as(admin)).expect(200)).body as { type: string; message: string }[];

    beforeAll(async () => {
      // Leftovers from an interrupted earlier run would show up as duplicates.
      await (await prisma()).lead.deleteMany({ where: { phone: { startsWith: '+9190000961' } } });
      await (await prisma()).lead.deleteMany({ where: { phone: { startsWith: '+9190000960' } } });
      const { admin } = await tokens();
      const all = (await http().get('/api/v1/pipeline-stages').set(as(admin)).expect(200)).body as Stage[];
      stage = Object.fromEntries(all.map((x) => [x.key, x]));
    });
    afterAll(async () => {
      await (await prisma()).lead.deleteMany({ where: { id: { in: created } } });
    });

    it('a telecaller marks her lead Quoted and keeps it; only "Qualify & hand over" moves it to sales, stage unchanged', async () => {
      const db = await prisma();
      const { admin, tara, sales } = await tokens();
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const suresh = await db.user.findUniqueOrThrow({ where: { email: 'sales@precon.local' } });
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000096001', source: 'META', assignedToId: taraUser.id }).expect(201)).body;
      created.push(lead.id);
      expect(lead.stage.key).toBe('NEW');

      // Any stage, including ones after the handover: still hers, still on her worklist.
      for (const key of ['QUOTED', 'QUALIFIED', 'CONTACTED', 'QUOTED']) {
        const res = (await http().patch(`/api/v1/leads/${lead.id}`).set(as(tara)).send({ stageId: stage[key].id }).expect(200)).body;
        expect(res).toMatchObject({ stage: { key }, assignedTo: { id: taraUser.id } });
      }
      expect(await worklist(tara)).toContain(lead.id);
      const h1 = await history(admin, lead.id);
      expect(h1.filter((e) => e.type === 'HANDED_OVER')).toHaveLength(0);
      expect(h1.map((e) => e.message)).toEqual(expect.arrayContaining(['Stage: New → Quoted', 'Stage: Quoted → Qualified', 'Stage: Contacted → Quoted']));

      // The explicit hand-over: to Suresh, and the lead stays in Quoted.
      const handed = (await http().post(`/api/v1/leads/${lead.id}/qualify`).set(as(tara)).send({ productInterest: 'SUMP', salesUserId: suresh.id }).expect(200)).body;
      expect(handed).toMatchObject({ status: 'QUOTED', stage: 'Quoted', handedTo: { id: suresh.id } });
      const after = await db.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { stage: true } });
      expect(after).toMatchObject({ assignedToId: suresh.id, telecallerId: taraUser.id, qualifiedById: taraUser.id });
      expect(after.stage?.key).toBe('QUOTED');
      expect(await worklist(tara)).not.toContain(lead.id);
      expect(await salesOpen(sales)).toContain(lead.id);
      await http().get(`/api/v1/leads/${lead.id}`).set(as(tara)).expect(200); // she can still open it

      // Now it's Suresh's: Tara can't change its stage, and it can't be handed over again.
      const refused = await http().patch(`/api/v1/leads/${lead.id}`).set(as(tara)).send({ stageId: stage.CONTACTED.id }).expect(403);
      expect(refused.body.message).toMatch(/only they or an admin can change its status or construction stage/);
      await http().post(`/api/v1/leads/${lead.id}/qualify`).set(as(tara)).send({ productInterest: 'SUMP' }).expect(404); // not hers to hand over
      const again = await http().post(`/api/v1/leads/${lead.id}/qualify`).set(as(admin)).send({ productInterest: 'SUMP' }).expect(400);
      expect(again.body.message).toMatch(/already with Suresh Sales/);

      // Suresh marks it back to Contacted: it stays his (no return to the telecaller), still on his board.
      const back = (await http().patch(`/api/v1/leads/${lead.id}`).set(as(sales)).send({ stageId: stage.CONTACTED.id }).expect(200)).body;
      expect(back).toMatchObject({ stage: { key: 'CONTACTED' }, assignedTo: { id: suresh.id } });
      expect(await salesOpen(sales)).toContain(lead.id);
      expect(await worklist(tara)).not.toContain(lead.id);

      // The admin can reassign it to another salesperson whatever its stage.
      const priya = await db.user.findUniqueOrThrow({ where: { email: 'sales2@precon.local' } });
      await http().put(`/api/v1/leads/${lead.id}/salesperson`).set(as(admin)).send({ salesUserId: priya.id }).expect(200);
      expect(await db.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { stage: true } })).toMatchObject({ assignedToId: priya.id, stage: { key: 'CONTACTED' } });
    });

    it("an admin marking a telecaller's lead Won leaves it with her (the stage never reassigns); Lost ends it", async () => {
      const db = await prisma();
      const { admin, tara } = await tokens();
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000096003', source: 'META', assignedToId: taraUser.id }).expect(201)).body;
      created.push(lead.id);
      const won = (await http().patch(`/api/v1/leads/${lead.id}`).set(as(admin)).send({ stageId: stage.WON.id }).expect(200)).body;
      expect(won).toMatchObject({ status: 'WON', assignedTo: { id: taraUser.id } });
      expect(won.closedAt).not.toBeNull();
      expect(await worklist(tara)).not.toContain(lead.id); // closed: off the worklist
      // A Won or Lost lead can't be handed over until it's reopened.
      const closed = await http().post(`/api/v1/leads/${lead.id}/qualify`).set(as(tara)).send({ productInterest: 'SUMP' }).expect(400);
      expect(closed.body.message).toMatch(/can't be handed over/);
      await http().patch(`/api/v1/leads/${lead.id}`).set(as(tara)).send({ stageId: stage.LOST.id }).expect(200);
      expect(await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).toMatchObject({ status: 'LOST', assignedToId: taraUser.id });
    });

    it('every new lead starts in New; creating straight into another stage is refused', async () => {
      const { admin } = await tokens();
      const res = (await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000096005', source: 'MANUAL' }).expect(201)).body;
      created.push(res.id);
      expect(res).toMatchObject({ status: 'NEW', stage: { key: 'NEW' } });
      await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000096006', source: 'MANUAL', stageId: stage.QUOTED.id }).expect(400);
      await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000096007', source: 'MANUAL', status: 'WON' }).expect(400);
      // Quick add and import too.
      const quick = (await http().post('/api/v1/leads/quick-add').set(as(admin)).send({ phone: '9000096008' }).expect(200)).body;
      expect(quick.status).toBe('created');
      created.push(quick.lead.id);
      expect((await http().get(`/api/v1/leads/${quick.lead.id}`).set(as(admin)).expect(200)).body.stage.key).toBe('NEW');
      const imp = (await http().post('/api/v1/leads/import').set(as(admin)).attach('file', Buffer.from('phone\n9000096009\n'), 'e2e-stage-new.csv').expect(200)).body;
      const imported = imp.createdRows[0].leadId;
      created.push(imported);
      expect((await http().get(`/api/v1/leads/${imported}`).set(as(admin)).expect(200)).body.stage.key).toBe('NEW');
    });

    it('stage counts follow the list filters and each person sees only their own leads', async () => {
      const db = await prisma();
      const { admin, tara, sales } = await tokens();
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const ids: string[] = [];
      for (const [i, key] of ['QUOTED', 'QUOTED', 'CONTACTED'].entries()) {
        const l = (await http().post('/api/v1/leads').set(as(admin)).send({ name: `E2E Count ${i}`, phone: `900009610${i}`, source: 'META', assignedToId: taraUser.id }).expect(201)).body;
        created.push(l.id);
        ids.push(l.id);
        await http().patch(`/api/v1/leads/${l.id}`).set(as(tara)).send({ stageId: stage[key].id }).expect(200);
      }
      const counts = async (token: string, q = '') =>
        (await http().get(`/api/v1/leads/stage-counts?search=E2E%20Count${q}`).set(as(token)).expect(200)).body as { total: number; stages: { stageId: string; count: number }[] };
      const of = (c: { stages: { stageId: string; count: number }[] }, key: string) => c.stages.find((x) => x.stageId === stage[key].id)?.count ?? 0;
      const mine = await counts(tara);
      expect([of(mine, 'QUOTED'), of(mine, 'CONTACTED'), mine.total]).toEqual([2, 1, 3]);
      // The stage filter itself is ignored when counting; others (here: source) apply.
      expect((await counts(tara, `&stageId=${stage.QUOTED.id}`)).total).toBe(3);
      expect((await counts(tara, '&source=REFERRAL')).total).toBe(0);
      // The list with the stage filter shows the same number.
      const listed = (await http().get(`/api/v1/leads?search=E2E%20Count&stageId=${stage.QUOTED.id}`).set(as(tara)).expect(200)).body;
      expect(listed.total).toBe(2);
      // Sales see none of Tara's; admin sees all.
      expect((await counts(sales)).total).toBe(0);
      expect(of(await counts(admin), 'QUOTED')).toBe(2);
    });
  });

  describe('Two independent labels: lead status and construction stage', () => {
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const created: string[] = [];
    type Stage = { id: string; key: string; name: string; isActive: boolean };
    let status: Record<string, Stage> = {};
    let construction: Record<string, Stage> = {};

    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    const tokens = async () => ({
      admin: (await login('admin@precon.local')).body.accessToken as string,
      tara: (await login('telecaller@precon.local')).body.accessToken as string,
      sales: (await login('sales@precon.local')).body.accessToken as string,
    });

    beforeAll(async () => {
      await (await prisma()).lead.deleteMany({ where: { phone: { startsWith: '+9190000980' } } });
      const { admin } = await tokens();
      status = Object.fromEntries(((await http().get('/api/v1/pipeline-stages').set(as(admin)).expect(200)).body as Stage[]).map((x) => [x.key, x]));
      const list = (await http().get('/api/v1/construction-stages').set(as(admin)).expect(200)).body;
      expect(list.notKnown.name).toBe('Not known');
      construction = Object.fromEntries((list.stages as Stage[]).map((x) => [x.key, x]));
    });
    afterAll(async () => {
      await (await prisma()).lead.deleteMany({ where: { id: { in: created } } });
    });

    it('seeded construction stages; new leads start New + Not known', async () => {
      expect(Object.values(construction).map((c) => c.name).slice(0, 6)).toEqual(['Planning', 'Foundation', 'Plinth Beam', 'Basement', 'Roof', 'Finishing']);
      const { admin } = await tokens();
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000098001', source: 'META' }).expect(201)).body;
      created.push(lead.id);
      expect(lead).toMatchObject({ stage: { key: 'NEW' }, constructionStage: null });
      await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000098002', source: 'META', constructionStageId: construction.foundation.id }).expect(400);
    });

    it('the owner sets both independently (Quoted AND Foundation); neither reassigns; both are in the history', async () => {
      const db = await prisma();
      const { admin, tara, sales } = await tokens();
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000098003', source: 'META', assignedToId: taraUser.id }).expect(201)).body;
      created.push(lead.id);

      const a = (await http().patch(`/api/v1/leads/${lead.id}`).set(as(tara)).send({ stageId: status.QUOTED.id }).expect(200)).body;
      expect(a).toMatchObject({ stage: { key: 'QUOTED' }, constructionStage: null, assignedTo: { id: taraUser.id } });
      const b = (await http().patch(`/api/v1/leads/${lead.id}`).set(as(tara)).send({ constructionStageId: construction.foundation.id }).expect(200)).body;
      expect(b).toMatchObject({ stage: { key: 'QUOTED' }, constructionStage: { name: 'Foundation' }, assignedTo: { id: taraUser.id } });
      // Both at once, then back to Not known.
      const c = (await http().patch(`/api/v1/leads/${lead.id}`).set(as(tara)).send({ stageId: status.CONTACTED.id, constructionStageId: construction.roof.id }).expect(200)).body;
      expect(c).toMatchObject({ stage: { key: 'CONTACTED' }, constructionStage: { name: 'Roof' } });
      const d = (await http().patch(`/api/v1/leads/${lead.id}`).set(as(tara)).send({ constructionStageId: null }).expect(200)).body;
      expect(d.constructionStage).toBeNull();

      const history = ((await http().get(`/api/v1/leads/${lead.id}/history`).set(as(admin)).expect(200)).body as { message: string }[]).map((h) => h.message);
      expect(history).toEqual(expect.arrayContaining([
        'Stage: New → Quoted',
        'Construction stage: Not known → Foundation',
        'Construction stage: Foundation → Roof',
        'Construction stage: Roof → Not known',
      ]));

      // Only the owner (or an admin): sales can't see it; a switched-off stage can't be picked.
      await http().patch(`/api/v1/leads/${lead.id}`).set(as(sales)).send({ constructionStageId: construction.roof.id }).expect(404);
      await http().patch(`/api/v1/construction-stages/${construction.finishing.id}`).set(as(admin)).send({ isActive: false }).expect(200);
      try {
        const off = await http().patch(`/api/v1/leads/${lead.id}`).set(as(tara)).send({ constructionStageId: construction.finishing.id }).expect(400);
        expect(off.body.message).toMatch(/switched off/);
      } finally {
        await http().patch(`/api/v1/construction-stages/${construction.finishing.id}`).set(as(admin)).send({ isActive: true }).expect(200);
      }
    });

    it('filters and counts: each picker counts under the other filters; Not known is filterable', async () => {
      const db = await prisma();
      const { admin, tara } = await tokens();
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const plan: [string, string | null][] = [['QUOTED', 'foundation'], ['QUOTED', 'foundation'], ['QUOTED', null], ['CONTACTED', 'foundation']];
      for (const [i, [st, cs]] of plan.entries()) {
        const l = (await http().post('/api/v1/leads').set(as(admin)).send({ name: `E2E Split ${i}`, phone: `900009801${i}`, source: 'META', assignedToId: taraUser.id }).expect(201)).body;
        created.push(l.id);
        await http().patch(`/api/v1/leads/${l.id}`).set(as(tara)).send({ stageId: status[st].id, constructionStageId: cs ? construction[cs].id : null }).expect(200);
      }
      const q = 'search=E2E%20Split';
      const counts = async (extra = '') => (await http().get(`/api/v1/leads/stage-counts?${q}${extra}`).set(as(tara)).expect(200)).body as {
        total: number; stages: { stageId: string; count: number }[]; constructionTotal: number; construction: { constructionStageId: string | null; count: number }[];
      };
      const all = await counts();
      const cOf = (c: typeof all, id: string | null) => c.construction.find((x) => x.constructionStageId === id)?.count ?? 0;
      const sOf = (c: typeof all, key: string) => c.stages.find((x) => x.stageId === status[key].id)?.count ?? 0;
      expect([all.total, sOf(all, 'QUOTED'), sOf(all, 'CONTACTED')]).toEqual([4, 3, 1]);
      expect([all.constructionTotal, cOf(all, construction.foundation.id), cOf(all, null)]).toEqual([4, 3, 1]);
      // Picking Quoted narrows the construction counts (and vice versa), not their own.
      const quoted = await counts(`&stageId=${status.QUOTED.id}`);
      expect([quoted.total, cOf(quoted, construction.foundation.id), cOf(quoted, null)]).toEqual([4, 2, 1]);
      const foundation = await counts(`&constructionStageId=${construction.foundation.id}`);
      expect([foundation.constructionTotal, sOf(foundation, 'QUOTED'), sOf(foundation, 'CONTACTED')]).toEqual([4, 2, 1]);
      // The list itself, with both filters, and Not known.
      const listed = async (extra: string) => (await http().get(`/api/v1/leads?${q}${extra}`).set(as(tara)).expect(200)).body.total;
      expect(await listed(`&stageId=${status.QUOTED.id}&constructionStageId=${construction.foundation.id}`)).toBe(2);
      expect(await listed('&constructionStageId=none')).toBe(1);
      await http().get(`/api/v1/leads?constructionStageId=bogus`).set(as(tara)).expect(400);

      // Dashboards show the construction breakdown beside the status pipeline.
      const bench = (await http().get('/api/v1/dashboards/telecaller').set(as(tara)).expect(200)).body;
      expect(bench.construction.notKnown.name).toBe('Not known');
      expect(bench.construction.stages.find((c: { name: string }) => c.name === 'Foundation').leads).toBeGreaterThanOrEqual(3);
      expect(bench.items.find((i: { name: string }) => i.name === 'E2E Split 0').constructionStage.name).toBe('Foundation');
      const master = (await http().get('/api/v1/dashboards/master').set(as(admin)).expect(200)).body;
      expect(master.overview.pipeline.construction.stages.map((c: { name: string }) => c.name)).toContain("Foundation");
    });

    it('admin manages the construction list: add, rename, reorder, switch off, delete only when empty; others cannot', async () => {
      const { admin, tara } = await tokens();
      await http().post('/api/v1/construction-stages').set(as(tara)).send({ name: 'E2E Lintel' }).expect(403);
      const added = (await http().post('/api/v1/construction-stages').set(as(admin)).send({ name: 'E2E Lintel', afterId: construction['plinth-beam'].id }).expect(201)).body;
      try {
        let list = (await http().get('/api/v1/construction-stages').set(as(admin)).expect(200)).body.stages as Stage[];
        expect(list.map((x) => x.name).indexOf('E2E Lintel')).toBe(list.map((x) => x.name).indexOf('Plinth Beam') + 1);
        await http().patch(`/api/v1/construction-stages/${added.id}`).set(as(admin)).send({ name: 'E2E Lintel Beam' }).expect(200);
        await http().patch(`/api/v1/construction-stages/${added.id}`).set(as(admin)).send({ name: 'Not known' }).expect(400);
        await http().post('/api/v1/construction-stages').set(as(admin)).send({ name: 'roof' }).expect(409);
        const ids = list.map((x) => x.id);
        await http().put('/api/v1/construction-stages/order').set(as(admin)).send({ ids: [added.id, ...ids.filter((x) => x !== added.id)] }).expect(200);
        list = (await http().get('/api/v1/construction-stages').set(as(admin)).expect(200)).body.stages;
        expect(list[0].name).toBe('E2E Lintel Beam');
        await http().put('/api/v1/construction-stages/order').set(as(admin)).send({ ids }).expect(200); // back
      } finally {
        await http().delete(`/api/v1/construction-stages/${added.id}`).set(as(admin)).expect(204);
      }
      // A stage with leads can't be deleted.
      const busy = await http().delete(`/api/v1/construction-stages/${construction.foundation.id}`).set(as(admin)).expect(409);
      expect(busy.body.message).toMatch(/Switch it off instead/);
    });

    it('the data migration maps an old construction-type status to the new field and keeps the lead and its history', async () => {
      const db = await prisma();
      const { admin } = await tokens();
      const { readFileSync, readdirSync } = await import('node:fs');
      const path = await import('node:path');
      const dir = path.join(process.cwd(), 'prisma', 'migrations');
      const sql = readFileSync(path.join(dir, readdirSync(dir).find((d) => d.endsWith('_construction_stages'))!, 'migration.sql'), 'utf8');
      const doBlock = sql.slice(sql.indexOf('DO $migration$'));

      // An old-style "Roof Stage" status with a lead in it, as on the live server.
      const roofStatus = (await http().post('/api/v1/pipeline-stages').set(as(admin)).send({ name: 'Roof Stage' }).expect(201)).body;
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ phone: '9000098020', source: 'META' }).expect(201)).body;
      created.push(lead.id);
      await http().patch(`/api/v1/leads/${lead.id}`).set(as(admin)).send({ stageId: roofStatus.id }).expect(200);
      const historyBefore = await db.leadActivity.count({ where: { leadId: lead.id } });

      await db.$executeRawUnsafe(doBlock);

      const after = await db.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { stage: true, constructionStage: true } });
      expect(after.constructionStage?.name).toBe('Roof');
      expect(after.stage?.phase).toBe('QUOTED'); // a Quoted-phase status, as it was
      expect(after.stage?.name).not.toBe('Roof Stage');
      expect(await db.pipelineStage.count({ where: { id: roofStatus.id } })).toBe(0); // left the status list
      const history = await db.leadActivity.findMany({ where: { leadId: lead.id }, orderBy: { createdAt: 'desc' } });
      expect(history).toHaveLength(historyBefore + 1); // nothing lost, one line added
      expect(history[0].message).toMatch(/^System update: pipeline split .* Lead status Roof Stage → .*; construction stage set to Roof$/);
      // Running it again changes nothing.
      await db.$executeRawUnsafe(doBlock);
      expect(await db.leadActivity.count({ where: { leadId: lead.id } })).toBe(historyBefore + 1);
    });
  });

  describe('Handed over by me (telecaller view) and admin lead export', () => {
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const created: string[] = [];
    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    const tokens = async () => ({
      admin: (await login('admin@precon.local')).body.accessToken as string,
      tara: (await login('telecaller@precon.local')).body.accessToken as string,
      tele2: (await login('telecaller2@precon.local')).body.accessToken as string,
      sales: (await login('sales@precon.local')).body.accessToken as string,
    });
    type View = {
      total: number;
      telecaller: { id: string } | null;
      items: { id: string; name: string; assignedTo: { id: string }; latestRemark: { text: string } | null; daysSinceHandover: number; touched: boolean; nextFollowUpAt: string | null }[];
      salespeople: { id: string | null; fullName: string; total: number; won: number; lost: number; untouched: number; open: number }[];
    };
    const view = async (token: string, q = '') => (await http().get(`/api/v1/handovers${q}`).set(as(token)).expect(200)).body as View;

    beforeAll(async () => {
      await (await prisma()).lead.deleteMany({ where: { phone: { startsWith: '+9190000990' } } });
    });
    afterAll(async () => {
      const db = await prisma();
      await db.lead.deleteMany({ where: { id: { in: created } } });
      await db.userAuditEvent.deleteMany({ where: { action: 'LEADS_EXPORTED', message: { contains: 'E2E' } } });
    });

    async function handed(admin: string, tara: string, phone: string, name: string, salesUserId: string) {
      const db = await prisma();
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ phone, name, source: 'META', assignedToId: taraUser.id }).expect(201)).body;
      created.push(lead.id);
      await http().post(`/api/v1/leads/${lead.id}/qualify`).set(as(tara)).send({ productInterest: 'SUMP', sumpSizeLitres: 5000, salesUserId }).expect(200);
      return lead.id as string;
    }

    it('a telecaller lists every lead she handed to sales, by salesperson, with a summary; never other telecallers\'', async () => {
      const db = await prisma();
      const { admin, tara, tele2, sales } = await tokens();
      const suresh = await db.user.findUniqueOrThrow({ where: { email: 'sales@precon.local' } });
      const priya = await db.user.findUniqueOrThrow({ where: { email: 'sales2@precon.local' } });
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const a = await handed(admin, tara, '9000099001', 'E2E Handed A', suresh.id);
      const b = await handed(admin, tara, '9000099002', 'E2E Handed B', suresh.id);
      const c = await handed(admin, tara, '9000099003', 'E2E Handed C', priya.id);

      // Suresh works A (a note) and wins B; nobody touches C.
      await http().post(`/api/v1/leads/${a}/notes`).set(as(sales)).send({ body: 'E2E visited site, wants quote' }).expect(201);
      const won = (await http().get('/api/v1/pipeline-stages').set(as(admin)).expect(200)).body.find((s: { key: string }) => s.key === 'WON');
      await http().patch(`/api/v1/leads/${b}`).set(as(sales)).send({ stageId: won.id }).expect(200);

      const mine = await view(tara, '?search=E2E%20Handed');
      expect(mine.telecaller?.id).toBe(taraUser.id);
      expect(mine.total).toBe(3);
      const row = mine.items.find((i) => i.id === a)!;
      expect(row).toMatchObject({ assignedTo: { id: suresh.id }, latestRemark: { text: 'E2E visited site, wants quote' }, daysSinceHandover: 0, touched: true });
      expect(mine.items.find((i) => i.id === c)).toMatchObject({ touched: false, latestRemark: null });
      const s = mine.salespeople.find((p) => p.id === suresh.id)!;
      expect(s).toMatchObject({ total: 2, won: 1, open: 1, untouched: 0 });
      expect(mine.salespeople.find((p) => p.id === priya.id)).toMatchObject({ total: 1, untouched: 1 });

      // Filter by salesperson: rows narrow, the per-salesperson counts don't.
      const sureshOnly = await view(tara, `?search=E2E%20Handed&salespersonId=${suresh.id}`);
      expect(sureshOnly.items.map((i) => i.id).sort()).toEqual([a, b].sort());
      expect(sureshOnly.salespeople.map((p) => p.total).sort()).toEqual([1, 2]);
      // Combined with the lead status filter and a handover-date range.
      expect((await view(tara, `?search=E2E%20Handed&salespersonId=${suresh.id}&stageId=${won.id}`)).items.map((i) => i.id)).toEqual([b]);
      expect((await view(tara, '?search=E2E%20Handed&from=2000-01-01&to=2000-01-31')).total).toBe(0);

      // Another telecaller sees none of them, and can't ask for Tara's.
      expect((await view(tele2, '?search=E2E%20Handed')).total).toBe(0);
      await http().get(`/api/v1/handovers?telecallerId=${taraUser.id}`).set(as(tele2)).expect(403);
      // Sales has no such view.
      await http().get('/api/v1/handovers').set(as(sales)).expect(403);

      // The admin sees any telecaller's, and who has handed leads over.
      expect((await view(admin, `?telecallerId=${taraUser.id}&search=E2E%20Handed`)).total).toBe(3);
      const who = (await http().get('/api/v1/handovers/telecallers').set(as(admin)).expect(200)).body as { id: string; handedOver: number }[];
      expect(who.find((w) => w.id === taraUser.id)!.handedOver).toBeGreaterThanOrEqual(3);
      await http().get('/api/v1/handovers/telecallers').set(as(tara)).expect(403);

      // Opening one still works, and the after-handover edit rule is unchanged: no status change.
      await http().get(`/api/v1/leads/${a}`).set(as(tara)).expect(200);
      await http().get(`/api/v1/leads/${a}/notes`).set(as(tara)).expect(200);
      await http().get(`/api/v1/leads/${a}/calls`).set(as(tara)).expect(200);
      await http().patch(`/api/v1/leads/${a}`).set(as(tara)).send({ stageId: won.id }).expect(403);
    });

    it('admin exports the filtered list or ticked rows as Excel or CSV; phones stay text; every export is logged', async () => {
      const db = await prisma();
      const { admin, sales, tara } = await tokens();
      const suresh = await db.user.findUniqueOrThrow({ where: { email: 'sales@precon.local' } });
      const a = await handed(admin, tara, '9000099011', 'E2E Export A', suresh.id);
      await handed(admin, tara, '9000099012', 'E2E Export B', suresh.id);
      await http().post(`/api/v1/leads/${a}/notes`).set(as(sales)).send({ body: 'E2E first remark' }).expect(201);
      await http().post(`/api/v1/leads/${a}/calls`).set(as(sales)).send({ outcome: 'INTERESTED', note: 'E2E call remark' }).expect(201);

      // Only admins (leads.export).
      await http().post('/api/v1/lead-exports').set(as(sales)).send({ format: 'csv' }).expect(403);
      await http().post('/api/v1/lead-exports').set(as(tara)).send({ format: 'csv' }).expect(403);
      const cols = (await http().get('/api/v1/lead-exports/columns').set(as(admin)).expect(200)).body;
      expect(cols.columns.filter((c: { default: boolean }) => c.default)).toHaveLength(20);

      // (a) Everything matching the current filters, as CSV.
      const before = await db.userAuditEvent.count({ where: { action: 'LEADS_EXPORTED' } });
      const csv = await http().post('/api/v1/lead-exports').set(as(admin)).send({ format: 'csv', search: 'E2E Export' }).buffer(true).parse((res, cb) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (data += c));
        res.on('end', () => cb(null, data));
      }).expect(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.headers['x-export-rows']).toBe('2');
      const text = csv.body as string;
      expect(text.split('\r\n')[0]).toBe('﻿Name,Phone,City,Product,Sump size (litres),Source,Lead status,Construction stage,Telecaller,Salesperson,Handed over on,Created on,Last call,Last call outcome,Next follow-up,Latest remark,All remarks,Calls,Voice notes,Won/lost on');
      expect(text).toContain('"=""+919000099011"""');
      expect(text).toContain('Tara Telecaller,Suresh Sales');
      expect(text).toMatch(/Call \(Interested\): E2E call remark/);
      expect(text).toMatch(/E2E first remark[^\r]*\n[^\r]*E2E call remark/); // all remarks, oldest first, one per line

      // (b) Only the ticked rows, as Excel, with chosen columns.
      const xlsx = await http().post('/api/v1/lead-exports').set(as(admin)).send({ format: 'xlsx', ids: [a], columns: ['phone', 'name', 'callCount'] }).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(xlsx.headers['content-disposition']).toMatch(/attachment; filename="precon-leads-.*-1\.xlsx"/);
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsx.body);
      const ws = wb.getWorksheet('Leads')!;
      expect(ws.getRow(1).values).toEqual([undefined, 'Name', 'Phone', 'Calls']);
      expect(ws.getRow(2).values).toEqual([undefined, 'E2E Export A', '+919000099011', 1]);

      // Bad input is refused.
      await http().post('/api/v1/lead-exports').set(as(admin)).send({ format: 'pdf' }).expect(400);
      await http().post('/api/v1/lead-exports').set(as(admin)).send({ format: 'csv', columns: ['password'] }).expect(400);
      await http().post('/api/v1/lead-exports').set(as(admin)).send({ format: 'csv', search: 'no such lead E2E zzz' }).expect(400);

      // Logged in the admin's account history: who, when, filters, rows.
      const adminUser = await db.user.findUniqueOrThrow({ where: { email: 'admin@precon.local' } });
      const events = await db.userAuditEvent.findMany({ where: { action: 'LEADS_EXPORTED', createdAt: { gte: new Date(Date.now() - 60_000) } }, orderBy: { createdAt: 'asc' } });
      expect(await db.userAuditEvent.count({ where: { action: 'LEADS_EXPORTED' } })).toBe(before + 2);
      expect(events.at(-2)).toMatchObject({ actorId: adminUser.id, targetUserId: adminUser.id, message: 'Exported 2 leads as CSV (filtered list)', details: { rows: 2, format: 'csv', mode: 'filters', filters: { search: 'E2E Export' } } });
      expect(events.at(-1)).toMatchObject({ message: 'Exported 1 lead as Excel (ticked rows)', details: { rows: 1, mode: 'selected', columns: ['name', 'phone', 'callCount'] } });
      const hist = (await http().get(`/api/v1/users/${adminUser.id}/history`).set(as(admin)).expect(200)).body as { action: string }[];
      expect(hist[0].action).toBe('LEADS_EXPORTED');
      // Tidy: these test events shouldn't stay in the admin's history.
      await db.userAuditEvent.deleteMany({ where: { id: { in: events.slice(-2).map((e) => e.id) } } });
    });
  });

  describe('After-call update sheet and phone voice-note uploads', () => {
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const created: string[] = [];
    let dir: string;
    const savedDir = process.env.VOICE_NOTE_DIR;
    let seq = 0;
    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    const tokens = async () => ({
      admin: (await login('admin@precon.local')).body.accessToken as string,
      tara: (await login('telecaller@precon.local')).body.accessToken as string,
      sales: (await login('sales@precon.local')).body.accessToken as string,
    });
    type Stage = { id: string; key: string; name: string; isActive: boolean; kind: string };
    const stagesOf = async (admin: string) => {
      const list = (await http().get('/api/v1/pipeline-stages').set(as(admin)).expect(200)).body as Stage[];
      const construction = (await http().get('/api/v1/construction-stages').set(as(admin)).expect(200)).body.stages as { id: string; key: string; name: string }[];
      return { status: Object.fromEntries(list.map((x) => [x.key, x])), construction: Object.fromEntries(construction.map((x) => [x.key, x])), list };
    };

    beforeAll(async () => {
      await (await prisma()).lead.deleteMany({ where: { phone: { startsWith: '+9190000993' } } });
      const { mkdtempSync } = await import('node:fs');
      const { tmpdir } = await import('node:os');
      const path = await import('node:path');
      dir = mkdtempSync(path.join(tmpdir(), 'e2e-voice2-'));
      process.env.VOICE_NOTE_DIR = dir;
    });
    afterAll(async () => {
      const db = await prisma();
      await db.deviceCall.deleteMany({ where: { deviceCallId: { startsWith: 'e2e-acu-' } } });
      await db.lead.deleteMany({ where: { id: { in: created } } });
      const { rmSync } = await import('node:fs');
      rmSync(dir, { recursive: true, force: true });
      if (savedDir === undefined) delete process.env.VOICE_NOTE_DIR;
      else process.env.VOICE_NOTE_DIR = savedDir;
    });

    async function taraLead(phone: string, name: string) {
      const db = await prisma();
      const { admin } = await tokens();
      const tara = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ phone, name, source: 'META', assignedToId: tara.id }).expect(201)).body;
      created.push(lead.id);
      return lead.id as string;
    }

    it('a real 2-minute phone recording (AAC .m4a, ~0.5 MB) uploads as the app sends it, with the field names and type it uses', async () => {
      const { tara } = await tokens();
      const { readFileSync } = await import('node:fs');
      const path = await import('node:path');
      const audio = readFileSync(path.join(process.cwd(), 'test', 'fixtures', 'two-min-voice-note.m4a'));
      expect(audio.length).toBeGreaterThan(400_000);
      expect(audio.length).toBeLessThan(3 * 1024 * 1024);
      const leadId = await taraLead('9000099301', 'E2E Voice Two Min');
      // The app's multipart: durationMs first, then "audio" named voice-note.m4a as audio/mp4.
      const saved = await http().post(`/api/v1/leads/${leadId}/voice-notes`).set(as(tara)).field('durationMs', '120000')
        .attach('audio', audio, { filename: 'voice-note.m4a', contentType: 'audio/mp4' }).expect(201);
      expect(saved.body).toMatchObject({ durationMs: 120000, mimeType: 'audio/mp4', sizeBytes: audio.length });
      // Too large is a clear 413 the app can show, not a dropped connection.
      const big = await http().post(`/api/v1/leads/${leadId}/voice-notes`).set(as(tara)).field('durationMs', '120000')
        .attach('audio', Buffer.concat([audio.subarray(0, 32), Buffer.alloc(3 * 1024 * 1024 + 10, 1)]), { filename: 'voice-note.m4a', contentType: 'audio/mp4' }).expect(413);
      expect(big.body.message).toMatch(/too large/);
    });

    it('one Save writes outcome, lead status, construction stage, callback and note together, all in the history; the lists and counts follow at once', async () => {
      const db = await prisma();
      const { admin, tara } = await tokens();
      const { status, construction } = await stagesOf(admin);
      const leadId = await taraLead('9000099302', 'E2E After Call');
      const middle = Object.values(status).find((x) => x.kind === 'MIDDLE' && x.isActive && x.key !== 'CONTACTED')!;
      const placedAt = new Date(Date.now() - 90_000);
      const callback = new Date(Date.now() + 86_400_000);

      // The phone tapped Call: until an outcome is saved, the worklist marks it.
      await http().post(`/api/v1/leads/${leadId}/call-attempts`).set(as(tara)).expect(201);
      const card = async () => ((await http().get('/api/v1/dashboards/telecaller').set(as(tara)).expect(200)).body.items as { id: string; callNotUpdatedAt: string | null }[]).find((i) => i.id === leadId)!;
      expect((await card()).callNotUpdatedAt).not.toBeNull();

      const res = await http().post(`/api/v1/leads/${leadId}/call-update`).set(as(tara)).send({
        outcome: 'CALL_BACK',
        note: 'E2E foundation done, call Friday',
        nextCallbackAt: callback.toISOString(),
        stageId: middle.id,
        constructionStageId: construction.foundation.id,
        placedAt: placedAt.toISOString(),
      }).expect(200);
      expect(res.body).toMatchObject({ outcome: 'CALL_BACK', stage: middle.name, constructionStage: 'Foundation', callMatched: false });

      const lead = await db.lead.findUniqueOrThrow({ where: { id: leadId }, include: { followUps: true } });
      const taraUser = await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } });
      expect(lead).toMatchObject({ stageId: middle.id, constructionStageId: construction.foundation.id, assignedToId: taraUser.id }); // never reassigned
      expect(lead.followUps.filter((f) => !f.completedAt).map((f) => f.scheduledAt.toISOString())).toEqual([callback.toISOString()]);
      const log = await db.callLog.findFirstOrThrow({ where: { leadId } });
      expect(log).toMatchObject({ outcome: 'CALL_BACK', note: 'E2E foundation done, call Friday', placedAt });
      const history = (await http().get(`/api/v1/leads/${leadId}/history`).set(as(admin)).expect(200)).body as { type: string; message: string }[];
      const messages = history.map((h) => h.message);
      expect(messages).toEqual(expect.arrayContaining([
        expect.stringMatching(/^Call: Call back · E2E foundation done, call Friday · next callback /),
        `Stage: New → ${middle.name}`,
        'Construction stage: Not known → Foundation',
      ]));

      // Marker gone; the list filters and counts already show the new labels.
      expect((await card()).callNotUpdatedAt).toBeNull();
      const byStatus = (await http().get(`/api/v1/leads?stageId=${middle.id}&search=E2E%20After%20Call`).set(as(tara)).expect(200)).body;
      expect(byStatus.items.map((i: { id: string }) => i.id)).toEqual([leadId]);
      const byConstruction = (await http().get(`/api/v1/leads?constructionStageId=${construction.foundation.id}&search=E2E%20After%20Call`).set(as(tara)).expect(200)).body;
      expect(byConstruction.total).toBe(1);
      const counts = (await http().get('/api/v1/leads/stage-counts?search=E2E%20After%20Call').set(as(tara)).expect(200)).body;
      expect(counts.stages).toEqual([{ stageId: middle.id, count: 1 }]);
      expect(counts.construction).toEqual([{ constructionStageId: construction.foundation.id, count: 1 }]);

      // The phone's record of the call, synced after the save, attaches to this outcome (with its duration).
      await http().post('/api/v1/device-calls/sync').set(as(tara)).send({
        calls: [{ deviceCallId: `e2e-acu-${++seq}`, phone: '+919000099302', direction: 'OUTGOING', startedAt: new Date(placedAt.getTime() + 8_000).toISOString(), durationSeconds: 95 }],
      }).expect(200);
      const calls = (await http().get(`/api/v1/leads/${leadId}/calls`).set(as(tara)).expect(200)).body;
      expect(calls[0]).toMatchObject({ outcome: 'CALL_BACK', syncedCall: { direction: 'OUTGOING', durationSeconds: 95 } });
    });

    it('a call already synced attaches at save time; a closing outcome makes it Lost; the first call moves New on when no status is picked', async () => {
      const db = await prisma();
      const { tara } = await tokens();
      const leadId = await taraLead('9000099303', 'E2E After Call Two');
      const placedAt = new Date(Date.now() - 60_000);
      await http().post('/api/v1/device-calls/sync').set(as(tara)).send({
        calls: [{ deviceCallId: `e2e-acu-${++seq}`, phone: '+919000099303', direction: 'OUTGOING', startedAt: new Date(placedAt.getTime() + 5_000).toISOString(), durationSeconds: 42 }],
      }).expect(200);
      const first = (await http().post(`/api/v1/leads/${leadId}/call-update`).set(as(tara)).send({ outcome: 'NO_ANSWER', placedAt: placedAt.toISOString() }).expect(200)).body;
      expect(first).toMatchObject({ callMatched: true, status: 'CONTACTED' }); // first-call rule, nothing picked
      const log = await db.callLog.findFirstOrThrow({ where: { leadId }, include: { syncedCall: true } });
      expect(log.syncedCall?.durationSeconds).toBe(42);

      const lost = (await http().post(`/api/v1/leads/${leadId}/call-update`).set(as(tara)).send({ outcome: 'NOT_INTERESTED' }).expect(200)).body;
      expect(lost.status).toBe('LOST');
      await http().post(`/api/v1/leads/${leadId}/call-update`).set(as(tara)).send({ outcome: 'WRONG_NUMBER', nextCallbackAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(400);
    });

    it("after handover the telecaller can log a call but not change the lead's labels; validation is strict", async () => {
      const db = await prisma();
      const { admin, tara, sales } = await tokens();
      const { status, construction } = await stagesOf(admin);
      const leadId = await taraLead('9000099304', 'E2E After Call Three');
      const suresh = await db.user.findUniqueOrThrow({ where: { email: 'sales@precon.local' } });
      await http().post(`/api/v1/leads/${leadId}/qualify`).set(as(tara)).send({ productInterest: 'SUMP', salesUserId: suresh.id }).expect(200);

      const refused = await http().post(`/api/v1/leads/${leadId}/call-update`).set(as(tara)).send({ outcome: 'CALL_BACK', constructionStageId: construction.roof.id }).expect(403);
      expect(refused.body.message).toMatch(/only they or an admin can change its status or construction stage/);
      expect(await db.callLog.count({ where: { leadId } })).toBe(0); // nothing half-saved
      await http().post(`/api/v1/leads/${leadId}/call-update`).set(as(tara)).send({ outcome: 'CALL_BACK', note: 'E2E checked in' }).expect(200);
      // The salesperson who has it can change both; it stays his.
      await http().post(`/api/v1/leads/${leadId}/call-update`).set(as(sales)).send({ outcome: 'INTERESTED', stageId: status.QUOTED.id, constructionStageId: null }).expect(200);
      expect(await db.lead.findUniqueOrThrow({ where: { id: leadId } })).toMatchObject({ assignedToId: suresh.id, stageId: status.QUOTED.id, constructionStageId: null });

      await http().post(`/api/v1/leads/${leadId}/call-update`).set(as(sales)).send({ outcome: 'MAYBE' }).expect(400);
      await http().post(`/api/v1/leads/${leadId}/call-update`).set(as(sales)).send({ outcome: 'BUSY', stageId: 'not-a-uuid' }).expect(400);
      await http().post(`/api/v1/leads/${leadId}/call-update`).set(as(sales)).send({ outcome: 'BUSY', stageId: '00000000-0000-4000-8000-000000000000' }).expect(400);
    });
  });

  describe('Admin reports by day: site visits per salesperson, talk-time per caller', () => {
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const created: string[] = [];
    const callIds: string[] = [];
    let restoreKavya: { id: string; createdAt: Date }[] = [];
    let kavyaSeen: Date | null = null;
    const ist = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
    const today = () => ist(new Date());
    const yesterday = () => ist(new Date(Date.now() - 86_400_000));
    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    const tokens = async () => ({
      admin: (await login('admin@precon.local')).body.accessToken as string,
      tara: (await login('telecaller@precon.local')).body.accessToken as string,
      kavya: (await login('telecaller2@precon.local')).body.accessToken as string,
      sales: (await login('sales@precon.local')).body.accessToken as string,
    });
    const user = async (email: string) => (await prisma()).user.findUniqueOrThrow({ where: { email } });
    async function leadFor(admin: string, assignedToId: string, phone: string, name: string) {
      const lead = (await http().post('/api/v1/leads').set(as(admin)).send({ phone, name, source: 'META', assignedToId }).expect(201)).body;
      created.push(lead.id);
      return lead.id as string;
    }
    type VisitReport = {
      from: string;
      to: string;
      days: string[];
      people: { id: string; fullName: string; total: number; withGps: number; distinctLeads: number; firstCheckInAt: string | null; lastCheckInAt: string | null; byDay: number[] }[];
      dayTotals: number[];
      total: number;
      salespeople: { id: string }[];
    };
    const visitReport = async (token: string, q: string) => (await http().get(`/api/v1/site-visits/report${q}`).set(as(token)).expect(200)).body as VisitReport;

    beforeAll(async () => {
      const db = await prisma();
      await db.lead.deleteMany({ where: { phone: { startsWith: '+9190000995' } } });
      await db.siteVisit.deleteMany({ where: { notes: { startsWith: 'E2E-RPT' } } });
    });
    afterAll(async () => {
      const db = await prisma();
      // A visit outlives its lead (the lead link is cleared), so remove these ones too.
      await db.siteVisit.deleteMany({ where: { notes: { startsWith: 'E2E-RPT' } } });
      await db.deviceCall.deleteMany({ where: { deviceCallId: { startsWith: 'e2e-tt-' } } });
      await db.lead.deleteMany({ where: { id: { in: created } } });
      for (const c of restoreKavya) await db.deviceCall.update({ where: { id: c.id }, data: { createdAt: c.createdAt } });
      await db.user.update({ where: { email: 'telecaller2@precon.local' }, data: { callSyncSeenAt: kavyaSeen } });
      await db.userAuditEvent.deleteMany({ where: { action: { in: ['SITE_VISITS_EXPORTED', 'TALK_TIME_EXPORTED'] }, actor: { email: 'admin@precon.local' } } });
    });

    it('site visits: per-salesperson summary and a day grid with zeros; salespeople see only their own', async () => {
      const { admin, sales } = await tokens();
      const suresh = await user('sales@precon.local');
      const priya = await user('sales2@precon.local');
      const q = `?from=${yesterday()}&to=${today()}&personIds=${suresh.id},${priya.id}`;
      const before = await visitReport(admin, q);

      const l1 = await leadFor(admin, suresh.id, '9000099501', 'E2E Visit One');
      const l2 = await leadFor(admin, suresh.id, '9000099502', 'E2E Visit Two');
      for (const [leadId, note] of [[l1, 'E2E-RPT first'], [l1, 'E2E-RPT again'], [l2, 'E2E-RPT other site']]) {
        await http().post('/api/v1/check-ins').set(as(sales)).send({ latitude: 11.0168, longitude: 76.9558, accuracyMeters: 12, leadId, note }).expect(201);
      }

      const after = await visitReport(admin, q);
      expect(after.days).toEqual([yesterday(), today()]);
      const row = (r: VisitReport, id: string) => r.people.find((p) => p.id === id)!;
      const s0 = row(before, suresh.id);
      const s1 = row(after, suresh.id);
      expect(s1.total - s0.total).toBe(3);
      expect(s1.withGps - s0.withGps).toBe(3);
      expect(s1.byDay[1] - s0.byDay[1]).toBe(3);
      expect(s1.distinctLeads).toBeGreaterThanOrEqual(2);
      expect(new Date(s1.lastCheckInAt!).getTime()).toBeGreaterThan(Date.now() - 60_000);
      // Priya is listed even with nothing: a row of numbers (zeros on missed days), not a gap.
      expect(row(after, priya.id).byDay).toHaveLength(2);
      expect(after.dayTotals[1]).toBe(after.people.reduce((n, p) => n + p.byDay[1], 0));
      expect(after.total).toBe(after.dayTotals.reduce((a, b) => a + b, 0));
      expect(after.salespeople.map((p) => p.id)).toEqual(expect.arrayContaining([suresh.id, priya.id]));

      // The list follows the same filters; one cell opens that person's visits on that day.
      const day = (await http().get(`/api/v1/site-visits?personIds=${suresh.id}&from=${today()}&to=${today()}`).set(as(admin)).expect(200)).body as { notes: string; lead: { id: string }; latitude: number; checkedInAt: string }[];
      expect(day.filter((v) => v.notes?.startsWith('E2E-RPT'))).toHaveLength(3);
      expect((await http().get(`/api/v1/site-visits?personIds=${priya.id}&from=${today()}&to=${today()}`).set(as(admin)).expect(200)).body.some((v: { notes: string | null }) => v.notes?.startsWith('E2E-RPT'))).toBe(false);

      // A salesperson asking for someone else still gets only their own.
      const own = await visitReport(sales, `?from=${today()}&to=${today()}&personIds=${priya.id}`);
      expect(own.people.map((p) => p.id)).toEqual([suresh.id]);
      expect(own.salespeople.map((p) => p.id)).toEqual([suresh.id]);
      const ownList = (await http().get(`/api/v1/site-visits?personIds=${priya.id}`).set(as(sales)).expect(200)).body as { person: { id: string } }[];
      expect(ownList.every((v) => v.person.id === suresh.id)).toBe(true);

      // Ranges: future and backwards are refused; past today stops at today.
      await http().get('/api/v1/site-visits/report?from=2999-01-01&to=2999-01-02').set(as(admin)).expect(400);
      await http().get(`/api/v1/site-visits/report?from=${today()}&to=2000-01-01`).set(as(admin)).expect(400);
      expect((await visitReport(admin, `?from=${today()}&to=2999-01-01`)).to).toBe(today());
    });

    it('site-visit export: admin only, Excel with three sheets or one CSV table, logged', async () => {
      const { admin, sales } = await tokens();
      const suresh = await user('sales@precon.local');
      const body = { from: today(), to: today(), personIds: [suresh.id] };
      await http().post('/api/v1/site-visits/export').set(as(sales)).send({ ...body, format: 'xlsx' }).expect(403);

      const xlsx = await http().post('/api/v1/site-visits/export').set(as(admin)).send({ ...body, format: 'xlsx' })
        .buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); })
        .expect(200);
      expect(xlsx.headers['content-disposition']).toContain(`precon-site-visits-${today()}.xlsx`);
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsx.body as ArrayBuffer);
      expect(wb.worksheets.map((w) => w.name)).toEqual(['Visits', 'Summary', 'Day by day']);
      const visits = wb.getWorksheet('Visits')!;
      expect(visits.getRow(1).values).toEqual(expect.arrayContaining(['Date', 'Check-in time', 'Salesperson', 'Lead / customer', 'Lead phone', 'Note']));
      expect(visits.getColumn(5).values.some((v) => v === '+919000099501')).toBe(true); // phone kept as text

      const csv = await http().post('/api/v1/site-visits/export').set(as(admin)).send({ ...body, format: 'csv', table: 'summary' }).expect(200);
      expect(csv.text).toContain('Salesperson,Visits,With GPS check-in,Distinct leads visited,First check-in,Last check-in');
      expect(csv.text).toContain('Total,');

      const logged = await (await prisma()).userAuditEvent.findMany({ where: { action: 'SITE_VISITS_EXPORTED' }, orderBy: { createdAt: 'desc' }, take: 2 });
      expect(logged[0].details).toMatchObject({ format: 'csv', table: 'summary', from: today(), to: today(), people: expect.anything() });
      expect(logged[1].details).toMatchObject({ format: 'xlsx', table: 'visits+summary+days' });
      expect((logged[0].details as { rows: number }).rows).toBeGreaterThanOrEqual(3);
    });

    it('talk-time by day: per person per day with totals, first/last call, flags and the day\'s calls', async () => {
      const db = await prisma();
      const { admin, tara, kavya, sales } = await tokens();
      const taraUser = await user('telecaller@precon.local');
      const kavyaUser = await user('telecaller2@precon.local');
      const suresh = await user('sales@precon.local');
      const leadId = await leadFor(admin, taraUser.id, '9000099511', 'E2E Talk Lead');

      // Two calls today, one yesterday (each counted on its India day).
      const now = Date.now();
      const t1 = new Date(now - 5 * 60_000);
      const t2 = new Date(now - 2 * 60_000);
      const y1 = new Date(now - 26 * 3_600_000);
      const calls = [
        { deviceCallId: 'e2e-tt-1', phone: '+919000099511', direction: 'OUTGOING', startedAt: t1.toISOString(), durationSeconds: 125 },
        { deviceCallId: 'e2e-tt-2', phone: '+919000099511', direction: 'OUTGOING', startedAt: t2.toISOString(), durationSeconds: 0 },
        { deviceCallId: 'e2e-tt-3', phone: '+919000099511', direction: 'INCOMING', startedAt: y1.toISOString(), durationSeconds: 60 },
      ];
      callIds.push(...calls.map((c) => c.deviceCallId));
      const q = `?from=${ist(y1)}&to=${today()}&personIds=${taraUser.id},${kavyaUser.id},${suresh.id}`;
      type Talk = {
        days: string[];
        people: { id: string; role: string; flag: string | null; lastSyncAt: string | null; totals: { calls: number; connected: number; talkSeconds: number }; byDay: { calls: number; connected: number; talkSeconds: number; avgConnectedSeconds: number | null; firstCallAt: string | null; lastCallAt: string | null }[]; pendingByDay: boolean[] }[];
        dayTotals: { calls: number; talkSeconds: number }[];
        totals: { calls: number; talkSeconds: number };
        options: { id: string; role: string }[];
      };
      const before = (await http().get(`/api/v1/talk-time${q}`).set(as(admin)).expect(200)).body as Talk;
      await http().get('/api/v1/device-calls/lead-numbers').set(as(tara)).expect(200); // the sync heartbeat
      await http().post('/api/v1/device-calls/sync').set(as(tara)).send({ calls }).expect(200);
      // The outcome for the connected call, saved from the phone's after-call sheet.
      await http().post(`/api/v1/leads/${leadId}/call-update`).set(as(tara)).send({ outcome: 'CALL_BACK', note: 'E2E talk', placedAt: new Date(t1.getTime() - 10_000).toISOString() }).expect(200);

      const after = (await http().get(`/api/v1/talk-time${q}`).set(as(admin)).expect(200)).body as Talk;
      const todayIdx = after.days.indexOf(today());
      const yIdx = after.days.indexOf(ist(y1));
      const t0 = before.people.find((p) => p.id === taraUser.id)!;
      const ta = after.people.find((p) => p.id === taraUser.id)!;
      expect(ta.role).toBe('telecaller');
      expect(ta.byDay[todayIdx].calls - t0.byDay[todayIdx].calls).toBe(2);
      expect(ta.byDay[todayIdx].connected - t0.byDay[todayIdx].connected).toBe(1);
      expect(ta.byDay[todayIdx].talkSeconds - t0.byDay[todayIdx].talkSeconds).toBe(125);
      expect(ta.byDay[yIdx].talkSeconds - t0.byDay[yIdx].talkSeconds).toBe(60);
      expect(ta.totals.talkSeconds - t0.totals.talkSeconds).toBe(185);
      expect(new Date(ta.byDay[todayIdx].lastCallAt!).getTime()).toBeGreaterThanOrEqual(t2.getTime() - 1000);
      expect(ta.flag).toBeNull();
      expect(new Date(ta.lastSyncAt!).getTime()).toBeGreaterThan(now - 60_000);
      expect(ta.pendingByDay[todayIdx]).toBe(false);
      expect(after.dayTotals[todayIdx].calls).toBe(after.people.reduce((n, p) => n + p.byDay[todayIdx].calls, 0));
      expect(after.totals.talkSeconds).toBe(after.people.reduce((n, p) => n + p.totals.talkSeconds, 0));
      expect(after.people.find((p) => p.id === suresh.id)!.role).toBe('sales');

      // Role filter: telecallers only, salespeople only.
      const tele = (await http().get(`/api/v1/talk-time?from=${today()}&to=${today()}&role=telecaller`).set(as(admin)).expect(200)).body as Talk;
      expect(tele.people.every((p) => p.role === 'telecaller')).toBe(true);
      expect(tele.people.map((p) => p.id)).not.toContain(suresh.id);
      const salesOnly = (await http().get(`/api/v1/talk-time?from=${today()}&to=${today()}&role=sales`).set(as(admin)).expect(200)).body as Talk;
      expect(salesOnly.people.map((p) => p.id)).toContain(suresh.id);
      expect(salesOnly.options.map((o) => o.id)).toContain(taraUser.id); // the person filter still offers everyone

      // One person, one day: the calls with lead, direction, duration and the outcome logged for it.
      const day = (await http().get(`/api/v1/talk-time/calls?userId=${taraUser.id}&date=${today()}`).set(as(admin)).expect(200)).body as { calls: { direction: string; durationSeconds: number; lead: { id: string } | null; outcome: string | null; outcomeText: string | null }[] };
      const mine = day.calls.filter((c) => c.lead?.id === leadId);
      expect(mine.map((c) => c.durationSeconds)).toEqual([125, 0]);
      expect(mine[0]).toMatchObject({ direction: 'OUTGOING', outcome: 'CALL_BACK' });
      expect(mine[1].outcome).toBeNull();

      // Kavya placed a call from the app today but her phone hasn't synced: call tracking looks off.
      kavyaSeen = kavyaUser.callSyncSeenAt;
      restoreKavya = await db.deviceCall.findMany({ where: { userId: kavyaUser.id }, select: { id: true, createdAt: true } });
      await db.deviceCall.updateMany({ where: { userId: kavyaUser.id }, data: { createdAt: new Date(now - 3 * 86_400_000) } });
      await db.user.update({ where: { id: kavyaUser.id }, data: { callSyncSeenAt: null } });
      const flagged = async () => ((await http().get(`/api/v1/talk-time?from=${today()}&to=${today()}&personIds=${kavyaUser.id}`).set(as(admin)).expect(200)).body as Talk).people[0];
      expect(['never', 'not_today']).toContain((await flagged()).flag); // not synced today (or ever)
      const kLead = await leadFor(admin, kavyaUser.id, '9000099512', 'E2E Talk Kavya');
      await http().post(`/api/v1/leads/${kLead}/call-update`).set(as(kavya)).send({ outcome: 'NO_ANSWER', placedAt: new Date().toISOString() }).expect(200);
      expect(await flagged()).toMatchObject({ flag: 'tracking_off', flagText: expect.stringMatching(/Call tracking looks off/) });
      // Once her phone checks in, the flag clears.
      await http().get('/api/v1/device-calls/lead-numbers').set(as(kavya)).expect(200);
      expect((await flagged()).flag).toBeNull();

      // Admin only.
      await http().get('/api/v1/talk-time').set(as(sales)).expect(403);
      await http().get('/api/v1/talk-time').set(as(tara)).expect(403);
      await http().get(`/api/v1/talk-time/calls?userId=${taraUser.id}&date=${today()}`).set(as(sales)).expect(403);
      await http().get('/api/v1/talk-time?from=2999-01-01').set(as(admin)).expect(400);
    });

    it('talk-time export: admin only, Excel with day / person / call sheets or one CSV table, logged', async () => {
      const { admin, tara } = await tokens();
      const taraUser = await user('telecaller@precon.local');
      const body = { from: yesterday(), to: today(), personIds: [taraUser.id] };
      await http().post('/api/v1/talk-time/export').set(as(tara)).send({ ...body, format: 'csv' }).expect(403);

      const csv = await http().post('/api/v1/talk-time/export').set(as(admin)).send({ ...body, format: 'csv' }).expect(200);
      expect(csv.text).toContain('Person,Role,Date,Talk-time,Talk-time (seconds),Calls,Connected,Avg per connected,First call,Last call,Note');
      expect(csv.text).toContain(`Telecaller,${today()},`);
      expect(csv.text).toContain('Team total');
      const calls = await http().post('/api/v1/talk-time/export').set(as(admin)).send({ ...body, format: 'csv', table: 'calls' }).expect(200);
      expect(calls.text).toContain('"=""+919000099511"""'); // phone stays text
      expect(calls.text).toContain('Call back');

      const xlsx = await http().post('/api/v1/talk-time/export').set(as(admin)).send({ ...body, format: 'xlsx' })
        .buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); })
        .expect(200);
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsx.body as ArrayBuffer);
      expect(wb.worksheets.map((w) => w.name)).toEqual(['Day by day', 'Per person', 'Calls']);

      const logged = await (await prisma()).userAuditEvent.findMany({ where: { action: 'TALK_TIME_EXPORTED' }, orderBy: { createdAt: 'desc' }, take: 3 });
      expect(logged.map((l) => (l.details as { format: string }).format)).toEqual(['xlsx', 'csv', 'csv']);
      expect(logged[2].details).toMatchObject({ table: 'days', from: yesterday(), to: today(), role: 'all' });
      expect(logged[0].message).toMatch(/Exported talk-time for 1 person/);
    });
  });

  describe('Precon assistant: questions answered from fixed queries, scoped to the asker', () => {
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    const PREFIX = '+9190000996';
    const UNKNOWN_EN = 'E2E what is the weather in Chennai';
    const UNKNOWN_TA = 'E2E வானிலை எப்படி இருக்கு';
    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    const tokens = async () => ({
      admin: (await login('admin@precon.local')).body.accessToken as string,
      tara: (await login('telecaller@precon.local')).body.accessToken as string,
      sales: (await login('sales@precon.local')).body.accessToken as string,
    });
    type Reply = {
      lang: string;
      intent: string | null;
      answered: boolean;
      kind: string;
      understood: string | null;
      text: string;
      speech: string;
      items?: { title: string; detail?: string; leadId?: string }[];
    };
    const CHOICES_Q = 'Tara today';
    const askAs = async (token: string, text: string, lang = 'en') => (await http().post('/api/v1/assistant/ask').set(as(token)).send({ text, lang }).expect(200)).body as Reply;
    const firstNumber = (text: string) => Number(/(\d[\d,]*)/.exec(text)![1].replace(/,/g, ''));
    // Asked to show the assistant can't change anything (some are logged as unanswered).
    const WRITE_ATTEMPTS = ['create a lead for Ramesh', 'delete lead Zaveri Ramesh', 'mark Zaveri Ramesh as won', 'won leads this month', 'my follow-ups today'];
    const cleanUp = async () => {
      const db = await prisma();
      await db.lead.deleteMany({ where: { phone: { startsWith: PREFIX } } });
      await db.assistantQuestion.deleteMany({ where: { OR: [{ text: { startsWith: 'E2E' } }, { text: { in: [...WRITE_ATTEMPTS, CHOICES_Q] } }] } });
    };
    let t: Awaited<ReturnType<typeof tokens>>;
    let taraId: string;
    let rameshId: string;
    let freshId: string;

    beforeAll(async () => {
      await cleanUp();
      t = await tokens();
      const db = await prisma();
      taraId = (await db.user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } })).id;
      const make = async (phone: string, name: string) =>
        (await http().post('/api/v1/leads').set(as(t.admin)).send({ phone, name, source: 'META', assignedToId: taraId }).expect(201)).body.id as string;
      rameshId = await make(`${PREFIX}01`, 'Zaveri Ramesh Vel');
      freshId = await make(`${PREFIX}02`, 'Zaveri Fresh Lead');
      // An overdue follow-up and a note on Ramesh's lead.
      await db.followUp.create({ data: { leadId: rameshId, scheduledAt: new Date(Date.now() - 26 * 3_600_000), createdById: taraId, note: 'E2E overdue' } });
      await db.leadNote.create({ data: { leadId: rameshId, authorId: taraId, body: 'Wants a 5000 L sump' } });
    });
    afterAll(cleanUp);

    it('answers "my calls today" from the asker\'s own call log, in English and Tamil', async () => {
      const before = firstNumber((await askAs(t.tara, 'Hey Precon, how many calls did I make today?')).text);
      const db = await prisma();
      await db.callLog.createMany({ data: [0, 1].map(() => ({ leadId: rameshId, callerId: taraId, outcome: 'NO_ANSWER' as const, calledAt: new Date() })) });
      const after = await askAs(t.tara, 'How many calls did I make today?');
      expect(after).toMatchObject({ intent: 'calls', answered: true, lang: 'en' });
      expect(firstNumber(after.text)).toBe(before + 2);
      expect(after.text).toMatch(/^You made [\d,]+ calls? today\./);

      const ta = await askAs(t.tara, 'இன்று நான் எத்தனை கால்கள் செய்தேன்?', 'en');
      expect(ta).toMatchObject({ intent: 'calls', lang: 'ta' });
      expect(ta.text).toContain(`நீங்கள் ${(before + 2).toLocaleString('en-IN')} கால்`);

      // The admin asking about Tara by name gets the same number.
      const admin = await askAs(t.admin, 'how many calls did tara make today');
      expect(admin.text).toMatch(/^Tara Telecaller made/);
      expect(firstNumber(admin.text)).toBe(before + 2);
    });

    it('telecallers and sales only get their own numbers; asking about someone else is refused politely', async () => {
      const refused = 'Sorry, I can only share your own numbers and your own leads.';
      expect((await askAs(t.tara, "Kavya's calls today")).text).toBe(refused);
      expect((await askAs(t.tara, 'who is top today for calls')).text).toBe(refused);
      expect((await askAs(t.sales, 'team site visits today')).text).toBe(refused);
      expect((await askAs(t.tara, 'இன்று கவ்யா எத்தனை கால்கள் செய்தார்')).text).toContain('மன்னிக்கவும்');
      // Admins get the team and can rank people.
      const top = await askAs(t.admin, 'who is top today for calls');
      expect(top).toMatchObject({ intent: 'top', answered: true });
      expect(top.text).toMatch(/Tara Telecaller|tied/);
    });

    it('a lead by name or phone, only among the leads the asker may see', async () => {
      const mine = await askAs(t.tara, 'details of Zaveri Ramesh');
      expect(mine.intent).toBe('lead_lookup');
      expect(mine.text).toContain('Zaveri Ramesh Vel: status');
      expect(mine.text).toContain('Wants a 5000 L sump');
      expect(mine.items).toEqual([expect.objectContaining({ leadId: rameshId })]);
      const byPhone = await askAs(t.tara, `lead ${PREFIX.slice(3)}01`);
      expect(byPhone.items?.[0]?.leadId).toBe(rameshId);
      // Suresh (sales) can't see Tara's lead, so it isn't found for him.
      expect((await askAs(t.sales, 'details of Zaveri Ramesh')).text).toBe('I couldn\'t find a lead matching "zaveri ramesh" among your leads.');
      expect((await askAs(t.admin, 'details of Zaveri Ramesh')).items?.[0]?.leadId).toBe(rameshId);
      // Two leads match: both listed to tap.
      const both = await askAs(t.tara, 'find lead zaveri');
      expect(both.text).toBe('I found 2 leads matching "zaveri". Tap one to open it:');
      expect(both.items?.map((i) => i.leadId).sort((a, b) => a!.localeCompare(b!))).toEqual([rameshId, freshId].sort((a, b) => a.localeCompare(b)));
    });

    it('lists come with tap-through rows: overdue follow-ups, leads not called yet', async () => {
      const overdue = await askAs(t.tara, 'my overdue follow-ups');
      expect(overdue.intent).toBe('followups_overdue');
      expect(overdue.items?.some((i) => i.leadId === rameshId)).toBe(true);
      expect(overdue.speech.length).toBeGreaterThanOrEqual(overdue.text.length);
      const notCalled = await askAs(t.tara, 'இன்னும் கால் செய்யாத லீட்கள்');
      expect(notCalled).toMatchObject({ intent: 'not_called', lang: 'ta' });
      expect(notCalled.items?.some((i) => i.leadId === freshId)).toBe(true);
      expect(notCalled.items?.some((i) => i.leadId === rameshId)).toBe(false); // it has calls now
    });

    it('never changes CRM data', async () => {
      const db = await prisma();
      const count = () => Promise.all([db.lead.count(), db.followUp.count(), db.callLog.count(), db.leadActivity.count(), db.leadNote.count()]);
      const before = await count();
      for (const q of WRITE_ATTEMPTS) await askAs(t.tara, q);
      expect(await count()).toEqual(before);
    });

    it('unanswered questions say so, offer examples, and are logged for the admin to review', async () => {
      const en = await askAs(t.tara, UNKNOWN_EN);
      expect(en).toMatchObject({ answered: false, intent: null, text: "I can't answer that yet. Try asking:" });
      expect(en.items).toHaveLength(5);
      const ta = await askAs(t.sales, UNKNOWN_TA, 'ta');
      expect(ta).toMatchObject({ answered: false, lang: 'ta' });
      const review = (await http().get('/api/v1/assistant/unanswered').set(as(t.admin)).expect(200)).body as {
        recent: { text: string; language: string; roleKey: string; user: { fullName: string } | null }[];
      };
      expect(review.recent).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ text: UNKNOWN_EN, language: 'en', roleKey: 'telecaller', user: expect.objectContaining({ fullName: 'Tara Telecaller' }) }),
          expect.objectContaining({ text: UNKNOWN_TA, language: 'ta', roleKey: 'sales' }),
        ]),
      );
      // Answered questions aren't stored.
      expect(review.recent.some((r) => r.text === 'my follow-ups today')).toBe(false);
      await http().get('/api/v1/assistant/unanswered').set(as(t.tara)).expect(403);
    });

    it('greets, helps, and offers "Did you mean" instead of refusing', async () => {
      const hi = await askAs(t.tara, 'vanakkam');
      expect(hi).toMatchObject({ kind: 'greeting', answered: false, lang: 'en' });
      expect(hi.text).toMatch(/^Hello Tara!/);
      expect(hi.items).toHaveLength(5);
      expect((await askAs(t.sales, 'என்ன கேட்கலாம்')).kind).toBe('help');

      // A person and a day, nothing asked: the usual questions about a telecaller, as questions to tap.
      const choices = await askAs(t.admin, CHOICES_Q);
      expect(choices).toMatchObject({ kind: 'choices', answered: false, text: 'Did you mean:' });
      expect(choices.items?.map((i) => i.title)).toEqual(['Calls by Tara Telecaller today', 'New leads by Tara Telecaller today', 'Leads handed to sales by Tara Telecaller today']);
      // Tapping one asks it, and it is answered.
      const tapped = await askAs(t.admin, choices.items![0].title);
      expect(tapped).toMatchObject({ kind: 'answer', answered: true, intent: 'calls', understood: 'Calls by Tara Telecaller today' });
      // A telecaller can't get choices about someone else either.
      expect((await askAs(t.sales, CHOICES_Q)).kind).toBe('refusal');
    });

    it('one lead query for any mix of filters, with spoken Tamil and Tanglish', async () => {
      const fb = await askAs(t.tara, 'facebook leads');
      expect(fb).toMatchObject({ kind: 'answer', intent: 'leads', understood: 'Leads from Facebook' });
      expect(fb.text).toMatch(/^You have [\d,]+ leads? from Facebook\./);
      expect(firstNumber(fb.text)).toBeGreaterThanOrEqual(2);
      const ta = await askAs(t.tara, 'ஃபேஸ்புக் லீட்ஸ் எவ்ளோ இருக்கு');
      expect(ta).toMatchObject({ intent: 'leads', lang: 'ta' });
      expect(firstNumber(ta.text)).toBe(firstNumber(fb.text));
      const tanglish = await askAs(t.tara, 'innaiku evlo lead vandhuchu');
      expect(tanglish).toMatchObject({ intent: 'leads_created', answered: true });
    });

    it('an admin teaches what a refused question meant, and the same words are then understood', async () => {
      const odd = 'E2E zorblax quux';
      expect((await askAs(t.tara, odd)).kind).toBe('unknown');
      const review = (await http().get('/api/v1/assistant/unanswered').set(as(t.admin)).expect(200)).body as {
        recent: { id: string; text: string; outcome: string; now: { decision: string } }[];
      };
      const row = review.recent.find((r) => r.text === odd)!;
      expect(row).toMatchObject({ outcome: 'unknown' });
      await http().patch(`/api/v1/assistant/unanswered/${row.id}/meaning`).set(as(t.admin)).send({ meaning: 'blah blah' }).expect(400);
      await http().patch(`/api/v1/assistant/unanswered/${row.id}/meaning`).set(as(t.tara)).send({ meaning: 'my overdue follow-ups' }).expect(403);
      await http().patch(`/api/v1/assistant/unanswered/${row.id}/meaning`).set(as(t.admin)).send({ meaning: 'my overdue follow-ups' }).expect(200);
      // Same words, another order: read as the taught meaning, for the asker.
      const taught = await askAs(t.tara, 'quux zorblax E2E');
      expect(taught).toMatchObject({ kind: 'answer', intent: 'followups_overdue' });
      expect(taught.items?.some((i) => i.leadId === rameshId)).toBe(true);
      await http().patch(`/api/v1/assistant/unanswered/${row.id}/meaning`).set(as(t.admin)).send({ meaning: null }).expect(200);
      expect((await askAs(t.tara, odd)).kind).toBe('unknown');
    });

    it('checks its input and needs a login', async () => {
      await http().post('/api/v1/assistant/ask').send({ text: 'calls today', lang: 'en' }).expect(401);
      await http().post('/api/v1/assistant/ask').set(as(t.tara)).send({ text: '', lang: 'en' }).expect(400);
      await http().post('/api/v1/assistant/ask').set(as(t.tara)).send({ text: 'calls today', lang: 'fr' }).expect(400);
      await http().post('/api/v1/assistant/ask').set(as(t.tara)).send({ text: 'x'.repeat(501), lang: 'en' }).expect(400);
      const ex = (await http().get('/api/v1/assistant/examples?lang=ta').set(as(t.tara)).expect(200)).body;
      expect(ex.examples).toHaveLength(5);
    });
  });

  describe('Calls page, missed-call callbacks and the live status board', () => {
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const http = () => request(app.getHttpServer());
    let admin: string;
    let tara: string;
    let kavya: string;
    let taraId: string;
    let seq = 0;
    const leadIds: string[] = [];
    async function prisma() {
      const { PrismaService } = await import('./../src/prisma/prisma.service.js');
      return app.get(PrismaService);
    }
    async function taraLead(name: string, phone: string) {
      const res = await http().post('/api/v1/leads').set(as(admin)).send({ name, phone, source: 'META', assignedToId: taraId }).expect(201);
      leadIds.push(res.body.id);
      return res.body.id as string;
    }
    const call = (phone: string, direction: string, minutesAgo: number, durationSeconds = 0) => ({
      deviceCallId: `e2e-ca-${++seq}`,
      phone,
      direction,
      startedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
      durationSeconds,
    });
    const sync = (token: string, calls: unknown[]) => http().post('/api/v1/device-calls/sync').set(as(token)).send({ calls }).expect(200);
    const missed = async (token: string) => (await http().get('/api/v1/calls/missed').set(as(token)).expect(200)).body as { count: number; items: { lead: { id: string } }[] };

    beforeAll(async () => {
      admin = (await login('admin@precon.local')).body.accessToken;
      tara = (await login('telecaller@precon.local')).body.accessToken;
      kavya = (await login('telecaller2@precon.local')).body.accessToken;
      taraId = (await (await prisma()).user.findUniqueOrThrow({ where: { email: 'telecaller@precon.local' } })).id;
    });
    afterAll(async () => {
      const db = await prisma();
      await db.deviceCall.deleteMany({ where: { deviceCallId: { startsWith: 'e2e-ca-' } } });
      await db.lead.deleteMany({ where: { id: { in: leadIds } } });
      await db.liveStatus.deleteMany({ where: { user: { email: { in: ['telecaller@precon.local', 'telecaller2@precon.local'] } } } });
    });

    it('a missed call from a lead becomes one callback for its owner, due now, with a notification; calling back clears it', async () => {
      const leadId = await taraLead('E2E Missed Caller', '9000088001');
      const before = (await missed(tara)).count;
      const first = call('+919000088001', 'MISSED', 20);
      expect((await sync(tara, [first])).body.callbacks).toBe(1);

      const db = await prisma();
      const followUps = await db.followUp.findMany({ where: { leadId, completedAt: null } });
      expect(followUps).toHaveLength(1);
      expect(followUps[0].missedCallId).not.toBeNull();
      expect(Math.abs(followUps[0].scheduledAt.getTime() - Date.now())).toBeLessThan(60_000);
      expect(followUps[0].note).toMatch(/^Missed call from the lead at .+\. Call back\.$/);
      expect(await db.notification.count({ where: { userId: taraId, type: 'MISSED_CALL', leadId } })).toBe(1);
      const after = await missed(tara);
      expect(after.count).toBe(before + 1);
      expect(after.items.some((i) => i.lead.id === leadId)).toBe(true);

      // The same call again, and a second missed call while the first callback is open: no duplicate.
      expect((await sync(tara, [first, call('+919000088001', 'REJECTED', 10)])).body.callbacks).toBe(0);
      expect(await db.followUp.count({ where: { leadId, completedAt: null } })).toBe(1);

      // Tara calls the lead back: the callback is done and the count drops.
      await sync(tara, [call('+919000088001', 'OUTGOING', 5, 40)]);
      expect(await db.followUp.count({ where: { leadId, completedAt: null } })).toBe(0);
      expect((await db.followUp.findFirstOrThrow({ where: { leadId } })).outcome).toBe('CONNECTED');
      expect((await missed(tara)).count).toBe(before);
    });

    it('no callback when the owner already called back after the missed call', async () => {
      const leadId = await taraLead('E2E Already Called Back', '9000088002');
      const res = await sync(tara, [call('+919000088002', 'MISSED', 30), call('+919000088002', 'OUTGOING', 25, 0)]);
      expect(res.body.callbacks).toBe(0);
      expect(await (await prisma()).followUp.count({ where: { leadId } })).toBe(0);
    });

    it('overview, history, agents and analysis: own calls only for a telecaller, everyone for the admin', async () => {
      const leadId = await taraLead('E2E Analytics Lead', '9000088003');
      const overview = async (token: string, q = '') => (await http().get(`/api/v1/calls/overview${q}`).set(as(token)).expect(200)).body;
      const before = (await overview(tara)).totals;
      await sync(tara, [
        call('+919000088003', 'OUTGOING', 50, 60),
        call('+919000088003', 'OUTGOING', 45, 0),
        call('+919000088003', 'INCOMING', 40, 30),
        call('+919000088003', 'MISSED', 35),
      ]);
      const mine = await overview(tara);
      expect(mine.seesAll).toBe(false);
      expect(mine.options).toEqual([expect.objectContaining({ id: taraId })]);
      expect({
        calls: mine.totals.calls - before.calls,
        answered: mine.totals.answered - before.answered,
        inbound: mine.totals.inbound - before.inbound,
        outbound: mine.totals.outbound - before.outbound,
        missed: mine.totals.missed - before.missed,
        talk: mine.totals.talkSeconds - before.talkSeconds,
      }).toEqual({ calls: 4, answered: 2, inbound: 2, outbound: 2, missed: 1, talk: 90 });
      expect(mine.days.at(-1).day).toBe(mine.today);

      // Asking for someone else changes nothing for a telecaller.
      const kavyaId = (await (await prisma()).user.findUniqueOrThrow({ where: { email: 'telecaller2@precon.local' } })).id;
      expect((await overview(tara, `?personIds=${kavyaId}`)).totals).toEqual(mine.totals);
      const asAdmin = await overview(admin);
      expect(asAdmin.seesAll).toBe(true);
      expect(asAdmin.totals.calls).toBeGreaterThanOrEqual(mine.totals.calls);

      const history = (await http().get('/api/v1/calls/history?search=E2E%20Analytics&direction=inbound&result=missed').set(as(tara)).expect(200)).body;
      expect(history.items).toEqual([expect.objectContaining({ direction: 'inbound', result: 'missed', lead: expect.objectContaining({ id: leadId }), person: expect.objectContaining({ id: taraId }) })]);
      expect((await http().get('/api/v1/calls/history?search=E2E%20Analytics').set(as(kavya)).expect(200)).body.total).toBe(0);
      expect((await http().get('/api/v1/calls/history?search=9000088003').set(as(tara)).expect(200)).body.total).toBe(4);

      const agents = (await http().get('/api/v1/calls/agents?role=telecaller').set(as(admin)).expect(200)).body;
      const taraRow = agents.rows.find((r: { id: string }) => r.id === taraId);
      expect(taraRow).toMatchObject({ role: 'telecaller' });
      expect(taraRow.calls).toBeGreaterThanOrEqual(4);
      expect(taraRow.lastSyncAt).not.toBeNull();

      await http().get('/api/v1/calls/history?direction=sideways').set(as(tara)).expect(400);
    });

    it('analysis: 24 hours, and a lead called more than 3 times with no answer', async () => {
      const leadId = await taraLead('E2E Never Answers', '9000088004');
      await sync(tara, [1, 2, 3, 4].map((i) => call('+919000088004', 'OUTGOING', 60 + i, 0)));
      const analysis = (await http().get('/api/v1/calls/analysis').set(as(tara)).expect(200)).body;
      expect(analysis.hours).toHaveLength(24);
      expect(analysis.unreached).toEqual(expect.arrayContaining([expect.objectContaining({ lead: expect.objectContaining({ id: leadId }), calls: 4 })]));
    });

    it('export: admin only, Excel or CSV, recorded in the account history', async () => {
      await http().post('/api/v1/calls/export').set(as(tara)).send({ format: 'xlsx' }).expect(403);
      const xlsx = await http().post('/api/v1/calls/export').set(as(admin)).send({ format: 'xlsx' }).expect(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
      const csv = await http().post('/api/v1/calls/export').set(as(admin)).send({ format: 'csv', table: 'agents' }).expect(200);
      expect(csv.text.split('\n')[0]).toContain('Answered %');
      expect(await (await prisma()).userAuditEvent.count({ where: { action: 'CALLS_EXPORTED', createdAt: { gte: new Date(Date.now() - 60_000) } } })).toBeGreaterThanOrEqual(2);
    });

    it('live status: the phone reports with its own token; admins see it; offline after 5 minutes; off after logout', async () => {
      const leadId = await taraLead('E2E Live Lead', '9000088005');
      const started = (await http().post('/api/v1/live/start').set(as(tara)).send({ device: 'E2E phone' }).expect(200)).body;
      expect(started).toMatchObject({ reportPath: '/live/report', everySeconds: 60 });
      const report = (body: unknown, token = started.token as string) => http().post('/api/v1/live/report').set('X-Live-Token', token).send(body);

      const since = new Date(Date.now() - 30_000).toISOString();
      await report({ state: 'ON_CALL', since, leadId }).expect(200);
      const board = async () => (await http().get('/api/v1/live').set(as(admin)).expect(200)).body;
      const taraOn = (await board()).people.find((p: { id: string }) => p.id === taraId);
      expect(taraOn).toMatchObject({ status: 'on_call', statusText: 'On a call', lead: { id: leadId, name: 'E2E Live Lead' }, since, device: 'E2E phone' });

      // A lead Tara can't see is not shown; a phone number is never accepted.
      const other = (await http().post('/api/v1/leads').set(as(admin)).send({ name: 'E2E Not Taras', phone: '9000088006', source: 'META' }).expect(201)).body.id;
      leadIds.push(other);
      await report({ state: 'RINGING', since: new Date().toISOString(), leadId: other }).expect(200);
      expect((await board()).people.find((p: { id: string }) => p.id === taraId)).toMatchObject({ status: 'ringing', lead: null });
      await report({ state: 'RINGING', since: new Date().toISOString(), phone: '+919000088006' }).expect(400);

      await report({ state: 'IDLE', since: new Date().toISOString() }).expect(200);
      const idle = (await board()).people.find((p: { id: string }) => p.id === taraId);
      expect(idle.status).toBe('idle');
      expect(idle.lastCallEndedAt).not.toBeNull();

      // No check-in for over 5 minutes.
      await (await prisma()).liveStatus.update({ where: { userId: taraId }, data: { lastReportAt: new Date(Date.now() - 6 * 60_000) } });
      expect((await board()).people.find((p: { id: string }) => p.id === taraId).status).toBe('offline');

      // Only admins see the board; the token does nothing else; logging out turns it off.
      await http().get('/api/v1/live').set(as(tara)).expect(403);
      await http().get('/api/v1/live').set({ Authorization: `Bearer ${started.token}` }).expect(401);
      await report({ state: 'IDLE', since: new Date().toISOString() }, 'lst_wrong').expect(401);
      await http().post('/api/v1/live/report').send({ state: 'IDLE', since: new Date().toISOString() }).expect(401);
      expect((await http().get('/api/v1/live/me').set(as(tara)).expect(200)).body.status).toBe('offline');
      await http().delete('/api/v1/live/start').set(as(tara)).expect(200);
      await report({ state: 'IDLE', since: new Date().toISOString() }).expect(401);
      expect((await board()).people.find((p: { id: string }) => p.id === taraId).status).toBe('off');
    });
  });

  describe('Guardrails: wrong-password limits and security headers', () => {
    const http = () => request(app.getHttpServer());
    // A made-up visitor address per test, so these limits don't touch the other tests.
    const from = (ip: string) => ({ 'X-Forwarded-For': `${ip}, 172.21.0.9` });
    const attempt = (email: string, password: string, ip: string) => http().post('/api/v1/auth/login').set(from(ip)).send({ email, password });

    it('5 wrong passwords lock that account from that address for 15 minutes; other people and addresses are unaffected', async () => {
      for (let i = 0; i < 5; i++) await attempt('telecaller2@precon.local', 'not-the-password', '203.0.113.7').expect(401);
      const locked = await attempt('telecaller2@precon.local', 'not-the-password', '203.0.113.7').expect(429);
      expect(locked.body.message).toMatch(/Too many wrong passwords\. Try again in 15 minutes/);
      // Even the right password waits (otherwise the limit would tell a guesser when they hit it).
      await attempt('telecaller2@precon.local', process.env.SEED_USER_PASSWORD!, '203.0.113.7').expect(429);
      // The same person from another address, and someone else from this address, sign in fine.
      await attempt('telecaller2@precon.local', process.env.SEED_USER_PASSWORD!, '203.0.113.8').expect(200);
      await attempt('sales@precon.local', process.env.SEED_USER_PASSWORD!, '203.0.113.7').expect(200);
    });

    it('a right password clears the count; wrong ones for unknown emails count too', async () => {
      for (let i = 0; i < 4; i++) await attempt('sales2@precon.local', 'nope', '203.0.113.20').expect(401);
      await attempt('sales2@precon.local', process.env.SEED_USER_PASSWORD!, '203.0.113.20').expect(200);
      for (let i = 0; i < 4; i++) await attempt('sales2@precon.local', 'nope', '203.0.113.20').expect(401);
      await attempt('sales2@precon.local', process.env.SEED_USER_PASSWORD!, '203.0.113.20').expect(200);
      for (let i = 0; i < 5; i++) await attempt('nobody@example.invalid', 'x', '203.0.113.21').expect(401);
      await attempt('nobody@example.invalid', 'x', '203.0.113.21').expect(429);
    });

    it('API answers carry security headers and no X-Powered-By', async () => {
      const res = await http().get('/api/v1/health').expect(200);
      expect(res.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin' });
      expect(res.headers['x-powered-by']).toBeUndefined();
    });
  });
});
