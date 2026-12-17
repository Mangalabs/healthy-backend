import { Module } from '@nestjs/common';
import { PlacesService } from './geo/places.service';
import { WeatherConfig } from './weather.config';
import { WeatherController } from './weather.controller';
import { WeatherService } from './weather.service';

@Module({
  controllers: [WeatherController],
  providers: [WeatherConfig, PlacesService, WeatherService],
})
export class WeatherModule {}
