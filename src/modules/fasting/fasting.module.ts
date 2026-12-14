import { Module } from '@nestjs/common';
import { GamificationModule } from '../gamification/gamification.module';
import { FastingController } from './fasting.controller';
import { FastingService } from './fasting.service';
import { JournalService } from './journal.service';

@Module({
  imports: [GamificationModule],
  controllers: [FastingController],
  providers: [FastingService, JournalService],
})
export class FastingModule {}
