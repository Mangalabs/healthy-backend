import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { WeatherService } from './weather.service';
import { WeatherReport } from './weather.types';

class CitiesQuery {
  @IsString()
  @MaxLength(60)
  q: string;
}

/** No corpo, e não na URL, para as coordenadas não irem para os logs. */
class ReportDto {
  @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) lon?: number;
  @IsOptional() @Matches(/^\d{7}$/) ibge?: string;
  @IsOptional() @IsIn(['gps', 'manual']) source?: 'gps' | 'manual';
}

@UseGuards(JwtAuthGuard)
@Controller('weather')
export class WeatherController {
  constructor(private readonly weather: WeatherService) {}

  @Get('cities')
  async cities(@Query() query: CitiesQuery) {
    const found = await this.weather.search(query.q);
    return found.map(({ ibge, name, uf }) => ({ ibge, name, uf }));
  }

  @Post('report')
  @HttpCode(200)
  async report(@Body() dto: ReportDto): Promise<WeatherReport> {
    return this.weather.report(await this.weather.resolve(dto));
  }
}
