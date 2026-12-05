import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WeatherService } from '../weather/weather.service';
import { CropLifecycleEngine } from '../harvest-intelligence/engines/crop-lifecycle.engine';
import { Crop } from '../crops/crop.entity';
import { CalendarEvent } from '../calendar/calendar-event.entity';
import { FarmerCropsService } from './farmer-crops.service';
import { Fao56IrrigationEngine } from './engines/fao56-irrigation.engine';
import { AdaptiveCalendarEngine } from './engines/adaptive-calendar.engine';
import { aggregateWeatherByIstDay, toIstDateString } from '../common/utils/ist-time.util';

@Injectable()
export class CropCycleAgronomyService {
  constructor(
    private readonly farmerCropsService: FarmerCropsService,
    private readonly weatherService: WeatherService,
    private readonly lifecycleEngine: CropLifecycleEngine,
    private readonly irrigationEngine: Fao56IrrigationEngine,
    private readonly adaptiveCalendarEngine: AdaptiveCalendarEngine,
    @InjectRepository(Crop)
    private readonly cropsRepository: Repository<Crop>,
    @InjectRepository(CalendarEvent)
    private readonly calendarEventsRepository: Repository<CalendarEvent>,
  ) {}

  async assess(farmerCropId: string, userId: string) {
    const cycle = await this.farmerCropsService.findOne(farmerCropId, userId);
    if (cycle.status !== 'active') {
      throw new BadRequestException('Agronomy assessments are available for active crop cycles only.');
    }
    if (!cycle.sowingDate) {
      throw new BadRequestException('Sowing date must be set before an agronomy assessment can run.');
    }

    const crop = await this.cropsRepository.findOne({ where: { id: cycle.cropId } });
    if (!crop) throw new NotFoundException('Crop not found in master catalog.');

    const sowingDate = new Date(cycle.sowingDate);
    const weatherHistory = await this.weatherService.getWeatherHistory(
      cycle.parcelId,
      userId,
      sowingDate,
      new Date(),
    );
    const sowingIstDate = toIstDateString(sowingDate);
    const dailyIst = aggregateWeatherByIstDay(
      weatherHistory.history.map((item) => ({
        timestamp: item.timestamp,
        temperature: item.temperature,
        rainfall: item.rainfall,
        humidity: item.humidity,
      })),
    );
    const dailyTemperatures = dailyIst
      .filter((bucket) => bucket.meanTemperatureC !== null && bucket.localDateIst >= sowingIstDate)
      .map((bucket) => ({
        date:
          bucket.localDateIst === sowingIstDate
            ? sowingDate
            : new Date(`${bucket.localDateIst}T12:00:00+05:30`),
        meanTemperatureC: bucket.meanTemperatureC as number,
      }));
    const phenology = this.lifecycleEngine.compute(
      sowingDate,
      crop.durationDays ?? 90,
      cycle.expectedHarvestDate ? new Date(cycle.expectedHarvestDate) : null,
      crop.cropName,
      dailyTemperatures,
    );

    let irrigation: ReturnType<Fao56IrrigationEngine['calculate']> | null = null;
    let forecastUnavailableReason: string | null = null;
    try {
      const forecast = await this.weatherService.getForecast(cycle.parcelId, userId);
      irrigation = this.irrigationEngine.calculate({
        cropName: crop.cropName,
        sowingDate,
        durationDays: crop.durationDays ?? 90,
        latitude: forecast.latitude,
        forecasts: forecast.forecasts,
      });
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) throw error;
      forecastUnavailableReason = error.message;
    }

    const existingEvents = await this.calendarEventsRepository.find({
      where: { farmerCropId: cycle.id },
      select: { eventDate: true, taskName: true, isCancelled: true },
    });
    const suggestions = irrigation
      ? this.adaptiveCalendarEngine.suggest(irrigation, existingEvents)
      : [];

    return {
      farmerCropId: cycle.id,
      cropName: crop.cropName,
      phenology: {
        lifecycleStage: phenology.lifecycleStage,
        daysElapsed: phenology.daysElapsed,
        daysRemaining: phenology.daysRemaining,
        growthPercentage: phenology.growthPercentage,
        phenologyMethod: phenology.phenologyMethod,
        growingDegreeDays: phenology.growingDegreeDays,
        gddBaseTemperatureC: phenology.gddBaseTemperatureC,
        gddObservedDays: phenology.gddObservedDays,
        gddExpectedDays: phenology.gddExpectedDays,
        gddCoveragePercent: phenology.gddCoveragePercent,
        gddIsComplete: phenology.gddIsComplete,
        gddDataSource: 'stored OpenWeather observations only; missing days are not imputed',
      },
      irrigation,
      forecastUnavailableReason,
      adaptiveCalendar: {
        suggestions,
        persistence: 'preview-only; apply suggestions to append new tasks without changing existing or completed tasks',
      },
    };
  }

  async applyAdaptiveCalendar(farmerCropId: string, userId: string) {
    const assessment = await this.assess(farmerCropId, userId);
    if (!assessment.irrigation) {
      throw new ServiceUnavailableException(
        `Cannot apply adaptive calendar suggestions: ${assessment.forecastUnavailableReason || 'OpenWeather forecast is unavailable.'}`,
      );
    }
    const suggestions = assessment.adaptiveCalendar.suggestions;
    if (!suggestions.length) {
      return { added: 0, message: 'No new weather-based calendar tasks are indicated.' };
    }

    await this.calendarEventsRepository.save(
      suggestions.map((suggestion) => this.calendarEventsRepository.create({
        farmerCropId: assessment.farmerCropId,
        eventDate: new Date(`${suggestion.eventDate}T00:00:00.000Z`),
        taskName: suggestion.taskName,
        taskDescription: suggestion.taskDescription,
        generatedByWeather: true,
        generatedByAi: false,
        sourceConditionId: null,
      })),
    );
    return {
      added: suggestions.length,
      message: 'Weather-based tasks were appended. Existing and completed calendar events were not modified.',
    };
  }
}
