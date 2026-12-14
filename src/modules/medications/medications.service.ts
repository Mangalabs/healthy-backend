import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CreateMedicationDto } from './dto/create-medication.dto';
import { LogMedicationDto } from './dto/log-medication.dto';
import { Medication, MedicationLog, Prisma } from '@prisma/client';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MedicationSchedule, timesOf } from './medication-schedule';

/** A agenda pedida, já em ordem e sem os campos que não valem para ela. */
function scheduleFrom(dto: CreateMedicationDto): MedicationSchedule {
  const times = [...(dto.times ?? [dto.timeOfDay || '08:00'])].sort();
  const frequency = dto.frequency || 'DAILY';
  return {
    frequency,
    times,
    timeOfDay: times[0],
    weekdays:
      frequency === 'WEEKLY' ? [...dto.weekdays].sort((a, b) => a - b) : [],
    monthDay: frequency === 'MONTHLY' ? dto.monthDay : null,
  };
}

const sameSchedule = (a: MedicationSchedule, b: MedicationSchedule) =>
  JSON.stringify([a.frequency, timesOf(a), a.weekdays, a.monthDay]) ===
  JSON.stringify([b.frequency, timesOf(b), b.weekdays, b.monthDay]);

@Injectable()
export class MedicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async create(
    profileId: string,
    dto: CreateMedicationDto,
  ): Promise<Medication> {
    return await this.prisma.medication.create({
      data: {
        profileId,
        name: dto.name,
        dosage: dto.dosage,
        stockCount: dto.stockCount ?? 0,
        ...scheduleFrom(dto),
        color: dto.color || '#E24A5C',
        icon: dto.icon || 'pill',
        isActive: dto.active ?? dto.isActive ?? true,
      },
    });
  }

  async update(
    profileId: string,
    medicationId: string,
    dto: CreateMedicationDto,
  ): Promise<Medication> {
    const medication = await this.findActive(profileId, medicationId);
    const schedule = scheduleFrom(dto);

    return await this.prisma.medication.update({
      where: { id: medicationId },
      data: {
        name: dto.name,
        dosage: dto.dosage,
        stockCount: dto.stockCount,
        ...schedule,
        // Agenda nova: os lembretes não cobram o que ficou para trás.
        scheduledSince: sameSchedule(medication, schedule)
          ? undefined
          : new Date(),
      },
    });
  }

  private async findActive(
    profileId: string,
    medicationId: string,
  ): Promise<Medication> {
    const medication = await this.prisma.medication.findFirst({
      where: { id: medicationId, profileId, isActive: true, deletedAt: null },
    });

    if (!medication) {
      throw new NotFoundException('Medicamento ativo não encontrado.');
    }

    return medication;
  }

  async findAllActive(profileId: string): Promise<Medication[]> {
    return await this.prisma.medication.findMany({
      where: {
        profileId,
        isActive: true,
        deletedAt: null,
      },
      orderBy: { timeOfDay: 'asc' },
    });
  }

  async deactivate(
    profileId: string,
    medicationId: string,
  ): Promise<Medication> {
    const medication = await this.prisma.medication.findFirst({
      where: { id: medicationId, profileId, deletedAt: null },
    });

    if (!medication) {
      throw new NotFoundException('Medicamento não encontrado.');
    }

    return await this.prisma.medication.update({
      where: { id: medicationId },
      data: { isActive: false },
    });
  }

  async logConsumption(
    profileId: string,
    medicationId: string,
    dto: LogMedicationDto,
  ): Promise<MedicationLog> {
    await this.findActive(profileId, medicationId);

    const { log, newlyTaken } = await this.saveDose(
      profileId,
      medicationId,
      dto,
    );

    if (newlyTaken) {
      await this.eventEmitter.emitAsync('habit.logged', {
        profileId,
        action: 'medication_taken',
        refId: medicationId,
      });
    }

    return log;
  }

  /**
   * Grava o registro de uma dose. O celular pode mandar a mesma dose mais de
   * uma vez (ficou sem rede): repetir não duplica nem baixa o estoque de novo.
   */
  private async saveDose(
    profileId: string,
    medicationId: string,
    dto: LogMedicationDto,
  ): Promise<{ log: MedicationLog; newlyTaken: boolean }> {
    const dose = dto.scheduledFor
      ? {
          medicationId_scheduledFor: {
            medicationId,
            scheduledFor: dto.scheduledFor,
          },
        }
      : null;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const previous = dose
          ? await tx.medicationLog.findUnique({ where: dose })
          : null;
        // Dose tomada não volta atrás: um "ignorar" que só chegou agora não a
        // apaga.
        if (
          previous &&
          (previous.status === 'TAKEN' || previous.status === dto.status)
        ) {
          return { log: previous, newlyTaken: false };
        }

        const data = {
          status: dto.status,
          loggedAt: new Date(dto.loggedAt),
        };
        const log = previous
          ? await tx.medicationLog.update({ where: { id: previous.id }, data })
          : await tx.medicationLog.create({
              data: {
                ...data,
                medicationId,
                profileId,
                scheduledFor: dto.scheduledFor,
              },
            });

        // Estoque zerado não impede registrar o que a pessoa tomou.
        if (dto.status === 'TAKEN') {
          await tx.medication.updateMany({
            where: { id: medicationId, stockCount: { gt: 0 } },
            data: { stockCount: { decrement: 1 } },
          });
        }

        return { log, newlyTaken: dto.status === 'TAKEN' };
      });
    } catch (error) {
      // Dois envios da mesma dose ao mesmo tempo: fica o que entrou primeiro.
      if (
        dose &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const log = await this.prisma.medicationLog.findUniqueOrThrow({
          where: dose,
        });
        return { log, newlyTaken: false };
      }
      throw error;
    }
  }

  async findLogs(
    profileId: string,
    startDate?: string,
    endDate?: string,
  ): Promise<MedicationLog[]> {
    const where: any = { profileId };

    if (startDate) {
      where.loggedAt = { gte: new Date(startDate) };
    }
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      where.loggedAt = { ...where.loggedAt, lte: end };
    }

    return await this.prisma.medicationLog.findMany({
      where,
      orderBy: { loggedAt: 'desc' },
      take: startDate || endDate ? undefined : 30,
      include: {
        medication: {
          select: {
            name: true,
            dosage: true,
            color: true,
            icon: true,
          },
        },
      },
    });
  }
}
