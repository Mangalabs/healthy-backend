/**
 * Regras do jejum intermitente. Nos planos diários o prêmio é o mesmo (jejuar
 * mais não rende mais) e passar do limite tira pontos. O jejum prolongado de
 * 72 h não rende nada: ponto e troféu empurrariam a pessoa a aguentar quando
 * deveria parar.
 */
import { localDateKey } from '../../common/utils/date.util';

/** Planos que cabem num dia e podem entrar no plano da semana. */
export const DAILY_PLANS = [
  'F12_12',
  'F14_10',
  'F15_9',
  'F16_8',
  'F17_7',
  'F18_6',
  'F19_5',
  'F20_4',
  'F21_3',
  'F22_2',
  'OMAD',
  'CUSTOM',
  'FREE',
] as const;
export const EXTENDED_PLAN = 'F72';
export const FASTING_PLANS = [...DAILY_PLANS, EXTENDED_PLAN] as const;
export type FastingPlanValue = (typeof FASTING_PLANS)[number];

/** Horas de jejum de cada plano; no livre, o mínimo para o jejum contar. */
export const PLAN_HOURS: Record<FastingPlanValue, number> = {
  F12_12: 12,
  F14_10: 14,
  F15_9: 15,
  F16_8: 16,
  F17_7: 17,
  F18_6: 18,
  F19_5: 19,
  F20_4: 20,
  F21_3: 21,
  F22_2: 22,
  OMAD: 23,
  CUSTOM: 16,
  FREE: 12,
  F72: 72,
};

export const MIN_CUSTOM_HOURS = 12;
export const MAX_CUSTOM_HOURS = 23;

export const MAX_FAST_HOURS = 24;
export const EXTENDED_HOURS = PLAN_HOURS.F72;
/** Entre um jejum de 72 h e o próximo. */
export const EXTENDED_INTERVAL_DAYS = 30;
/** Tentativa de 72 h encerrada antes disso não conta para o intervalo. */
export const EXTENDED_COUNTS_AFTER_HOURS = 24;
export const PENALTY_XP_PER_HOUR = 10;
export const MAX_PENALTY_XP = 100;

export const FAST_REWARD_XP = 30;
export const FAST_REWARD_ACTION = 'fast_completed';
export const FAST_PENALTY_ACTION = 'fast_over_limit';

/** Pontos ganhos ou perdidos só valem para jejuns encerrados há até N dias. */
export const REWARD_WINDOW_DAYS = 7;
/** Até quantos dias atrás dá para lançar um jejum. */
export const MAX_BACKFILL_DAYS = 90;
/** Acima disso é erro de digitação, não um jejum. */
export const MAX_ENTRY_HOURS = 168;
/** "Comecei mais cedo": até quantas horas atrás o início pode ficar. */
export const MAX_LATE_START_HOURS = 48;

export const MIN_BMI_FOR_FASTING = 18.5;

const HOUR_MS = 3_600_000;

export function targetHoursFor(
  plan: FastingPlanValue,
  customHours: number,
): number {
  return plan === 'CUSTOM' ? customHours : PLAN_HOURS[plan];
}

export function isExtended(plan: FastingPlanValue): boolean {
  return plan === EXTENDED_PLAN;
}

/** A partir de quantas horas o jejum começa a tirar pontos. */
export function limitHours(plan: FastingPlanValue): number {
  return isExtended(plan) ? EXTENDED_HOURS : MAX_FAST_HOURS;
}

export function hoursBetween(start: Date, end: Date): number {
  return (end.getTime() - start.getTime()) / HOUR_MS;
}

export function metTarget(
  start: Date,
  end: Date,
  targetHours: number,
): boolean {
  return hoursBetween(start, end) >= targetHours;
}

/** XP perdido por cada hora completa além do limite. */
export function penaltyXp(
  start: Date,
  end: Date,
  limit: number = MAX_FAST_HOURS,
): number {
  const over = Math.floor(hoursBetween(start, end) - limit);
  if (over <= 0) return 0;
  return Math.min(over * PENALTY_XP_PER_HOUR, MAX_PENALTY_XP);
}

/** Plano que vale no dia de [date]: o do dia da semana ou o padrão. */
export function planFor(
  person: { fastingPlan: FastingPlanValue; fastingWeekPlan?: unknown },
  date: Date,
  timezone: string,
): FastingPlanValue {
  const weekday =
    new Date(`${localDateKey(date, timezone)}T12:00:00Z`).getUTCDay() || 7;
  const week = (person.fastingWeekPlan ?? {}) as Record<string, unknown>;
  const own = week[String(weekday)];
  return DAILY_PLANS.find((p) => p === own) ?? person.fastingPlan;
}

export type FastingBlock = 'RECOVER' | 'UNDERWEIGHT';

export const BLOCK_MESSAGES: Record<FastingBlock, string> = {
  RECOVER:
    'No objetivo Recuperação o jejum fica desligado. Comer com regularidade é o que conta agora.',
  UNDERWEIGHT:
    'Seu peso está abaixo do mínimo saudável, então o jejum fica desligado por enquanto.',
};

/**
 * Travas por corpo (Recuperação e IMC abaixo de 18,5). Desligadas a pedido
 * enquanto o app está só em teste pessoal: religar antes de abrir para outras
 * pessoas.
 */
export const fastingSettings = { bodyLocks: false };

/** Os dois casos em que o app não premia ficar sem comer. */
export function fastingBlock(person: {
  bodyGoal: string | null;
  heightCm: number | null;
  weightKg: number | null;
}): FastingBlock | null {
  if (!fastingSettings.bodyLocks) return null;
  if (person.bodyGoal === 'RECOVER') return 'RECOVER';
  if (person.heightCm && person.weightKg) {
    const meters = person.heightCm / 100;
    if (person.weightKg / (meters * meters) < MIN_BMI_FOR_FASTING) {
      return 'UNDERWEIGHT';
    }
  }
  return null;
}

/** Quantas refeições fecham a tarefa do dia, pelo tamanho da janela. */
export function mealsTargetFor(
  plan: FastingPlanValue,
  customHours: number = PLAN_HOURS.CUSTOM,
): number {
  if (plan === 'FREE') return 2;
  // Fora do prolongado os dias são normais: nada de premiar comer menos.
  if (isExtended(plan)) return 3;
  const eatingHours = 24 - targetHoursFor(plan, customHours);
  if (eatingHours >= 10) return 3;
  return eatingHours >= 6 ? 2 : 1;
}
