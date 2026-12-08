import { randomUUID } from 'crypto';
import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { WeatherMongoService } from '../mongodb/weather/weather-mongo.service';
import { WeatherApiService } from './weather-api.service';
import { AcquisitionLockService } from '../integrations/common/acquisition-lock.service';
import { EventBusService } from '../common/events/event-bus.service';
import { validateParcelCoordinates } from '../common/utils/coordinate-validator.util';
import {
  aggregateWeatherByIstDay,
  toIstDateString,
  toIstTimestampString,
} from '../common/utils/ist-time.util';
import {
  CurrentWeatherResponse,
  ForecastResponse,
  WeatherHistoryResponse,
  RegionalWeatherResponse,
} from './interfaces/weather-response.interface';

// Cache TTL defaults (overridable via env)
const DEFAULT_CURRENT_WEATHER_TTL_MINUTES = 30;
const DEFAULT_FORECAST_TTL_HOURS = 3;

function readPositiveNumberEnv(key: string, fallback: number): number {
  const raw = Number(process.env[key]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

@Injectable()
export class WeatherService implements OnModuleInit {
  private readonly logger = new Logger(WeatherService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly weatherMongoService: WeatherMongoService,
    private readonly weatherApiService: WeatherApiService,
    private readonly acquisitionLock: AcquisitionLockService,
    @Optional() private readonly eventBus?: EventBusService,
  ) {}

  onModuleInit(): void {
    this.eventBus?.subscribe<{ userId?: string }>('user.authenticated', (event) => {
      const userId = event.payload?.userId;
      if (!userId) return;
      void this.warmPrimaryParcelWeather(userId).catch((err) => {
        this.logger.warn(`Login weather warm skipped for user=${userId}: ${err?.message || err}`);
      });
    });
  }

  private async warmPrimaryParcelWeather(userId: string): Promise<void> {
    if (!this.dataSource || typeof this.dataSource.query !== 'function') return;
    const rows = await this.dataSource.query(
      `SELECT flp.id
       FROM farmer_land_parcels flp
       JOIN farmer_profiles fp ON fp.id = flp.farmer_profile_id
       WHERE fp.user_id = $1
         AND COALESCE(flp.location, flp.centroid) IS NOT NULL
       ORDER BY flp.id ASC
       LIMIT 1`,
      [userId],
    );
    if (!rows?.length) return;
    await this.getCurrentWeather(String(rows[0].id), userId);
  }

  // ---------------------------------------------------------------------------
  // GET CURRENT WEATHER
  // ---------------------------------------------------------------------------

  async getCurrentWeather(
    parcelId: string,
    userId: string,
  ): Promise<CurrentWeatherResponse> {
    const currentTtlMinutes = readPositiveNumberEnv(
      'WEATHER_CURRENT_CACHE_TTL_MINUTES',
      DEFAULT_CURRENT_WEATHER_TTL_MINUTES,
    );
    const parcel = await this.getParcelWithOwnershipCheck(parcelId, userId);
    const { latitude, longitude } = parcel;
    const locationId = this.buildLocationId(latitude, longitude);

    // 1. Check MongoDB cache
    const cached = await this.weatherMongoService.getLatestWeather(locationId);

    if (
      cached?.source === 'openweather'
      && this.isCacheValid(cached.timestamp, currentTtlMinutes)
    ) {
      this.logger.log(`Cache HIT for current weather | locationId=${locationId}`);
      return {
        locationId,
        parcelId,
        district: cached.district,
        state: cached.state,
        country: cached.country,
        latitude: cached.latitude,
        longitude: cached.longitude,
        timestamp: cached.timestamp,
        localDateIst: toIstDateString(cached.timestamp),
        timestampIst: toIstTimestampString(cached.timestamp),
        temperature: cached.temperature,
        tempMin: (cached as any).tempMin,
        tempMax: (cached as any).tempMax,
        feelsLike: (cached as any).feelsLike ?? cached.temperature,
        humidity: cached.humidity,
        rainfall: cached.rainfall,
        windSpeed: cached.windSpeed,
        windDirectionDeg: (cached as any).windDirectionDeg,
        pressure: cached.pressure,
        weatherCondition: cached.weatherCondition,
        weatherDescription: (cached as any).weatherDescription ?? cached.weatherCondition,
        weatherIcon: (cached as any).weatherIcon ?? '',
        visibility: (cached as any).visibility ?? 0,
        source: 'cache',
        dataClassification: 'current_observation',
        freshnessStatus: 'fresh',
        cachedAt: cached.timestamp,
      };
    }

    // 2. Cache MISS — call OpenWeather API (with stale OpenWeather cache fallback on upstream failure)
    this.logger.log(`Cache MISS for current weather | locationId=${locationId}. Calling OpenWeather API...`);
    let weatherData: any;
    let usedStaleCache = false;
    try {
      weatherData = await this.acquisitionLock.run(`weather:${locationId}:current`, async () => {
        const current = await this.weatherMongoService.getLatestWeather(locationId);
        if (
          current?.source === 'openweather'
          && this.isCacheValid(current.timestamp, currentTtlMinutes)
        ) return current;
        const fresh = await this.weatherApiService.fetchCurrentWeather(latitude, longitude);
        return this.weatherMongoService.saveWeather({ ...fresh, locationId, weatherType: 'current' } as any);
      });
    } catch (err: any) {
      if (cached?.source === 'openweather') {
        this.logger.warn(`OpenWeather current fetch failed (${err?.message}); returning stale cache for ${locationId}`);
        weatherData = cached;
        usedStaleCache = true;
      } else {
        throw err;
      }
    }

    this.logger.log(`Saved or reused weather record in MongoDB | locationId=${locationId}`);

    return {
      locationId,
      parcelId,
      district: weatherData.district,
      state: weatherData.state,
      country: weatherData.country,
      latitude: weatherData.latitude,
      longitude: weatherData.longitude,
      timestamp: weatherData.timestamp,
      localDateIst: toIstDateString(weatherData.timestamp),
      timestampIst: toIstTimestampString(weatherData.timestamp),
      temperature: weatherData.temperature,
      tempMin: (weatherData as any).tempMin,
      tempMax: (weatherData as any).tempMax,
      feelsLike: (weatherData as any).feelsLike ?? weatherData.temperature,
      humidity: weatherData.humidity,
      rainfall: weatherData.rainfall,
      windSpeed: weatherData.windSpeed,
      windDirectionDeg: (weatherData as any).windDirectionDeg,
      pressure: weatherData.pressure,
      weatherCondition: weatherData.weatherCondition,
      weatherDescription: (weatherData as any).weatherDescription ?? weatherData.weatherCondition,
      weatherIcon: (weatherData as any).weatherIcon ?? '',
      visibility: (weatherData as any).visibility ?? 0,
      source: usedStaleCache ? 'cache' : weatherData.source === 'openweather' ? 'openweather' : 'cache',
      dataClassification: 'current_observation',
      freshnessStatus: !usedStaleCache && this.isCacheValid(new Date(weatherData.timestamp), currentTtlMinutes) ? 'fresh' : 'stale',
      sourceUrl: (weatherData as any).sourceUrl,
    };
  }

  // ---------------------------------------------------------------------------
  // GET FORECAST
  // ---------------------------------------------------------------------------

  async getForecast(
    parcelId: string,
    userId: string,
  ): Promise<ForecastResponse> {
    const forecastTtlHours = readPositiveNumberEnv(
      'WEATHER_FORECAST_CACHE_TTL_HOURS',
      DEFAULT_FORECAST_TTL_HOURS,
    );
    const parcel = await this.getParcelWithOwnershipCheck(parcelId, userId);
    const { latitude, longitude } = parcel;
    const locationId = this.buildLocationId(latitude, longitude);

    // 1. Check MongoDB cache for forecasts from now onwards
    const now = new Date();
    const cachedForecasts = this.dedupeForecastSlots(
      await this.weatherMongoService.getForecast(locationId, now),
    );

    if (this.isForecastBatchFresh(cachedForecasts, forecastTtlHours, now)) {
      this.logger.log(`Cache HIT for forecast | locationId=${locationId}`);
      const batchFetchedAt = this.resolveForecastBatchFetchedAt(cachedForecasts);
      return {
        locationId,
        parcelId,
        latitude,
        longitude,
        source: 'cache',
        dataClassification: 'short_term_forecast',
        climatologyDisclaimer: '5-day / 3-hour short-term forecast is operational weather guidance, not seasonal climatology.',
        freshnessStatus: 'fresh',
        fetchedAt: batchFetchedAt,
        forecasts: cachedForecasts.map((f) => ({
          forecastDate: f.forecastDate,
          forecastDateIst: toIstDateString(f.forecastDate),
          temperature: f.temperature,
          tempMin: (f as any).tempMin,
          tempMax: (f as any).tempMax,
          feelsLike: f.feelsLike ?? f.temperature,
          humidity: f.humidity,
          rainProbability: f.rainProbability,
          rainfall: f.rainfall ?? 0,
          windSpeed: f.windSpeed,
          windDirectionDeg: (f as any).windDirectionDeg,
          weatherCondition: f.weatherCondition,
          weatherDescription: f.weatherDescription ?? f.weatherCondition,
          weatherIcon: f.weatherIcon ?? '',
        })),
      };
    }

    // 2. Cache MISS — fetch from OpenWeather under per-location lock and idempotently upsert slots
    this.logger.log(`Cache MISS for forecast | locationId=${locationId}. Calling OpenWeather API...`);
    let usedStaleCache = false;
    let forecastData: any[];
    try {
      forecastData = await this.acquisitionLock.run(`weather:${locationId}:forecast`, async () => {
        const refreshedCheck = this.dedupeForecastSlots(
          await this.weatherMongoService.getForecast(locationId, now),
        );
        if (this.isForecastBatchFresh(refreshedCheck, forecastTtlHours, now)) {
          return refreshedCheck;
        }

        const fresh = await this.weatherApiService.fetchForecast(latitude, longitude);
        const fetchedAt = new Date();
        const stamped = fresh.map((item) => ({
          ...item,
          locationId,
          fetchedAt: item.fetchedAt ?? fetchedAt,
        }));
        if (typeof this.weatherMongoService.saveForecastBatch === 'function') {
          await this.weatherMongoService.saveForecastBatch(stamped);
        } else {
          for (const item of stamped) {
            await this.weatherMongoService.saveForecast(item);
          }
        }
        return stamped;
      });
    } catch (err: any) {
      const openWeatherCached = cachedForecasts.filter((f) => !f.source || f.source === 'openweather');
      if (openWeatherCached.length > 0) {
        this.logger.warn(`OpenWeather forecast fetch failed (${err?.message}); returning stale forecast cache for ${locationId}`);
        forecastData = openWeatherCached;
        usedStaleCache = true;
      } else {
        throw err;
      }
    }

    const normalizedSlots = this.dedupeForecastSlots(forecastData);
    this.logger.log(`Stored ${normalizedSlots.length} forecast slots in MongoDB | locationId=${locationId}`);

    if (!usedStaleCache && normalizedSlots.length > 0) {
      await this.publishSevereForecastAlerts(userId, parcelId, normalizedSlots).catch(() => {});
    }

    return {
      locationId,
      parcelId,
      latitude,
      longitude,
      source: usedStaleCache ? 'cache' : 'openweather',
      dataClassification: 'short_term_forecast',
      climatologyDisclaimer: '5-day / 3-hour short-term forecast is operational weather guidance, not seasonal climatology.',
      freshnessStatus: usedStaleCache ? 'stale' : 'fresh',
      fetchedAt: this.resolveForecastBatchFetchedAt(normalizedSlots),
      forecasts: normalizedSlots.map((f) => ({
        forecastDate: f.forecastDate,
        forecastDateIst: toIstDateString(f.forecastDate),
        temperature: f.temperature,
        tempMin: (f as any).tempMin,
        tempMax: (f as any).tempMax,
        feelsLike: f.feelsLike ?? f.temperature,
        humidity: f.humidity,
        rainProbability: f.rainProbability,
        rainfall: f.rainfall ?? 0,
        windSpeed: f.windSpeed,
        windDirectionDeg: (f as any).windDirectionDeg,
        weatherCondition: f.weatherCondition,
        weatherDescription: f.weatherDescription ?? f.weatherCondition,
        weatherIcon: f.weatherIcon ?? '',
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // GET WEATHER HISTORY
  // ---------------------------------------------------------------------------

  async getWeatherHistory(
    parcelId: string,
    userId: string,
    startDate?: Date,
    endDate?: Date,
  ): Promise<WeatherHistoryResponse> {
    const parcel = await this.getParcelWithOwnershipCheck(parcelId, userId);
    const { latitude, longitude } = parcel;
    const locationId = this.buildLocationId(latitude, longitude);

    const start = startDate ?? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000); // default: last 7 days
    const end = endDate ?? new Date();

    const history = await this.weatherMongoService.getWeatherHistory(locationId, start, end);
    const dailyAggregatesIst = aggregateWeatherByIstDay(
      history.map((h) => ({
        timestamp: h.timestamp,
        temperature: h.temperature,
        humidity: h.humidity,
        rainfall: h.rainfall,
        windSpeed: h.windSpeed,
      })),
    );

    return {
      locationId,
      parcelId,
      startDate: start,
      endDate: end,
      historySourceType: 'application_collected_observations',
      dataClassification: 'historical_observations',
      historicalLimitation:
        'Contains weather observations previously collected and stored by AgriSense; does not provide an external official historical climate archive.',
      timezone: 'Asia/Kolkata',
      dailyAggregatesIst,
      history: history.map((h) => ({
        timestamp: h.timestamp,
        localDateIst: toIstDateString(h.timestamp),
        temperature: h.temperature,
        humidity: h.humidity,
        rainfall: h.rainfall,
        windSpeed: h.windSpeed,
        windDirectionDeg: (h as any).windDirectionDeg,
        pressure: h.pressure,
        weatherCondition: h.weatherCondition,
        weatherType: (h as any).weatherType ?? 'current',
        fetchedAt: (h as any).fetchedAt,
      })),
    };
  }

  async getRegionalCurrent(regionId: string): Promise<RegionalWeatherResponse> {
    const rows = await this.dataSource.query(
      `SELECT geographic_id AS "regionId", level,
              ST_Y(ST_PointOnSurface(boundary_geom)) AS latitude,
              ST_X(ST_PointOnSurface(boundary_geom)) AS longitude,
              district_name AS district, state_name AS state, country_name AS country
         FROM administrative_boundaries
        WHERE geographic_id = $1
        LIMIT 1`,
      [regionId],
    );
    if (!rows[0]) throw new NotFoundException('The selected administrative region is not available.');
    const region = rows[0];
    const locationId = `region:${region.regionId}`;
    const currentTtlMinutes = readPositiveNumberEnv(
      'WEATHER_CURRENT_CACHE_TTL_MINUTES',
      DEFAULT_CURRENT_WEATHER_TTL_MINUTES,
    );
    const cached = await this.weatherMongoService.getLatestWeather(locationId);
    const stale = cached?.source !== 'openweather'
      || !this.isCacheValid(cached.timestamp, currentTtlMinutes);
    if (!stale) return this.toRegionalResponse(cached, region, false);

    try {
      const saved = await this.acquisitionLock.run(`weather:${locationId}:current`, async () => {
        const current = await this.weatherMongoService.getLatestWeather(locationId);
        if (
          current?.source === 'openweather'
          && this.isCacheValid(current.timestamp, currentTtlMinutes)
        ) return current;
        const weather = await this.weatherApiService.fetchCurrentWeather(
          Number(region.latitude),
          Number(region.longitude),
        );
        return this.weatherMongoService.saveWeather({
        ...weather,
        locationId,
        regionId: region.regionId,
        geographicResolutionLevel: region.level,
        weatherType: 'current',
        district: region.district || weather.district,
        state: region.state || weather.state,
        country: region.country || weather.country,
        fetchedAt: new Date(),
        } as any);
      });
      return this.toRegionalResponse(saved, region, false);
    } catch (error) {
      if (cached?.source === 'openweather') return this.toRegionalResponse(cached, region, true);
      throw error;
    }
  }

  private toRegionalResponse(weather: any, region: any, stale: boolean): RegionalWeatherResponse {
    return {
      regionId: region.regionId,
      geographicResolutionLevel: region.level,
      locationId: weather.locationId,
      district: region.district || weather.district,
      state: region.state || weather.state,
      country: region.country || weather.country,
      timestamp: weather.timestamp,
      temperature: weather.temperature,
      feelsLike: weather.feelsLike ?? weather.temperature,
      humidity: weather.humidity,
      rainfall: weather.rainfall,
      windSpeed: weather.windSpeed,
      pressure: weather.pressure,
      weatherCondition: weather.weatherCondition,
      weatherDescription: weather.weatherDescription ?? weather.weatherCondition,
      weatherIcon: weather.weatherIcon ?? '',
      visibility: weather.visibility ?? 0,
      source: stale ? 'cache' : weather.source === 'openweather' ? 'openweather' : 'cache',
      sourceUrl: weather.sourceUrl,
      cachedAt: weather.fetchedAt ?? weather.timestamp,
      stale,
    };
  }

  // ---------------------------------------------------------------------------
  // Private utilities
  // ---------------------------------------------------------------------------

  private async getParcelWithOwnershipCheck(
    parcelId: string,
    userId: string,
  ): Promise<{ latitude: number; longitude: number }> {
    // 1. Resolve the farmer_profile_id for this user
    const profileRows = await this.dataSource.query(
      `SELECT id FROM farmer_profiles WHERE user_id = $1 LIMIT 1`,
      [userId],
    );

    if (!profileRows.length) {
      throw new NotFoundException(
        'Farmer profile not found. Please create a farmer profile first.',
      );
    }

    const farmerProfileId = profileRows[0].id;

    // 2. Load parcel with PostGIS coordinates, enforce ownership
    const parcelRows = await this.dataSource.query(
      `SELECT
         id,
         farmer_profile_id AS "farmerProfileId",
         ST_Y(COALESCE(location, centroid)::geometry) AS "latitude",
         ST_X(COALESCE(location, centroid)::geometry) AS "longitude"
       FROM farmer_land_parcels
       WHERE id = $1`,
      [parcelId],
    );

    if (!parcelRows.length) {
      throw new NotFoundException('Land parcel not found.');
    }

    const parcel = parcelRows[0];

    if (parcel.farmerProfileId !== farmerProfileId) {
      throw new ForbiddenException(
        'You do not have permission to access this land parcel.',
      );
    }

    if (parcel.latitude === null || parcel.longitude === null) {
      throw new NotFoundException(
        'This land parcel has no registered coordinate or boundary centroid. Add a map location or farm boundary first.',
      );
    }

    return validateParcelCoordinates(
      parcel.latitude,
      parcel.longitude,
      'weather lookup',
    );
  }

  private buildLocationId(latitude: number, longitude: number): string {
    return `${latitude.toFixed(4)}_${longitude.toFixed(4)}`;
  }

  private async publishSevereForecastAlerts(
    userId: string,
    parcelId: string,
    slots: Array<{ forecastDate: Date; temperature: number; rainfall?: number; windSpeed?: number }>,
  ): Promise<void> {
    if (!this.eventBus) return;
    const windowSlots = slots.slice(0, 8); // next ~24 hours
    const maxTemp = Math.max(...windowSlots.map((s) => Number(s.temperature ?? -999)));
    const maxWind = Math.max(...windowSlots.map((s) => Number(s.windSpeed ?? 0)));
    const totalRain24h = windowSlots.reduce((sum, s) => sum + Number(s.rainfall ?? 0), 0);
    const observedDateIst = toIstDateString(new Date());

    const alerts: Array<{
      alertType: 'heat_stress' | 'heavy_rain' | 'high_wind';
      title: string;
      message: string;
    }> = [];
    if (totalRain24h >= 35) {
      alerts.push({
        alertType: 'heavy_rain',
        title: 'Heavy Rainfall Forecast',
        message: `24h forecast rainfall reaches ${totalRain24h.toFixed(1)} mm for parcel #${parcelId}. Pause spraying/fertilizer application and check field drainage.`,
      });
    }
    if (maxTemp >= 40) {
      alerts.push({
        alertType: 'heat_stress',
        title: 'Heat Stress Advisory',
        message: `Peak forecast temperature reaches ${maxTemp.toFixed(1)}°C for parcel #${parcelId}. Prioritize early-morning or evening irrigation.`,
      });
    }
    if (maxWind >= 14) {
      alerts.push({
        alertType: 'high_wind',
        title: 'High Wind Advisory',
        message: `Forecast wind speed reaches ${maxWind.toFixed(1)} m/s for parcel #${parcelId}. Avoid foliar spraying drift.`,
      });
    }

    for (const alert of alerts) {
      await this.eventBus.publish({
        type: 'weather.alert.triggered',
        id: randomUUID(),
        source: 'WeatherService',
        occurredAt: new Date(),
        version: 1,
        payload: {
          userId,
          parcelId,
          observedDateIst,
          ...alert,
        },
      });
    }
  }

  private isCacheValid(timestamp: Date, ttlMinutes: number): boolean {
    const expiresAt = new Date(timestamp.getTime() + ttlMinutes * 60 * 1000);
    return new Date() < expiresAt;
  }

  private dedupeForecastSlots<T extends { forecastDate: Date; fetchedAt?: Date; createdAt?: Date; updatedAt?: Date }>(
    forecasts: T[],
  ): T[] {
    const bySlot = new Map<number, T>();
    for (const item of forecasts) {
      const slotMs = new Date(item.forecastDate).getTime();
      if (!Number.isFinite(slotMs)) continue;
      const existing = bySlot.get(slotMs);
      const itemTime = new Date(item.fetchedAt ?? item.updatedAt ?? item.createdAt ?? 0).getTime();
      const existingTime = existing
        ? new Date(existing.fetchedAt ?? existing.updatedAt ?? existing.createdAt ?? 0).getTime()
        : -1;
      if (!existing || itemTime >= existingTime) {
        bySlot.set(slotMs, item);
      }
    }
    return [...bySlot.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, value]) => value);
  }

  private resolveForecastBatchFetchedAt(
    forecasts: Array<{ fetchedAt?: Date; createdAt?: Date }>,
  ): Date | undefined {
    const times = forecasts
      .map((item) => item.fetchedAt ?? item.createdAt)
      .filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()))
      .map((d) => d.getTime());
    if (!times.length) return undefined;
    return new Date(Math.min(...times));
  }

  private isForecastBatchFresh(
    forecasts: Array<{ fetchedAt?: Date; createdAt?: Date; source?: string }>,
    ttlHours: number,
    now: Date,
  ): boolean {
    if (!forecasts.length) return false;
    const ttlMs = ttlHours * 60 * 60 * 1000;
    for (const item of forecasts) {
      if (item.source && item.source !== 'openweather') return false;
      const retrievedAt = item.fetchedAt ?? item.createdAt;
      if (!(retrievedAt instanceof Date) || Number.isNaN(retrievedAt.getTime())) {
        return false;
      }
      if (now.getTime() - retrievedAt.getTime() >= ttlMs) {
        return false;
      }
    }
    return true;
  }
}
