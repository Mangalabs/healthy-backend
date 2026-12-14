/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/require-await */
import { fastingSettings } from './fasting.rules';
import { FastingService } from './fasting.service';

/** Só os filtros do Prisma que o serviço usa. */
function matches(row: any, where: any): boolean {
  return Object.entries<any>(where ?? {}).every(([key, cond]) => {
    if (key === 'OR') return cond.some((c: any) => matches(row, c));
    const value = row[key];
    if (cond === null || typeof cond !== 'object') return value === cond;
    if ('not' in cond) return value !== cond.not;
    if ('in' in cond) return cond.in.includes(value);
    if ('notIn' in cond) return !cond.notIn.includes(value);
    if ('lt' in cond) return value !== null && value < cond.lt;
    if ('gt' in cond) return value !== null && value > cond.gt;
    return value !== null && value >= cond.gte;
  });
}

function table(rows: any[]) {
  let seq = 0;
  return {
    findMany: async ({ where }: any) => rows.filter((r) => matches(r, where)),
    findFirst: async ({ where }: any) =>
      rows.find((r) => matches(r, where)) ?? null,
    count: async ({ where }: any) =>
      rows.filter((r) => matches(r, where)).length,
    aggregate: async ({ where }: any) => ({
      _sum: {
        xp: rows.filter((r) => matches(r, where)).reduce((a, r) => a + r.xp, 0),
      },
    }),
    create: async ({ data }: any) => {
      const row = { id: `id-${++seq}`, endedAt: null, ...data };
      rows.push(row);
      return row;
    },
    update: async ({ where, data }: any) => {
      const row = rows.find((r) => matches(r, where));
      return Object.assign(row, data);
    },
    delete: async ({ where }: any) => {
      rows.splice(
        rows.findIndex((r) => matches(r, where)),
        1,
      );
    },
    deleteMany: async ({ where }: any) => {
      for (let i = rows.length - 1; i >= 0; i--) {
        if (matches(rows[i], where)) rows.splice(i, 1);
      }
    },
  };
}

function setup(overrides: Record<string, unknown> = {}) {
  const profile: any = {
    timezone: 'America/Sao_Paulo',
    bodyGoal: 'LOSE',
    heightCm: 165,
    fastingPlan: 'F12_12',
    fastingStartTime: '20:00',
    fastingCustomHours: 16,
    fastingWeekPlan: {},
    currentXp: 0,
    ...overrides,
  };
  const weight = { weightKg: 70 };
  const xpEvents: any[] = [];
  const paid = new Set<string>();
  const prisma = {
    profile: {
      findUniqueOrThrow: async () => ({ ...profile }),
      update: async ({ data }: any) => {
        const xp = data.currentXp;
        profile.currentXp =
          typeof xp === 'number' ? xp : profile.currentXp + xp.increment;
      },
    },
    weightLog: { findFirst: async () => weight },
    fastingLog: table([]),
    xpEvent: table(xpEvents),
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  const coins = {
    award: async (_p: string, reason: string, refId: string) => {
      const key = `${reason}:${refId}`;
      if (paid.has(key)) return false;
      paid.add(key);
      return true;
    },
  };
  const dailyGoals = { afterHabit: jest.fn() };
  const service = new FastingService(
    prisma as any,
    coins as any,
    dailyGoals as any,
  );
  return { service, profile, weight, dailyGoals };
}

/** Horário de Brasília em dezembro de 2026. */
const at = (day: number, time: string) =>
  `2026-12-${String(day).padStart(2, '0')}T${time}:00-03:00`;

describe('FastingService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(at(10, '23:30')));
  });
  afterEach(() => {
    jest.useRealTimers();
    fastingSettings.bodyLocks = false;
  });

  const fast = (from: string, to: string) => ({
    startedAt: from,
    endedAt: to,
  });

  it('inicia, encerra e premia quem cumpriu o plano', async () => {
    const { service, profile, dailyGoals } = setup();
    const started = await service.start('p', at(10, '08:00'));
    expect(started.active?.targetHours).toBe(12);
    await expect(service.start('p')).rejects.toThrow('em andamento');

    const done = await service.end('p');
    expect(done.result).toMatchObject({ xp: 30, coins: 5 });
    expect(done.active).toBeNull();
    expect(done.history[0]).toMatchObject({ metTarget: true, xp: 30 });
    expect(done.streakDays).toBe(1);
    expect(profile.currentXp).toBe(30);
    expect(dailyGoals.afterHabit).toHaveBeenCalled();
  });

  it('jejum curto fica registrado e não muda os pontos', async () => {
    const { service, profile } = setup();
    const res = await service.add('p', fast(at(10, '08:00'), at(10, '14:00')));
    expect(res.result).toMatchObject({ xp: 0, coins: 0 });
    expect(res.history).toHaveLength(1);
    expect(res.streakDays).toBe(0);
    expect(profile.currentXp).toBe(0);
  });

  it('paga uma vez por dia e o prêmio não cresce com a duração', async () => {
    const { service, profile } = setup();
    await service.add('p', fast(at(9, '22:00'), at(10, '10:00')));
    const second = await service.add(
      'p',
      fast(at(10, '10:30'), at(10, '22:30')),
    );
    expect(second.result).toMatchObject({ xp: 0, coins: 0 });
    expect(profile.currentXp).toBe(30);

    const long = await service.add('p', fast(at(8, '00:00'), at(8, '23:00')));
    expect(long.result).toMatchObject({ xp: 30, coins: 5 });
  });

  it('passar de 24 h tira XP, sem deixar o total negativo', async () => {
    const { service, profile } = setup({ currentXp: 500 });
    const res = await service.add('p', fast(at(9, '00:00'), at(10, '06:00')));
    expect(res.result).toMatchObject({ xp: -60, coins: 0 });
    expect(res.history[0]).toMatchObject({ overLimit: true, xp: -60 });
    expect(res.streakDays).toBe(0);
    expect(profile.currentXp).toBe(440);

    const poor = setup({ currentXp: 25 });
    await poor.service.add('p', fast(at(9, '00:00'), at(10, '06:00')));
    expect(poor.profile.currentXp).toBe(0);
  });

  it('corrigir o horário refaz os pontos; apagar desfaz', async () => {
    const { service, profile } = setup({ currentXp: 100 });
    const wrong = await service.add('p', fast(at(9, '00:00'), at(10, '06:00')));
    const id = wrong.history[0].id;

    const fixed = await service.update('p', id, { endedAt: at(9, '13:00') });
    expect(fixed.result).toMatchObject({ xp: 30, coins: 5 });
    expect(profile.currentXp).toBe(130);

    await service.remove('p', id);
    expect(profile.currentXp).toBe(100);
  });

  it('retroativo antigo entra no histórico sem pontos', async () => {
    const { service, profile } = setup();
    const res = await service.add('p', {
      startedAt: '2026-11-01T20:00:00-03:00',
      endedAt: '2026-11-02T12:00:00-03:00',
    });
    expect(res.result).toMatchObject({ xp: 0, coins: 0 });
    expect(res.history).toHaveLength(1);
    expect(profile.currentXp).toBe(0);
  });

  it('recusa futuro, datas trocadas, cruzamentos e períodos absurdos', async () => {
    const { service } = setup();
    await service.add('p', fast(at(9, '20:00'), at(10, '09:00')));
    await expect(
      service.add('p', fast(at(10, '08:00'), at(10, '22:00'))),
    ).rejects.toThrow('cruza');
    await expect(
      service.add('p', fast(at(10, '20:00'), at(11, '09:00'))),
    ).rejects.toThrow('futuro');
    await expect(
      service.add('p', fast(at(8, '09:00'), at(7, '09:00'))),
    ).rejects.toThrow('depois do início');
    await expect(
      service.add('p', {
        startedAt: '2026-11-01T00:00:00-03:00',
        endedAt: '2026-11-20T00:00:00-03:00',
      }),
    ).rejects.toThrow('longo demais');
    await expect(service.start('p', at(8, '09:00'))).rejects.toThrow(
      'jejum passado',
    );
  });

  it('um cronômetro esquecido há semanas ainda pode ser encerrado', async () => {
    const { service } = setup({ currentXp: 500 });
    await service.start('p', at(10, '08:00'));
    jest.setSystemTime(new Date(at(28, '08:00')));
    const res = await service.end('p');
    expect(res.active).toBeNull();
    expect(res.result).toMatchObject({ xp: -100, coins: 0 });
  });

  it('com as travas desligadas, Recuperação não impede', async () => {
    const { service } = setup({ bodyGoal: 'RECOVER' });
    expect((await service.start('p')).active).not.toBeNull();
  });

  it('com as travas ligadas, não deixa jejuar em Recuperação nem abaixo do peso', async () => {
    fastingSettings.bodyLocks = true;
    const recovering = setup({ bodyGoal: 'RECOVER' });
    await expect(recovering.service.start('p')).rejects.toThrow('Recuperação');
    expect((await recovering.service.overview('p')).available).toBe(false);

    const thin = setup();
    thin.weight.weightKg = 48;
    await expect(
      thin.service.add('p', fast(at(9, '20:00'), at(10, '09:00'))),
    ).rejects.toThrow('abaixo do mínimo');
  });

  it('quem passa a não poder jejuar ainda encerra, sem ganhar nem perder', async () => {
    fastingSettings.bodyLocks = true;
    const { service, profile } = setup({ currentXp: 50 });
    await service.start('p', at(10, '08:00'));
    profile.bodyGoal = 'RECOVER';
    const res = await service.end('p');
    expect(res.result).toMatchObject({ xp: 0, coins: 0 });
    expect(profile.currentXp).toBe(50);
  });

  it('72 h não rende nada e só tira XP depois das 72 h', async () => {
    const { service, profile } = setup({ currentXp: 500 });
    const done = await service.add('p', {
      startedAt: at(6, '08:00'),
      endedAt: at(9, '08:00'),
      plan: 'F72',
    });
    expect(done.result).toMatchObject({ xp: 0, coins: 0 });
    expect(done.history[0]).toMatchObject({
      extended: true,
      metTarget: true,
      overLimit: false,
    });
    expect(profile.currentXp).toBe(500);

    const over = setup({ currentXp: 500 });
    const late = await over.service.add('p', {
      startedAt: at(6, '08:00'),
      endedAt: at(9, '11:00'),
      plan: 'F72',
    });
    expect(late.result).toMatchObject({ xp: -30 });
  });

  it('outro jejum de 72 h só depois de 30 dias', async () => {
    const { service } = setup({ fastingPlan: 'F72' });
    // Uma tentativa curta não conta.
    await service.start('p', at(10, '08:00'));
    await service.end('p', at(10, '09:00'));
    await service.start('p', at(10, '10:00'));
    jest.setSystemTime(new Date(at(12, '12:00')));
    const ended = await service.end('p');
    expect(ended.extendedAvailableFrom).not.toBeNull();
    await expect(service.start('p')).rejects.toThrow('Faltam 30');
    // Trocar um jejum em andamento para 72 h cai na mesma regra.
    const other = await service.start('p', undefined, 'F16_8');
    await expect(
      service.update('p', other.active.id, { plan: 'F72' }),
    ).rejects.toThrow('30 dias');
  });

  it('a sequência pula os dias do prolongado, sem contar nem quebrar', async () => {
    const { service } = setup();
    await service.add('p', fast(at(5, '20:00'), at(6, '09:00')));
    await service.add('p', {
      startedAt: at(6, '20:00'),
      endedAt: at(9, '20:00'),
      plan: 'F72',
    });
    const res = await service.add('p', fast(at(9, '21:00'), at(10, '10:00')));
    expect(res.streakDays).toBe(2);
  });

  it('usa o plano do dia da semana e as horas do personalizado', async () => {
    // 10/12/2026 é quinta.
    const { service, profile } = setup({
      fastingWeekPlan: { '4': 'CUSTOM' },
      fastingCustomHours: 13,
    });
    const started = await service.start('p', at(10, '08:00'));
    expect(started.todayPlan).toBe('CUSTOM');
    expect(started.active).toMatchObject({ plan: 'CUSTOM', targetHours: 13 });

    // Mudar o personalizado não mexe no que já está em andamento sem pedir.
    profile.fastingCustomHours = 15;
    const id = started.active.id;
    const moved = await service.update('p', id, {
      startedAt: at(10, '07:00'),
    });
    expect(moved.active.targetHours).toBe(13);
    const redone = await service.update('p', id, { plan: 'CUSTOM' });
    expect(redone.active.targetHours).toBe(15);
  });

  it('o painel soma todos os jejuns encerrados por dia', async () => {
    const { service } = setup();
    await service.add('p', fast(at(8, '20:00'), at(9, '08:00')));
    await service.add('p', fast(at(9, '20:00'), at(10, '10:00')));
    const stats = await service.stats('p');
    expect(stats).toMatchObject({
      totalFasts: 2,
      totalHours: 26,
      longestHours: 14,
      averageHours: 13,
      daysFasted: 2,
      streakDays: 2,
    });
    expect(stats.days).toEqual([
      { day: '2026-12-09', hours: 12 },
      { day: '2026-12-10', hours: 14 },
    ]);
  });
});
