import { dosesOn, occursOn, timesOf } from './medication-schedule';

const med = (changes: Partial<Parameters<typeof occursOn>[0]> = {}) => ({
  frequency: 'DAILY',
  times: ['08:00', '20:00'],
  timeOfDay: '08:00',
  weekdays: [],
  monthDay: null,
  ...changes,
});

describe('agenda de remédio', () => {
  it('diário vale todo dia, com um registro por horário', () => {
    expect(dosesOn(med(), '2026-12-14')).toBe(2);
  });

  it('cadastro antigo, sem lista, usa o horário único', () => {
    expect(timesOf(med({ times: [] }))).toEqual(['08:00']);
  });

  it('semanal só nos dias escolhidos (1 = segunda, 7 = domingo)', () => {
    const weekly = med({ frequency: 'WEEKLY', weekdays: [1, 7] });
    expect(occursOn(weekly, '2026-12-14')).toBe(true); // segunda
    expect(occursOn(weekly, '2026-12-13')).toBe(true); // domingo
    expect(occursOn(weekly, '2026-12-15')).toBe(false);
  });

  it('mensal no dia 31 cai no último dia dos meses curtos', () => {
    const monthly = med({ frequency: 'MONTHLY', monthDay: 31 });
    expect(occursOn(monthly, '2027-02-28')).toBe(true);
    expect(occursOn(monthly, '2027-02-27')).toBe(false);
    expect(occursOn(monthly, '2027-04-30')).toBe(true);
    expect(occursOn(monthly, '2027-05-30')).toBe(false);
  });
});
