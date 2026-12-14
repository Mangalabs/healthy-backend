import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { PrismaService } from './../src/database/prisma.service';

/** Remédios: agenda com vários horários, registro por dose e meta do dia. */
describe('Remédios (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  async function signUp(label: string): Promise<string> {
    const email = `e2e.meds.${label}.${Date.now()}.${Math.floor(Math.random() * 1e6)}@example.com`;
    emails.push(email);
    const res = await http()
      .post('/api/v1/auth/register')
      .send({ email, password: 'Teste12345', name: `E2E ${label}` })
      .expect(201);
    return res.body.data.accessToken as string;
  }

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const get = (token: string, path: string) =>
    http().get(`/api/v1${path}`).set(auth(token));
  const post = (token: string, path: string, body: object) =>
    http().post(`/api/v1${path}`).set(auth(token)).send(body);
  const patch = (token: string, path: string, body: object) =>
    http().patch(`/api/v1${path}`).set(auth(token)).send(body);

  const base = { name: 'Vitamina D', dosage: '1 cápsula', stockCount: 10 };
  const create = async (token: string, extra: object = {}) =>
    (await post(token, '/medications', { ...base, ...extra }).expect(201)).body
      .data;
  const stockOf = async (token: string): Promise<number> =>
    (await get(token, '/medications').expect(200)).body.data[0].stockCount;
  const logDose = (
    token: string,
    id: string,
    status: string,
    scheduledFor?: string,
  ) =>
    post(token, `/medications/${id}/log`, {
      status,
      scheduledFor,
      loggedAt: new Date().toISOString(),
    });
  const medicationTask = async (token: string) => {
    const day = (await get(token, '/goals/today').expect(200)).body.data;
    return {
      dayKey: day.dayKey as string,
      task: (
        day.tasks as { key: string; current: number; target: number }[]
      ).find((t) => t.key === 'medication'),
    };
  };

  it('aceita vários horários, dias da semana e dia do mês', async () => {
    const token = await signUp('agenda');

    const daily = await create(token, { times: ['20:00', '08:00'] });
    expect(daily.times).toEqual(['08:00', '20:00']);
    expect(daily.timeOfDay).toBe('08:00');
    expect(daily.frequency).toBe('DAILY');

    const weekly = await create(token, {
      frequency: 'WEEKLY',
      times: ['09:00'],
      weekdays: [5, 1],
    });
    expect(weekly.weekdays).toEqual([1, 5]);

    const monthly = await create(token, {
      frequency: 'MONTHLY',
      times: ['09:00'],
      monthDay: 31,
      weekdays: [1],
    });
    expect(monthly.monthDay).toBe(31);
    expect(monthly.weekdays).toEqual([]);

    // Cliente antigo, com um horário só.
    const old = await create(token, { timeOfDay: '07:30' });
    expect(old.times).toEqual(['07:30']);
  });

  it('recusa agenda incompleta', async () => {
    const token = await signUp('invalida');
    const bad = [
      { frequency: 'WEEKLY', times: ['09:00'] },
      { frequency: 'WEEKLY', times: ['09:00'], weekdays: [] },
      { frequency: 'WEEKLY', times: ['09:00'], weekdays: [8] },
      { frequency: 'MONTHLY', times: ['09:00'] },
      { frequency: 'SEMPRE', times: ['09:00'] },
      { times: [] },
      { times: ['25:00'] },
      { times: ['09:00', '09:00'] },
    ];
    for (const extra of bad) {
      await post(token, '/medications', { ...base, ...extra }).expect(400);
    }
  });

  it('a mesma dose enviada duas vezes conta uma só', async () => {
    const token = await signUp('dose');
    const med = await create(token, { times: ['08:00', '20:00'] });
    const slot = '2026-12-14T08:00';

    const first = await logDose(token, med.id, 'TAKEN', slot).expect(201);
    const again = await logDose(token, med.id, 'TAKEN', slot).expect(201);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(await stockOf(token)).toBe(9);

    // Um "ignorar" que chega atrasado não desfaz a dose tomada.
    const late = await logDose(token, med.id, 'SKIPPED', slot).expect(201);
    expect(late.body.data.status).toBe('TAKEN');

    // Já o contrário vale: ignorou e depois tomou.
    await logDose(token, med.id, 'SKIPPED', '2026-12-14T20:00').expect(201);
    const took = await logDose(
      token,
      med.id,
      'TAKEN',
      '2026-12-14T20:00',
    ).expect(201);
    expect(took.body.data.status).toBe('TAKEN');
    expect(await stockOf(token)).toBe(8);

    const logs = (await get(token, '/medications/logs').expect(200)).body.data;
    expect(logs).toHaveLength(2);
    await logDose(token, med.id, 'TAKEN', 'amanhã cedo').expect(400);
  });

  it('estoque zerado não impede confirmar a dose', async () => {
    const token = await signUp('estoque');
    const med = await create(token, { stockCount: 0 });
    await logDose(token, med.id, 'TAKEN', '2026-12-14T08:00').expect(201);
    expect(await stockOf(token)).toBe(0);
  });

  it('editar muda a agenda e só então reinicia a contagem', async () => {
    const token = await signUp('editar');
    const med = await create(token, { times: ['08:00'] });

    const renamed = await patch(token, `/medications/${med.id}`, {
      ...base,
      name: 'Vitamina D3',
      times: ['08:00'],
    }).expect(200);
    expect(renamed.body.data.name).toBe('Vitamina D3');
    expect(renamed.body.data.scheduledSince).toBe(med.scheduledSince);

    const moved = await patch(token, `/medications/${med.id}`, {
      ...base,
      stockCount: 30,
      times: ['09:00', '21:00'],
    }).expect(200);
    expect(moved.body.data.times).toEqual(['09:00', '21:00']);
    expect(moved.body.data.stockCount).toBe(30);
    expect(moved.body.data.scheduledSince).not.toBe(med.scheduledSince);

    const other = await signUp('intruso');
    await patch(other, `/medications/${med.id}`, base).expect(404);
  });

  it('a meta do dia conta cada horário', async () => {
    const token = await signUp('meta');
    await patch(token, '/profile', { trackedModules: ['MEDICATION'] }).expect(
      200,
    );
    const med = await create(token, { times: ['08:00', '20:00'] });

    const { dayKey, task } = await medicationTask(token);
    expect(task).toMatchObject({ current: 0, target: 2 });

    await logDose(token, med.id, 'TAKEN', `${dayKey}T08:00`).expect(201);
    expect((await medicationTask(token)).task).toMatchObject({
      current: 1,
      target: 2,
    });

    await logDose(token, med.id, 'TAKEN', `${dayKey}T20:00`).expect(201);
    expect((await medicationTask(token)).task).toMatchObject({
      current: 2,
      target: 2,
    });
  });
});
