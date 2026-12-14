/** Quando um remédio tem dose. Regras puras, sem banco. */

export const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;

/** Horário `HH:MM`. */
export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Uma dose na hora local da pessoa: `2026-12-14T08:00`. */
export const DOSE_SLOT = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;

export interface MedicationSchedule {
  frequency: string;
  times: string[];
  timeOfDay: string;
  weekdays: number[];
  monthDay: number | null;
}

/** Os horários do dia; cadastros antigos só têm `timeOfDay`. */
export function timesOf(med: MedicationSchedule): string[] {
  return med.times.length > 0 ? med.times : [med.timeOfDay];
}

/** Se há dose no dia `key` (`YYYY-MM-DD`). */
export function occursOn(med: MedicationSchedule, key: string): boolean {
  const [year, month, day] = key.split('-').map(Number);
  if (med.frequency === 'WEEKLY') {
    // 1 = segunda ... 7 = domingo.
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7;
    return med.weekdays.includes(weekday);
  }
  if (med.frequency === 'MONTHLY') {
    // Dia 31 num mês curto vale o último dia dele.
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return day === Math.min(med.monthDay ?? 1, lastDay);
  }
  return true;
}

/** Quantas doses o remédio tem no dia. */
export function dosesOn(med: MedicationSchedule, key: string): number {
  return occursOn(med, key) ? timesOf(med).length : 0;
}
