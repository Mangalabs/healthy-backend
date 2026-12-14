import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { FASTING_PLANS } from '../fasting.rules';
import type { FastingPlanValue } from '../fasting.rules';

const isoMessage = { message: 'A data deve estar no formato ISO-8601 válido.' };

export class StartFastDto {
  /** Para quem começou antes de abrir o app; sem ele, vale agora. */
  @IsISO8601({ strict: true }, isoMessage)
  @IsOptional()
  startedAt?: string;

  /** Só para este jejum; sem ele, vale o plano do dia. */
  @IsIn(FASTING_PLANS, { message: 'Plano de jejum inválido.' })
  @IsOptional()
  plan?: FastingPlanValue;
}

export class EndFastDto {
  @IsISO8601({ strict: true }, isoMessage)
  @IsOptional()
  endedAt?: string;
}

/** Jejum lançado depois que já acabou. */
export class AddFastDto {
  @IsISO8601({ strict: true }, isoMessage)
  startedAt: string;

  @IsISO8601({ strict: true }, isoMessage)
  endedAt: string;

  @IsIn(FASTING_PLANS, { message: 'Plano de jejum inválido.' })
  @IsOptional()
  plan?: FastingPlanValue;
}

export class UpdateFastDto {
  @IsISO8601({ strict: true }, isoMessage)
  @IsOptional()
  startedAt?: string;

  @IsISO8601({ strict: true }, isoMessage)
  @IsOptional()
  endedAt?: string;

  @IsIn(FASTING_PLANS, { message: 'Plano de jejum inválido.' })
  @IsOptional()
  plan?: FastingPlanValue;
}

export const MOODS = ['GREAT', 'GOOD', 'OK', 'BAD'] as const;
export type Mood = (typeof MOODS)[number];

const dayMessage = { message: 'O dia deve estar no formato AAAA-MM-DD.' };

export class NotesQueryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, dayMessage)
  date: string;
}

export class AddNoteDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, dayMessage)
  date: string;

  @IsString()
  @MinLength(1, { message: 'Escreva alguma coisa.' })
  @MaxLength(500, { message: 'A anotação vai até 500 letras.' })
  text: string;

  @IsIn(MOODS, { message: 'Humor inválido.' })
  @IsOptional()
  mood?: Mood;
}
