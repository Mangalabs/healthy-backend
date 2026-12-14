import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { PrismaService } from './../src/database/prisma.service';

/** Jejum intermitente: rotas, migração e o efeito na meta do dia. */
describe('Jejum (e2e)', () => {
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

  async function signUp(label: string) {
    const email = `e2e.fasting.${label}.${Date.now()}.${Math.floor(Math.random() * 1e6)}@example.com`;
    emails.push(email);
    const res = await http()
      .post('/api/v1/auth/register')
      .send({ email, password: 'Teste12345', name: `E2E ${label}` })
      .expect(201);
    const auth = { Authorization: `Bearer ${res.body.data.accessToken}` };
    return {
      get: (path: string) => http().get(`/api/v1${path}`).set(auth),
      post: (path: string, body: object = {}) =>
        http().post(`/api/v1${path}`).set(auth).send(body),
      patch: (path: string, body: object) =>
        http().patch(`/api/v1${path}`).set(auth).send(body),
      del: (path: string) => http().delete(`/api/v1${path}`).set(auth),
    };
  }

  const hoursAgo = (hours: number) =>
    new Date(Date.now() - hours * 3_600_000).toISOString();

  it('exige login', async () => {
    await http().get('/api/v1/fasting').expect(401);
    await http().post('/api/v1/fasting/start').send({}).expect(401);
  });

  it('inicia, encerra, premia e permite apagar', async () => {
    const s = await signUp('ciclo');
    await s
      .patch('/profile', {
        trackedModules: ['FASTING', 'MEALS'],
        fastingPlan: 'F16_8',
        fastingStartTime: '19:30',
        setupCompleted: true,
      })
      .expect(200);

    const started = await s
      .post('/fasting/start', { startedAt: hoursAgo(17) })
      .expect(201);
    expect(started.body.data.active.targetHours).toBe(16);
    expect(started.body.data.startTime).toBe('19:30');
    await s.post('/fasting/start').expect(400);

    const done = await s.post('/fasting/end').expect(200);
    expect(done.body.data.result).toMatchObject({ xp: 30, coins: 5 });

    const today = (await s.get('/goals/today').expect(200)).body.data;
    expect(today.minimumMet).toBe(true);
    expect(today.tasks).toEqual([
      { key: 'meals', current: 0, target: 2, done: false },
    ]);

    const id = done.body.data.history[0].id as string;
    const left = await s.del(`/fasting/${id}`).expect(200);
    expect(left.body.data.history).toHaveLength(0);
  });

  it('valida horários e plano', async () => {
    const s = await signUp('validacao');
    await s
      .post('/fasting', { startedAt: 'ontem', endedAt: hoursAgo(1) })
      .expect(400);
    await s
      .post('/fasting', {
        startedAt: hoursAgo(20),
        endedAt: hoursAgo(1),
        plan: 'F48',
      })
      .expect(400);
    await s.patch('/profile', { fastingStartTime: '25:00' }).expect(400);
    await s.del('/fasting/nao-e-uuid').expect(400);
  });

  it('guarda anotações, plano da semana e soma o painel', async () => {
    const s = await signUp('diario');
    await s
      .patch('/profile', {
        fastingWeekPlan: { '1': 'F18_6', '7': 'F12_12' },
        fastingCustomHours: 13,
      })
      .expect(200);
    await s
      .patch('/profile', { fastingWeekPlan: { '8': 'F18_6' } })
      .expect(400);
    await s.patch('/profile', { fastingWeekPlan: { '1': 'F72' } }).expect(400);
    await s.patch('/profile', { fastingCustomHours: 30 }).expect(400);

    const note = await s
      .post('/fasting/notes', { date: '2026-12-13', text: 'Ok', mood: 'GOOD' })
      .expect(201);
    const list = await s.get('/fasting/notes?date=2026-12-13').expect(200);
    expect(list.body.data).toHaveLength(1);
    await s.del(`/fasting/notes/${note.body.data.id}`).expect(200);
    await s.get('/fasting/notes?date=hoje').expect(400);

    await s
      .post('/fasting', { startedAt: hoursAgo(15), endedAt: hoursAgo(1) })
      .expect(201);
    const stats = (await s.get('/fasting/stats').expect(200)).body.data;
    expect(stats.totalFasts).toBe(1);
    expect(stats.longestHours).toBeCloseTo(14, 1);
  });

  it('jejum de 72 h não pontua e só volta depois de 30 dias', async () => {
    const s = await signUp('prolongado');
    const done = await s
      .post('/fasting', {
        startedAt: hoursAgo(40),
        endedAt: hoursAgo(4),
        plan: 'F72',
      })
      .expect(201);
    expect(done.body.data.result).toMatchObject({ xp: 0, coins: 0 });
    expect(done.body.data.history[0]).toMatchObject({
      plan: 'F72',
      targetHours: 72,
    });
    expect(done.body.data.extendedAvailableFrom).toBeTruthy();

    await s.post('/fasting/start', { plan: 'F72' }).expect(400);
    // Um plano diário continua liberado.
    await s.post('/fasting/start', { plan: 'F16_8' }).expect(201);
  });
});
