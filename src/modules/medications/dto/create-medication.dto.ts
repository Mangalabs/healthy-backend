import {
  IsString,
  IsNotEmpty,
  IsInt,
  Min,
  Max,
  Matches,
  IsOptional,
  IsBoolean,
  IsIn,
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ArrayUnique,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { FREQUENCIES, TIME_OF_DAY } from '../medication-schedule';

const TIME_MESSAGE =
  'O horário deve estar no formato HH:MM (ex: 08:00, 22:30).';

export class CreateMedicationDto {
  @IsString()
  @IsNotEmpty({ message: 'O nome do medicamento é obrigatório.' })
  name: string;

  @IsString()
  @IsNotEmpty({ message: 'A dosagem é obrigatória (ex: 1 comprimido, 500mg).' })
  dosage: string;

  @IsOptional()
  @Transform(({ value }) => (value !== undefined ? Number(value) : undefined))
  @IsInt()
  @Min(0, { message: 'O stock não pode ser negativo.' })
  stockCount?: number;

  @IsOptional()
  @Transform(({ value }) => (value !== undefined ? Number(value) : undefined))
  @IsInt()
  @Min(1, { message: 'O lowStockThreshold deve ser no mínimo 1.' })
  lowStockThreshold?: number;

  /** Horário único, de clientes antigos; `times` tem prioridade. */
  @IsOptional()
  @IsString()
  @Matches(TIME_OF_DAY, { message: TIME_MESSAGE })
  timeOfDay?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'Informe ao menos um horário.' })
  @ArrayMaxSize(12, { message: 'No máximo 12 horários por dia.' })
  @ArrayUnique({ message: 'Há horários repetidos.' })
  @Matches(TIME_OF_DAY, { each: true, message: TIME_MESSAGE })
  times?: string[];

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsString()
  @IsOptional()
  color?: string;

  @IsString()
  @IsOptional()
  icon?: string;

  @IsOptional()
  @IsIn(FREQUENCIES, { message: 'Frequência inválida.' })
  frequency?: string;

  /** Só para WEEKLY: 1 = segunda ... 7 = domingo. */
  @ValidateIf((dto: CreateMedicationDto) => dto.frequency === 'WEEKLY')
  @IsArray({ message: 'Escolha os dias da semana.' })
  @ArrayMinSize(1, { message: 'Escolha ao menos um dia da semana.' })
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  weekdays?: number[];

  /** Só para MONTHLY. */
  @ValidateIf((dto: CreateMedicationDto) => dto.frequency === 'MONTHLY')
  @IsInt({ message: 'Informe o dia do mês.' })
  @Min(1)
  @Max(31)
  monthDay?: number;
}
