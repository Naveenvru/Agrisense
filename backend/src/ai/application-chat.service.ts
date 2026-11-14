import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { User } from '../users/user.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { FarmerCrop, CropStatus } from '../farmer-crops/farmer-crop.entity';
import { CalendarEvent } from '../calendar/calendar-event.entity';
import { GeminiService } from '../gemini/gemini.service';
import { MarketService } from '../market/market.service';
import { AiMlServiceClient } from './ai-ml-service.client';
import { IntentRouterService } from './routing/intent-router.service';
import { WeatherMongoService } from '../mongodb/weather/weather-mongo.service';

@Injectable()
export class ApplicationChatService {
  private readonly logger = new Logger(ApplicationChatService.name);

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(FarmerProfile) private readonly profiles: Repository<FarmerProfile>,
    @InjectRepository(FarmerCrop) private readonly crops: Repository<FarmerCrop>,
    @InjectRepository(CalendarEvent) private readonly events: Repository<CalendarEvent>,
    private readonly gemini: GeminiService,
    private readonly market: MarketService,
    private readonly aiMl: AiMlServiceClient,
    private readonly intents: IntentRouterService,
    private readonly dataSource: DataSource,
    private readonly weather: WeatherMongoService,
  ) {}

  async answer(userId: string, prompt: string, history: Array<{ role: string; content: string }> = []) {
    const intent = this.intents.classify(prompt);
    const profile = await this.profiles.findOne({ where: { userId } });
    const user = await this.users.findOne({ where: { id: userId }, select: { id: true, name: true, preferredLanguage: true } });
    if (!profile || !user) throw new ServiceUnavailableException('Authenticated farmer profile is not available.');

    const context: Record<string, unknown> = {
      retrievedAt: new Date().toISOString(),
      intent,
      farmer: { name: user.name, language: user.preferredLanguage, district: profile.district, state: profile.state, village: profile.village },
      land: [],
      crops: [],
      tasks: [],
      market: [],
      knowledge: [],
    };

    const cropRows = await this.crops.find({
      where: { parcel: { farmerProfileId: profile.id }, status: CropStatus.ACTIVE },
      relations: { parcel: true, crop: true },
      take: 25,
    });
    context.crops = cropRows.map((crop) => ({
      id: crop.id,
      crop: crop.crop?.cropName ?? crop.cropVariety,
      variety: crop.cropVariety,
      sowingDate: crop.sowingDate,
      expectedHarvestDate: crop.expectedHarvestDate,
      parcel: crop.parcel?.parcelName,
      soil: crop.parcel?.soilType,
      irrigation: crop.parcel?.irrigationType,
      areaAcres: crop.parcel?.areaAcres,
    }));
    context.land = cropRows.map((crop) => ({
      id: crop.parcel?.id,
      name: crop.parcel?.parcelName,
      areaAcres: crop.parcel?.areaAcres,
      soil: crop.parcel?.soilType,
      irrigation: crop.parcel?.irrigationType,
      district: crop.parcel?.district ?? profile.district,
      state: crop.parcel?.state ?? profile.state,
      locationAccuracy: crop.parcel?.locationAccuracy,
    })).filter((value, index, values) => value.id && values.findIndex((item) => item.id === value.id) === index);

    try {
      const location = await this.dataSource.query(
        `SELECT ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude
         FROM farmer_land_parcels WHERE farmer_profile_id = $1 AND location IS NOT NULL
         ORDER BY created_at DESC LIMIT 1`,
        [profile.id],
      );
      if (location[0]) {
        const latitude = Number(location[0].latitude);
        const longitude = Number(location[0].longitude);
        const locationId = `${latitude.toFixed(4)}_${longitude.toFixed(4)}`;
        const weather = await this.weather.getLatestWeather(locationId);
        context.weather = weather ? {
          timestamp: weather.timestamp,
          temperature: weather.temperature,
          humidity: weather.humidity,
          rainfall: weather.rainfall,
          windSpeed: weather.windSpeed,
          condition: weather.weatherCondition,
          source: weather.source,
        } : { unavailable: true, reason: 'No cached weather observation for the farmer location' };
        context.land = { parcels: context.land, centroid: { latitude, longitude } };
      }
    } catch (error) {
      this.logger.warn(`Could not retrieve farmer geospatial/weather context: ${error instanceof Error ? error.message : String(error)}`);
      context.weather = { unavailable: true };
    }

    const needsTasks = intent === 'GENERAL_AGRICULTURE_QUERY' || /\b(task|work|pending|overdue|calendar|schedule)\b|ಕೆಲಸ|ಕಾರ್ಯ|ಬಾಕಿ|ಕ್ಯಾಲೆಂಡರ್/i.test(prompt);
    if (needsTasks) {
      const tasks = await this.events.find({
        where: { farmerCrop: { parcel: { farmerProfileId: profile.id }, status: CropStatus.ACTIVE } },
        relations: { farmerCrop: { parcel: true, crop: true } },
        order: { eventDate: 'ASC' },
        take: 100,
      });
      context.tasks = tasks.map((task) => ({
        date: task.eventDate,
        task: task.taskName,
        description: task.taskDescription,
        status: task.isCompleted ? 'completed' : task.eventDate < new Date() ? 'overdue' : 'pending',
        crop: task.farmerCrop?.crop?.cropName ?? task.farmerCrop?.cropVariety,
        updatedAt: task.updatedAt,
      }));
    }

    if (intent === 'CURRENT_COMMODITY_PRICE' || intent === 'HISTORICAL_COMMODITY_PRICE' || intent === 'PRICE_COMPARISON' || intent === 'PRICE_EXPLANATION') {
      const crop = cropRows.find((row) => prompt.toLocaleLowerCase().includes((row.crop?.cropName ?? row.cropVariety ?? '').toLocaleLowerCase()));
      if (crop || cropRows.length === 1) {
        const selectedCrop = crop ?? cropRows[0];
        const records = await this.market.getPricesForUser(userId, {
          commodity: selectedCrop.crop?.cropName ?? selectedCrop.cropVariety ?? undefined,
          district: profile.district ?? undefined,
          state: profile.state ?? undefined,
          limit: 10,
        });
        context.market = records.map((record: any) => ({
          crop: record.crop ?? record.commodity,
          market: record.market,
          date: record.date,
          modalPrice: record.modalPrice,
          minimumPrice: record.minimumPrice,
          maximumPrice: record.maximumPrice,
          arrivalQuantity: record.arrivalQuantity,
          source: record.source,
          observedAt: record.updatedAt ?? record.createdAt,
        }));
      } else {
        context.market = { unavailable: true, reason: 'More than one registered crop matches the farmer profile; specify the crop to retrieve its market records.' };
      }
    }

    const cropFilter = cropRows.length === 1 ? (cropRows[0].crop?.cropName ?? cropRows[0].cropVariety ?? undefined) : undefined;
    const rag = await this.aiMl.searchRag(prompt, 5, cropFilter);
    context.knowledge = (rag.results ?? [])
      .filter((item: any) => Number(item.relevance_score ?? item.score ?? 0) >= 0.35)
      .slice(0, 5)
      .map((item: any) => ({
        title: item.title,
        content: item.content ?? item.document,
        source: item.publisher ?? item.source,
        sourceDate: item.source_date ?? item.date,
        relevance: item.relevance_score ?? item.score,
      }));

    const groundedPrompt = [
      `Farmer question: ${prompt}`,
      `Intent: ${intent}`,
      'Use only the structured AgriSense context below and retrieved knowledge. Do not invent missing prices, weather, tasks, dates, records, or recommendations.',
      'If a requested value is absent or stale, say that it is unavailable and identify the source timestamp. Answer in the farmer language when possible.',
      `Context JSON:\n${JSON.stringify(context)}`,
      `Recent conversation:\n${JSON.stringify(history.slice(-8))}`,
    ].join('\n\n');
    let response: { text: string; model: string };
    try {
      response = await this.gemini.generateResponse({ prompt: groundedPrompt }, userId);
    } catch (geminiError: any) {
      this.logger.warn(`Gemini generation unavailable (${geminiError?.message}). Falling back to local Ollama / AI microservice.`);
      try {
        const localResponse = await this.aiMl.chat(groundedPrompt, history);
        response = {
          text: localResponse.text,
          model: localResponse.model || 'gemma3:4b (Ollama Local)',
        };
      } catch (localError: any) {
        this.logger.error(`Both Gemini and local AI microservice failed: ${localError instanceof Error ? localError.message : String(localError)}`);
        throw geminiError;
      }
    }
    return { ...response, intent, language: user.preferredLanguage, context: { retrievedAt: context.retrievedAt, knowledgeCount: (context.knowledge as unknown[]).length, marketCount: (context.market as unknown[]).length } };
  }
}
