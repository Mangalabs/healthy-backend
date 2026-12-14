import {
  DAILY_PLANS,
  fastingBlock,
  fastingSettings,
  limitHours,
  MAX_PENALTY_XP,
  mealsTargetFor,
  metTarget,
  penaltyXp,
  PLAN_HOURS,
  planFor,
} from './fasting.rules';

const start = new Date('2026-12-01T20:00:00Z');
const after = (hours: number) => new Date(start.getTime() + hours * 3_600_000);

describe('regras do jejum', () => {
  it('só cumpre a meta ao completar as horas do plano', () => {
    expect(metTarget(start, after(15.9), PLAN_HOURS.F16_8)).toBe(false);
    expect(metTarget(start, after(16), PLAN_HOURS.F16_8)).toBe(true);
  });

  it('cobra por hora completa além de 24 h, até o teto', () => {
    expect(penaltyXp(start, after(20))).toBe(0);
    expect(penaltyXp(start, after(24.9))).toBe(0);
    expect(penaltyXp(start, after(25))).toBe(10);
    expect(penaltyXp(start, after(29.5))).toBe(50);
    expect(penaltyXp(start, after(80))).toBe(MAX_PENALTY_XP);
  });

  it('só o prolongado passa do limite de 24 h', () => {
    for (const plan of DAILY_PLANS) {
      expect(PLAN_HOURS[plan]).toBeLessThanOrEqual(23);
      expect(limitHours(plan)).toBe(24);
    }
    expect(limitHours('F72')).toBe(72);
    expect(penaltyXp(start, after(72.5), limitHours('F72'))).toBe(0);
    expect(penaltyXp(start, after(74), limitHours('F72'))).toBe(20);
  });

  it('usa o plano do dia da semana, se houver', () => {
    const person = {
      fastingPlan: 'F16_8' as const,
      fastingWeekPlan: { '7': 'F12_12', '1': 'F72' },
    };
    // 13/12/2026 é domingo; às 23 h de Brasília já é segunda em UTC.
    const sunday = new Date('2026-12-13T23:00:00-03:00');
    expect(planFor(person, sunday, 'America/Sao_Paulo')).toBe('F12_12');
    expect(planFor(person, sunday, 'UTC')).toBe('F16_8');
    expect(planFor({ fastingPlan: 'OMAD' }, sunday, 'UTC')).toBe('OMAD');
  });

  it('as travas por corpo estão desligadas por enquanto', () => {
    expect(
      fastingBlock({ bodyGoal: 'RECOVER', heightCm: 165, weightKg: 40 }),
    ).toBeNull();
  });

  it('ligadas, desligam o jejum em Recuperação e abaixo do IMC 18,5', () => {
    fastingSettings.bodyLocks = true;
    const adult = { bodyGoal: 'LOSE', heightCm: 165, weightKg: 70 };
    expect(fastingBlock(adult)).toBeNull();
    expect(fastingBlock({ ...adult, bodyGoal: 'RECOVER' })).toBe('RECOVER');
    // 165 cm: IMC 18,5 fica perto de 50,4 kg.
    expect(fastingBlock({ ...adult, weightKg: 50 })).toBe('UNDERWEIGHT');
    expect(fastingBlock({ ...adult, weightKg: 51 })).toBeNull();
    // Sem altura ou peso não há como saber.
    expect(fastingBlock({ ...adult, heightCm: null })).toBeNull();
    expect(fastingBlock({ ...adult, weightKg: null })).toBeNull();
    fastingSettings.bodyLocks = false;
  });

  it('pede menos refeições quando a janela é curta', () => {
    expect(mealsTargetFor('F12_12')).toBe(3);
    expect(mealsTargetFor('F14_10')).toBe(3);
    expect(mealsTargetFor('F16_8')).toBe(2);
    expect(mealsTargetFor('F18_6')).toBe(2);
    expect(mealsTargetFor('F20_4')).toBe(1);
    expect(mealsTargetFor('OMAD')).toBe(1);
    expect(mealsTargetFor('FREE')).toBe(2);
    expect(mealsTargetFor('F15_9')).toBe(2);
    expect(mealsTargetFor('F19_5')).toBe(1);
    expect(mealsTargetFor('CUSTOM', 13)).toBe(3);
    expect(mealsTargetFor('CUSTOM', 22)).toBe(1);
    expect(mealsTargetFor('F72')).toBe(3);
  });
});
