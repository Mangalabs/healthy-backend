import {
  IsEnum,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  Matches,
} from 'class-validator';
import { MedicationStatus } from '@prisma/client';
import { DOSE_SLOT } from '../medication-schedule';

export class LogMedicationDto {
  @IsEnum(MedicationStatus, {
    message: 'Status inválido. Use TAKEN, SKIPPED ou MISSED.',
  })
  @IsNotEmpty()
  status: MedicationStatus;

  @IsISO8601(
    { strict: true },
    { message: 'A data deve ser num formato ISO-8601 válido.' },
  )
  @IsNotEmpty()
  loggedAt: string;

  /** Qual dose é esta. Com ela, repetir o envio não duplica o registro. */
  @IsOptional()
  @Matches(DOSE_SLOT, { message: 'A dose deve ser AAAA-MM-DDTHH:MM.' })
  scheduledFor?: string;
}
