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
import { FarmerCropsService } from './farmer-crops.service';
import { Fao56IrrigationEngine } from './engines/fao56-irrigation.engine';
import { AdaptiveCalendarEngine } from './engines/adaptive-calendar.engine';
import { aggregateWeatherByIstDay, toIstDateString } from '../common/utils/ist-time.util';
import { CalendarPersistenceService } from '../calendar/calendar-persistence.service';
import { createHash } from 'crypto';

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
    private readonly calendarPersistence: CalendarPersistenceService,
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

    const calendarState = await this.calendarPersistence.readState(cycle.id, userId);
    const existingEvents = calendarState.events.filter((event) => !event.isSuperseded);
    const suggestions = irrigation
      ? this.adaptiveCalendarEngine.suggest(irrigation, existingEvents)
      : [];

    return {
      farmerCropId: cycle.id,
      calendarRevision: calendarState.revision,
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

    const fingerprint = createHash('sha256').update(JSON.stringify(suggestions)).digest('hex').slice(0, 32);
    const result = await this.calendarPersistence.applyTasks({
      farmerId: userId,
      farmerCropId: assessment.farmerCropId,
      expectedRevision: assessment.calendarRevision,
      idempotencyKey: `weather-adaptive:${farmerCropId}:${assessment.calendarRevision}:${fingerprint}`,
      sourceModule: 'weather-agronomy',
      reason: 'Added weather-based monitoring suggestions after the farmer requested application.',
      generationMethod: 'deterministic',
      evidence: { source: 'stored OpenWeather forecast', calculation: 'existing FAO-56 screening' },
      tasks: suggestions.map((suggestion) => ({
        eventDate: suggestion.eventDate,
        taskName: suggestion.taskName,
        taskDescription: suggestion.taskDescription,
        generatedByWeather: true,
        generatedByAi: false,
      })),
      mode: 'append',
      notify: true,
    });
    return {
      added: result.added,
      revisionNumber: result.revisionNumber,
      message: result.added
        ? 'Weather-based tasks were committed. Existing, completed, cancelled, and superseded calendar records were preserved.'
        : 'No new weather-based tasks were added because the suggestions already exist.',
    };
  }
}
