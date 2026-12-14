import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FastingLog } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  addDaysToKey,
  localDateKey,
  safeTimezone,
} from '../../common/utils/date.util';
import { COIN_REWARDS, CoinsService } from '../gamification/coins.service';
import {
  DAILY_XP_CAP,
  DailyGoalService,
  NON_HABIT_ACTIONS,
} from '../gamification/daily-goal.service';
import { AddFastDto, UpdateFastDto } from './dto/fasting.dto';
import {
  BLOCK_MESSAGES,
  EXTENDED_COUNTS_AFTER_HOURS,
  EXTENDED_HOURS,
  EXTENDED_INTERVAL_DAYS,
  FAST_PENALTY_ACTION,
  FAST_REWARD_ACTION,
  FAST_REWARD_XP,
  FastingBlock,
  FastingPlanValue,
  fastingBlock,
  hoursBetween,
  isExtended,
  limitHours,
  MAX_BACKFILL_DAYS,
  MAX_ENTRY_HOURS,
  MAX_FAST_HOURS,
  MAX_LATE_START_HOURS,
  MAX_PENALTY_XP,
  metTarget,
  PENALTY_XP_PER_HOUR,
  penaltyXp,
  planFor,
  REWARD_WINDOW_DAYS,
  targetHoursFor,
} from './fasting.rules';

/** Folga para o relógio do aparelho adiantado em relação ao servidor. */
const CLOCK_SKEW_MS = 2 * 60_000;
const DAY_MS = 86_400_000;

export interface FastView {
  id: string;
  plan: FastingPlanValue;
  targetHours: number;
  startedAt: Date;
  endedAt: Date | null;
  metTarget: boolean;
  /** Jejum prolongado (72 h): sem prêmio. */
  extended: boolean;
  /** A partir de quantas horas tira pontos. */
  limitHours: number;
  overLimit: boolean;
  /** XP que este jejum rendeu (negativo quando passou do limite). */
  xp: number;
}

@Injectable()
export class FastingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly coins: CoinsService,
    private readonly dailyGoals: DailyGoalService,
  ) {}

  /** O jejum em andamento, o histórico, a sequência e as regras em vigor. */
  async overview(profileId: string) {
    const { profile, block, timezone } = await this.person(profileId);
    const since = new Date(Date.now() - MAX_BACKFILL_DAYS * DAY_MS);
    const logs = await this.prisma.fastingLog.findMany({
      where: {
        profileId,
        OR: [{ endedAt: null }, { startedAt: { gte: since } }],
      },
      orderBy: { startedAt: 'desc' },
    });
    const xpByFast = await this.xpByFast(
      profileId,
      logs.map((l) => l.id),
    );
    const views = logs.map((log) => this.view(log, xpByFast.get(log.id) ?? 0));

    return {
      available: block === null,
      unavailableReason: block ? BLOCK_MESSAGES[block] : null,
      plan: profile.fastingPlan,
      todayPlan: planFor(profile, new Date(), timezone),
      customHours: profile.fastingCustomHours,
      weekPlan: profile.fastingWeekPlan,
      extendedAvailableFrom: await this.extendedAvailableFrom(profileId),
      startTime: profile.fastingStartTime,
      active: views.find((v) => v.endedAt === null) ?? null,
      history: views.filter((v) => v.endedAt !== null),
      streakDays: this.streak(views, timezone),
      rules: {
        maxHours: MAX_FAST_HOURS,
        penaltyPerHour: PENALTY_XP_PER_HOUR,
        maxPenalty: MAX_PENALTY_XP,
        rewardXp: FAST_REWARD_XP,
        rewardCoins: COIN_REWARDS.fast,
        rewardWindowDays: REWARD_WINDOW_DAYS,
        extendedHours: EXTENDED_HOURS,
        extendedIntervalDays: EXTENDED_INTERVAL_DAYS,
      },
    };
  }

  /** Números do painel: todos os jejuns encerrados, sem recorte de data. */
  async stats(profileId: string) {
    const { timezone } = await this.person(profileId);
    const logs = await this.prisma.fastingLog.findMany({
      where: { profileId, endedAt: { not: null } },
      orderBy: { startedAt: 'desc' },
    });
    const views = logs.map((log) => this.view(log, 0));
    const firstDay = addDaysToKey(localDateKey(new Date(), timezone), -364);
    const perDay = new Map<string, number>();
    let total = 0;
    let longest = 0;
    for (const log of logs) {
      const hours = hoursBetween(log.startedAt, log.endedAt);
      const day = localDateKey(log.endedAt, timezone);
      total += hours;
      longest = Math.max(longest, hours);
      perDay.set(day, (perDay.get(day) ?? 0) + hours);
    }
    return {
      totalFasts: logs.length,
      totalHours: total,
      longestHours: longest,
      averageHours: logs.length ? total / logs.length : 0,
      daysFasted: perDay.size,
      streakDays: this.streak(views, timezone),
      days: [...perDay]
        .filter(([day]) => day >= firstDay)
        .map(([day, hours]) => ({ day, hours }))
        .sort((a, b) => a.day.localeCompare(b.day)),
    };
  }

  async start(
    profileId: string,
    startedAt?: string,
    chosen?: FastingPlanValue,
  ) {
    const { profile, block, timezone } = await this.person(profileId);
    this.assertAllowed(block);

    const active = await this.prisma.fastingLog.findFirst({
      where: { profileId, endedAt: null },
    });
    if (active) {
      throw new BadRequestException('Você já tem um jejum em andamento.');
    }

    const now = Date.now();
    const start = startedAt ? new Date(startedAt) : new Date(now);
    if (start.getTime() > now + CLOCK_SKEW_MS) {
      throw new BadRequestException('O início não pode ser no futuro.');
    }
    if (now - start.getTime() > MAX_LATE_START_HOURS * 3_600_000) {
      throw new BadRequestException(
        `Para um início há mais de ${MAX_LATE_START_HOURS} h, lance como jejum passado.`,
      );
    }
    await this.assertNoOverlap(profileId, start, null);

    const plan = chosen ?? planFor(profile, start, timezone);
    if (isExtended(plan)) await this.assertExtendedAllowed(profileId);
    await this.prisma.fastingLog.create({
      data: {
        profileId,
        plan,
        targetHours: targetHoursFor(plan, profile.fastingCustomHours),
        startedAt: start,
      },
    });
    return this.overview(profileId);
  }

  /**
   * Encerra o jejum em andamento. Sempre permitido, mesmo para quem passou a
   * não poder jejuar: ninguém fica preso a um cronômetro.
   */
  async end(profileId: string, endedAt?: string) {
    const active = await this.prisma.fastingLog.findFirst({
      where: { profileId, endedAt: null },
    });
    if (!active) {
      throw new BadRequestException('Não há jejum em andamento.');
    }
    const end = endedAt ? new Date(endedAt) : new Date();
    // Sem limite de duração aqui: um cronômetro esquecido tem que dar para parar.
    this.assertOrder(active.startedAt, end);
    await this.assertNoOverlap(profileId, active.startedAt, end, active.id);

    const log = await this.prisma.fastingLog.update({
      where: { id: active.id },
      data: { endedAt: end },
    });
    return this.settled(profileId, log);
  }

  /** Lança um jejum que já terminou. */
  async add(profileId: string, dto: AddFastDto) {
    const { profile, block, timezone } = await this.person(profileId);
    this.assertAllowed(block);

    const start = new Date(dto.startedAt);
    const end = new Date(dto.endedAt);
    this.assertInterval(start, end);
    await this.assertNoOverlap(profileId, start, end);

    const plan = dto.plan ?? planFor(profile, start, timezone);
    const log = await this.prisma.fastingLog.create({
      data: {
        profileId,
        plan,
        targetHours: targetHoursFor(plan, profile.fastingCustomHours),
        startedAt: start,
        endedAt: end,
      },
    });
    return this.settled(profileId, log);
  }

  /** Corrige horários ou plano; os pontos deste jejum são recalculados. */
  async update(profileId: string, id: string, dto: UpdateFastDto) {
    const { profile, block } = await this.person(profileId);
    this.assertAllowed(block);
    const current = await this.find(profileId, id);

    const start = dto.startedAt ? new Date(dto.startedAt) : current.startedAt;
    const end = dto.endedAt ? new Date(dto.endedAt) : current.endedAt;
    if (end) {
      this.assertInterval(start, end);
    } else if (start.getTime() > Date.now() + CLOCK_SKEW_MS) {
      throw new BadRequestException('O início não pode ser no futuro.');
    }
    await this.assertNoOverlap(profileId, start, end, id);

    const plan = dto.plan ?? current.plan;
    if (!end && isExtended(plan) && !isExtended(current.plan)) {
      await this.assertExtendedAllowed(profileId);
    }
    // Um jejum encerrado mantém a meta que tinha, a não ser que troque de plano.
    const newTarget = plan !== current.plan || (!end && !!dto.plan);
    const log = await this.prisma.fastingLog.update({
      where: { id },
      data: {
        startedAt: start,
        endedAt: end,
        plan,
        targetHours: newTarget
          ? targetHoursFor(plan, profile.fastingCustomHours)
          : current.targetHours,
      },
    });
    return this.settled(profileId, log, current.endedAt);
  }

  /** Apaga um jejum e desfaz o XP dele. As moedas já pagas ficam. */
  async remove(profileId: string, id: string) {
    await this.find(profileId, id);
    await this.revertXp(profileId, id);
    await this.prisma.fastingLog.delete({ where: { id } });
    return this.overview(profileId);
  }

  // ---- apoio

  private async person(profileId: string) {
    const [profile, weight] = await Promise.all([
      this.prisma.profile.findUniqueOrThrow({
        where: { id: profileId },
        select: {
          timezone: true,
          bodyGoal: true,
          heightCm: true,
          fastingPlan: true,
          fastingCustomHours: true,
          fastingWeekPlan: true,
          fastingStartTime: true,
        },
      }),
      this.prisma.weightLog.findFirst({
        where: { profileId },
        orderBy: { loggedAt: 'desc' },
        select: { weightKg: true },
      }),
    ]);
    const block = fastingBlock({
      bodyGoal: profile.bodyGoal,
      heightCm: profile.heightCm,
      weightKg: weight ? Number(weight.weightKg) : null,
    });
    return { profile, block, timezone: safeTimezone(profile.timezone) };
  }

  private assertAllowed(block: FastingBlock | null) {
    if (block) throw new BadRequestException(BLOCK_MESSAGES[block]);
  }

  /** Quando o próximo jejum de 72 h fica liberado; nulo = já está. */
  private async extendedAvailableFrom(profileId: string) {
    const past = await this.prisma.fastingLog.findMany({
      where: {
        profileId,
        plan: 'F72',
        endedAt: {
          gt: new Date(Date.now() - EXTENDED_INTERVAL_DAYS * DAY_MS),
        },
      },
    });
    const ends = past
      .filter(
        (l) =>
          hoursBetween(l.startedAt, l.endedAt) > EXTENDED_COUNTS_AFTER_HOURS,
      )
      .map((l) => l.endedAt.getTime());
    if (ends.length === 0) return null;
    return new Date(Math.max(...ends) + EXTENDED_INTERVAL_DAYS * DAY_MS);
  }

  private async assertExtendedAllowed(profileId: string) {
    const from = await this.extendedAvailableFrom(profileId);
    if (!from) return;
    const days = Math.ceil((from.getTime() - Date.now()) / DAY_MS);
    throw new BadRequestException(
      `Jejum de 72 h só a cada ${EXTENDED_INTERVAL_DAYS} dias. Faltam ${days}.`,
    );
  }

  private assertOrder(start: Date, end: Date) {
    if (end.getTime() > Date.now() + CLOCK_SKEW_MS) {
      throw new BadRequestException('O fim não pode ser no futuro.');
    }
    if (end.getTime() <= start.getTime()) {
      throw new BadRequestException('O fim precisa ser depois do início.');
    }
  }

  /** O que vale para um jejum digitado à mão. */
  private assertInterval(start: Date, end: Date) {
    this.assertOrder(start, end);
    if (hoursBetween(start, end) > MAX_ENTRY_HOURS) {
      throw new BadRequestException(
        'Esse período é longo demais. Confira as datas.',
      );
    }
    if (Date.now() - start.getTime() > MAX_BACKFILL_DAYS * DAY_MS) {
      throw new BadRequestException(
        `Dá para lançar jejuns de até ${MAX_BACKFILL_DAYS} dias atrás.`,
      );
    }
  }

  /** Dois jejuns não podem ocupar o mesmo horário. */
  private async assertNoOverlap(
    profileId: string,
    start: Date,
    end: Date | null,
    ignoreId?: string,
  ) {
    const clash = await this.prisma.fastingLog.findFirst({
      where: {
        profileId,
        ...(ignoreId && { id: { not: ignoreId } }),
        ...(end && { startedAt: { lt: end } }),
        OR: [{ endedAt: null }, { endedAt: { gt: start } }],
      },
    });
    if (clash) {
      throw new BadRequestException(
        'Esse período cruza com outro jejum já registrado.',
      );
    }
  }

  private async find(profileId: string, id: string): Promise<FastingLog> {
    const log = await this.prisma.fastingLog.findFirst({
      where: { id, profileId },
    });
    if (!log) throw new NotFoundException('Jejum não encontrado.');
    return log;
  }

  /**
   * Refaz os pontos do jejum e devolve o estado novo com o que mudou. Jejum
   * antigo (antes e depois da correção) fica com os pontos que já tinha.
   */
  private async settled(
    profileId: string,
    log: FastingLog,
    previousEnd: Date | null = null,
  ) {
    let result = { xp: 0, coins: 0 };
    const fastId = log.id;
    const counts = this.stillCounts(log.endedAt);
    if (counts || this.stillCounts(previousEnd)) {
      await this.revertXp(profileId, log.id);
      if (counts) result = await this.score(profileId, log, log.endedAt);
    }
    return {
      ...(await this.overview(profileId)),
      result: { ...result, fastId },
    };
  }

  /** Terminou há pouco o bastante para valer pontos. */
  private stillCounts(end: Date | null): boolean {
    return !!end && Date.now() - end.getTime() <= REWARD_WINDOW_DAYS * DAY_MS;
  }

  private async score(profileId: string, log: FastingLog, end: Date) {
    const none = { xp: 0, coins: 0 };
    const { block, timezone } = await this.person(profileId);
    // Para quem não pode jejuar, o app não premia nem cobra.
    if (block) return none;

    const dayKey = localDateKey(end, timezone);
    const penalty = penaltyXp(log.startedAt, end, limitHours(log.plan));
    if (penalty > 0) {
      return {
        xp: -(await this.takeXp(profileId, log.id, dayKey, penalty)),
        coins: 0,
      };
    }
    // No prolongado não há prêmio, só o aviso de passar do tempo.
    if (isExtended(log.plan)) return none;
    if (!metTarget(log.startedAt, end, log.targetHours)) return none;

    const xp = await this.giveXp(profileId, log.id, dayKey);
    const paid = await this.coins.award(
      profileId,
      FAST_REWARD_ACTION,
      dayKey,
      COIN_REWARDS.fast,
    );
    // Um jejum cumprido conta o dia na sequência.
    await this.dailyGoals.afterHabit(profileId, timezone);
    return { xp, coins: paid ? COIN_REWARDS.fast : 0 };
  }

  /** XP do dia, uma vez só e respeitando o teto diário. */
  private async giveXp(profileId: string, fastId: string, dayKey: string) {
    const already = await this.prisma.xpEvent.count({
      where: { profileId, action: FAST_REWARD_ACTION, dayKey },
    });
    if (already > 0) return 0;
    const used = await this.prisma.xpEvent.aggregate({
      _sum: { xp: true },
      where: { profileId, dayKey, action: { notIn: NON_HABIT_ACTIONS } },
    });
    const xp = Math.min(FAST_REWARD_XP, DAILY_XP_CAP - (used._sum.xp ?? 0));
    if (xp <= 0) return 0;
    await this.writeXp(profileId, fastId, dayKey, FAST_REWARD_ACTION, xp);
    return xp;
  }

  /** Tira XP sem deixar o total negativo; devolve quanto saiu. */
  private async takeXp(
    profileId: string,
    fastId: string,
    dayKey: string,
    penalty: number,
  ) {
    const { currentXp } = await this.prisma.profile.findUniqueOrThrow({
      where: { id: profileId },
      select: { currentXp: true },
    });
    const taken = Math.min(penalty, currentXp);
    if (taken <= 0) return 0;
    await this.writeXp(profileId, fastId, dayKey, FAST_PENALTY_ACTION, -taken);
    return taken;
  }

  private async writeXp(
    profileId: string,
    refId: string,
    dayKey: string,
    action: string,
    xp: number,
  ) {
    await this.prisma.$transaction([
      this.prisma.xpEvent.create({
        data: { profileId, action, refId, dayKey, xp },
      }),
      this.prisma.profile.update({
        where: { id: profileId },
        data: { currentXp: { increment: xp } },
      }),
    ]);
  }

  private async revertXp(profileId: string, fastId: string) {
    const where = {
      profileId,
      refId: fastId,
      action: { in: [FAST_REWARD_ACTION, FAST_PENALTY_ACTION] },
    };
    const sum = await this.prisma.xpEvent.aggregate({
      _sum: { xp: true },
      where,
    });
    const total = sum._sum.xp ?? 0;
    const { currentXp } = await this.prisma.profile.findUniqueOrThrow({
      where: { id: profileId },
      select: { currentXp: true },
    });
    await this.prisma.$transaction([
      this.prisma.xpEvent.deleteMany({ where }),
      this.prisma.profile.update({
        where: { id: profileId },
        data: { currentXp: Math.max(0, currentXp - total) },
      }),
    ]);
  }

  private async xpByFast(profileId: string, ids: string[]) {
    const events = await this.prisma.xpEvent.findMany({
      where: {
        profileId,
        refId: { in: ids },
        action: { in: [FAST_REWARD_ACTION, FAST_PENALTY_ACTION] },
      },
      select: { refId: true, xp: true },
    });
    const total = new Map<string, number>();
    for (const e of events) {
      total.set(e.refId, (total.get(e.refId) ?? 0) + e.xp);
    }
    return total;
  }

  private view(log: FastingLog, xp: number): FastView {
    const end = log.endedAt ?? new Date();
    return {
      id: log.id,
      plan: log.plan,
      targetHours: log.targetHours,
      startedAt: log.startedAt,
      endedAt: log.endedAt,
      metTarget: metTarget(log.startedAt, end, log.targetHours),
      extended: isExtended(log.plan),
      limitHours: limitHours(log.plan),
      overLimit: hoursBetween(log.startedAt, end) > limitHours(log.plan),
      xp,
    };
  }

  /**
   * Dias seguidos com um jejum cumprido dentro do limite, contados pelo dia em
   * que terminou. Hoje ainda em aberto não quebra a sequência, e os dias de um
   * jejum prolongado são pulados: não contam nem quebram.
   */
  private streak(views: FastView[], timezone: string): number {
    const days = new Set(
      views
        .filter((v) => v.endedAt && v.metTarget && !v.overLimit && !v.extended)
        .map((v) => localDateKey(v.endedAt, timezone)),
    );
    const skipped = new Set<string>();
    for (const v of views) {
      const end = v.endedAt ?? new Date();
      if (
        !v.extended ||
        hoursBetween(v.startedAt, end) <= EXTENDED_COUNTS_AFTER_HOURS
      ) {
        continue;
      }
      const last = localDateKey(end, timezone);
      for (
        let day = localDateKey(v.startedAt, timezone);
        day <= last;
        day = addDaysToKey(day, 1)
      ) {
        skipped.add(day);
      }
    }
    const today = localDateKey(new Date(), timezone);
    let cursor = today;
    let count = 0;
    while (days.has(cursor) || skipped.has(cursor) || cursor === today) {
      if (days.has(cursor)) count++;
      cursor = addDaysToKey(cursor, -1);
    }
    return count;
  }
}
