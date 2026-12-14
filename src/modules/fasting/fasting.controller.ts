import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import {
  AddFastDto,
  AddNoteDto,
  EndFastDto,
  NotesQueryDto,
  StartFastDto,
  UpdateFastDto,
} from './dto/fasting.dto';
import { FastingService } from './fasting.service';
import { JournalService } from './journal.service';

@UseGuards(JwtAuthGuard)
@Controller('fasting')
export class FastingController {
  constructor(
    private readonly fasting: FastingService,
    private readonly journal: JournalService,
  ) {}

  @Get()
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.fasting.overview(user.profileId);
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthenticatedUser) {
    return this.fasting.stats(user.profileId);
  }

  @Get('notes')
  notes(@CurrentUser() user: AuthenticatedUser, @Query() query: NotesQueryDto) {
    return this.journal.list(user.profileId, query.date);
  }

  @Post('notes')
  addNote(@CurrentUser() user: AuthenticatedUser, @Body() dto: AddNoteDto) {
    return this.journal.add(user.profileId, dto);
  }

  @Delete('notes/:id')
  removeNote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.journal.remove(user.profileId, id);
  }

  @Post('start')
  start(@CurrentUser() user: AuthenticatedUser, @Body() dto: StartFastDto) {
    return this.fasting.start(user.profileId, dto.startedAt, dto.plan);
  }

  @Post('end')
  @HttpCode(200)
  end(@CurrentUser() user: AuthenticatedUser, @Body() dto: EndFastDto) {
    return this.fasting.end(user.profileId, dto.endedAt);
  }

  @Post()
  add(@CurrentUser() user: AuthenticatedUser, @Body() dto: AddFastDto) {
    return this.fasting.add(user.profileId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateFastDto,
  ) {
    return this.fasting.update(user.profileId, id, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.fasting.remove(user.profileId, id);
  }
}
