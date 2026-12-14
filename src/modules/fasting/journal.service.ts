import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AddNoteDto } from './dto/fasting.dto';

/** Anotações do diário. Não valem ponto nenhum. */
@Injectable()
export class JournalService {
  constructor(private readonly prisma: PrismaService) {}

  list(profileId: string, date: string) {
    return this.prisma.journalNote.findMany({
      where: { profileId, dayKey: date },
      orderBy: { createdAt: 'asc' },
    });
  }

  add(profileId: string, dto: AddNoteDto) {
    return this.prisma.journalNote.create({
      data: {
        profileId,
        dayKey: dto.date,
        text: dto.text.trim(),
        mood: dto.mood,
      },
    });
  }

  async remove(profileId: string, id: string) {
    const result = await this.prisma.journalNote.deleteMany({
      where: { id, profileId },
    });
    if (result.count === 0) {
      throw new NotFoundException('Anotação não encontrada.');
    }
    return { id };
  }
}
