import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { WeatherMongoService } from '../mongodb/weather/weather-mongo.service';
import { WeatherApiService } from './weather-api.service';
import { AcquisitionLockService } from '../integrations/common/acquisition-lock.service';
import { GeminiService } from '../gemini/gemini.service';
import {
  CurrentWeatherResponse,
  ForecastResponse,
  WeatherHistoryResponse,
  RegionalWeatherResponse,
} from './interfaces/weather-response.interface';

// Cache TTL constants
const CURRENT_WEATHER_TTL_MINUTES = 30;
const FORECAST_TTL_HOURS = 3;

@Injectable()
export class WeatherService {
  private readonly logger = new Logger(WeatherService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly weatherMongoService: WeatherMongoService,
    private readonly weatherApiService: WeatherApiService,
    private readonly acquisitionLock: AcquisitionLockService,
    private readonly geminiService: GeminiService,
  ) {}

  // ---------------------------------------------------------------------------
  // GET CURRENT WEATHER
  // ---------------------------------------------------------------------------

  async getCurrentWeather(
    parcelId: string,
    userId: string,
  ): Promise<CurrentWeatherResponse> {
    const parcel = await this.getParcelWithOwnershipCheck(parcelId, userId);
    const { latitude, longitude } = parcel;
    const locationId = this.buildLocationId(latitude, longitude);

    // 1. Check MongoDB cache
    const cached = await this.weatherMongoService.getLatestWeather(locationId);

    if (cached && this.isCacheValid(cached.timestamp, CURRENT_WEATHER_TTL_MINUTES)) {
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
        temperature: cached.temperature,
        feelsLike: (cached as any).feelsLike ?? cached.temperature,
        humidity: cached.humidity,
        rainfall: cached.rainfall,
        windSpeed: cached.windSpeed,
        pressure: cached.pressure,
        weatherCondition: cached.weatherCondition,
        weatherDescription: (cached as any).weatherDescription ?? cached.weatherCondition,
        weatherIcon: (cached as any).weatherIcon ?? '',
        visibility: (cached as any).visibility ?? 0,
        source: 'cache',
        cachedAt: cached.timestamp,
      };
    }

    // 2. Cache MISS — call OpenWeather API
    this.logger.log(`Cache MISS for current weather | locationId=${locationId}. Calling OpenWeather API...`);
    const weatherData = await this.acquisitionLock.run(`weather:${locationId}:current`, async () => {
      const current = await this.weatherMongoService.getLatestWeather(locationId);
      if (current && this.isCacheValid(current.timestamp, CURRENT_WEATHER_TTL_MINUTES)) return current;
      const fresh = await this.fetchCurrentWeatherWithFallback(
        latitude,
        longitude,
        locationId,
      );
      return this.weatherMongoService.saveWeather({ ...fresh, locationId, weatherType: 'current' } as any);
    });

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
      temperature: weatherData.temperature,
      feelsLike: (weatherData as any).feelsLike ?? weatherData.temperature,
      humidity: weatherData.humidity,
      rainfall: weatherData.rainfall,
      windSpeed: weatherData.windSpeed,
      pressure: weatherData.pressure,
      weatherCondition: weatherData.weatherCondition,
      weatherDescription: (weatherData as any).weatherDescription ?? weatherData.weatherCondition,
      weatherIcon: (weatherData as any).weatherIcon ?? '',
      visibility: (weatherData as any).visibility ?? 0,
      source: weatherData.source === 'gemini-grounded' ? 'gemini-grounded' : 'openweather',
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
    const parcel = await this.getParcelWithOwnershipCheck(parcelId, userId);
    const { latitude, longitude } = parcel;
    const locationId = this.buildLocationId(latitude, longitude);

    // 1. Check MongoDB cache for forecasts from now onwards
    const now = new Date();
    const cachedForecasts = await this.weatherMongoService.getForecast(locationId, now);

    if (cachedForecasts.length > 0 && this.isForecastCacheValid((cachedForecasts[0] as any)['createdAt'] ?? now, FORECAST_TTL_HOURS)) {
      this.logger.log(`Cache HIT for forecast | locationId=${locationId}`);
      return {
        locationId,
        parcelId,
        latitude,
        longitude,
        source: 'cache',
        forecasts: cachedForecasts.map((f) => ({
          forecastDate: f.forecastDate,
          temperature: f.temperature,
          feelsLike: (f as any).feelsLike ?? f.temperature,
          humidity: f.humidity,
          rainProbability: f.rainProbability,
          windSpeed: f.windSpeed,
          weatherCondition: f.weatherCondition,
          weatherDescription: (f as any).weatherDescription ?? f.weatherCondition,
          weatherIcon: (f as any).weatherIcon ?? '',
        })),
      };
    }

    // 2. Cache MISS — fetch from OpenWeather
    this.logger.log(`Cache MISS for forecast | locationId=${locationId}. Calling OpenWeather API...`);
    const forecastData = await this.weatherApiService.fetchForecast(latitude, longitude);

    // 3. Store each forecast item in MongoDB
    for (const item of forecastData) {
      await this.weatherMongoService.saveForecast({ ...item, locationId });
    }

    this.logger.log(`Saved ${forecastData.length} forecast records to MongoDB | locationId=${locationId}`);

    return {
      locationId,
      parcelId,
      latitude,
      longitude,
      source: 'openweather',
      forecasts: forecastData.map((f) => ({
        forecastDate: f.forecastDate,
        temperature: f.temperature,
        feelsLike: (f as any).feelsLike ?? f.temperature,
        humidity: f.humidity,
        rainProbability: f.rainProbability,
        windSpeed: f.windSpeed,
        weatherCondition: f.weatherCondition,
        weatherDescription: (f as any).weatherDescription ?? f.weatherCondition,
        weatherIcon: (f as any).weatherIcon ?? '',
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

    return {
      locationId,
      parcelId,
      startDate: start,
      endDate: end,
      history: history.map((h) => ({
        timestamp: h.timestamp,
        temperature: h.temperature,
        humidity: h.humidity,
        rainfall: h.rainfall,
        windSpeed: h.windSpeed,
        pressure: h.pressure,
        weatherCondition: h.weatherCondition,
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
    const cached = await this.weatherMongoService.getLatestWeather(locationId);
    const stale = !cached || !this.isCacheValid(cached.timestamp, CURRENT_WEATHER_TTL_MINUTES);
    if (!stale) return this.toRegionalResponse(cached, region, false);

    try {
      const saved = await this.acquisitionLock.run(`weather:${locationId}:current`, async () => {
        const current = await this.weatherMongoService.getLatestWeather(locationId);
        if (current && this.isCacheValid(current.timestamp, CURRENT_WEATHER_TTL_MINUTES)) return current;
        const weather = await this.fetchRegionalWeatherWithFallback(region);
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
      if (cached) return this.toRegionalResponse(cached, region, true);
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
      source: weather.source === 'cache'
        ? 'cache'
        : weather.source === 'gemini-grounded'
          ? 'gemini-grounded'
          : 'openweather',
      sourceUrl: weather.sourceUrl,
      cachedAt: weather.fetchedAt ?? weather.timestamp,
      stale,
    };
  }

  private async fetchCurrentWeatherWithFallback(
    latitude: number,
    longitude: number,
    locationId: string,
  ): Promise<any> {
    if (process.env.WEATHER_ACQUISITION_PROVIDER === 'openweather') {
      return this.weatherApiService.fetchCurrentWeather(latitude, longitude);
    }
    try {
      const result = await this.geminiService.searchLiveData({
        kind: 'weather',
        region: { geographicId: locationId, latitude: String(latitude), longitude: String(longitude) },
      });
      const grounded = this.mapGroundedWeather(result?.records?.[0], latitude, longitude, locationId);
      if (grounded) return grounded;
      throw new Error('Grounded weather response contained no valid record');
    } catch (error: any) {
      this.logger.warn(`Grounded weather acquisition unavailable; using OpenWeather fallback: ${error?.message || error}`);
      return this.weatherApiService.fetchCurrentWeather(latitude, longitude);
    }
  }

  private async fetchRegionalWeatherWithFallback(region: any): Promise<any> {
    const locationId = `region:${region.regionId}`;
    if (process.env.WEATHER_ACQUISITION_PROVIDER === 'openweather') {
      return this.weatherApiService.fetchCurrentWeather(Number(region.latitude), Number(region.longitude));
    }
    try {
      const result = await this.geminiService.searchLiveData({
        kind: 'weather',
        region: {
          geographicId: region.regionId,
          geographicResolutionLevel: region.level,
          state: region.state,
          district: region.district,
        },
      });
      const grounded = this.mapGroundedWeather(
        result?.records?.[0],
        Number(region.latitude),
        Number(region.longitude),
        locationId,
      );
      if (grounded) return grounded;
      throw new Error('Grounded regional weather response contained no valid record');
    } catch (error: any) {
      this.logger.warn(`Grounded regional weather unavailable; using OpenWeather fallback: ${error?.message || error}`);
      return this.weatherApiService.fetchCurrentWeather(Number(region.latitude), Number(region.longitude));
    }
  }

  private mapGroundedWeather(
    record: any,
    latitude: number,
    longitude: number,
    locationId: string,
  ): any | null {
    if (!record?.sourceUrl || !record?.observedAt) return null;
    const timestamp = new Date(record.observedAt);
    const temperature = Number(record.temperature);
    const humidity = Number(record.humidity);
    if (
      Number.isNaN(timestamp.getTime())
      || !Number.isFinite(temperature)
      || !Number.isFinite(humidity)
    ) return null;
    return {
      locationId,
      district: String(record.district || ''),
      state: String(record.state || ''),
      country: String(record.country || 'IN'),
      latitude,
      longitude,
      timestamp,
      temperature,
      feelsLike: Number(record.feelsLike ?? temperature),
      humidity,
      rainfall: Number(record.rainfall ?? 0),
      windSpeed: Number(record.windSpeed ?? 0),
      pressure: Number(record.pressure ?? 0),
      weatherCondition: String(record.condition || record.weatherCondition || 'Unknown'),
      weatherDescription: String(record.description || record.condition || 'Unknown'),
      weatherIcon: String(record.weatherIcon || ''),
      visibility: Number(record.visibility ?? 0),
      source: 'gemini-grounded',
      sourceUrl: String(record.sourceUrl),
      fetchedAt: new Date(),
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

    return {
      latitude: parseFloat(parcel.latitude),
      longitude: parseFloat(parcel.longitude),
    };
  }

  private buildLocationId(latitude: number, longitude: number): string {
    return `${latitude.toFixed(4)}_${longitude.toFixed(4)}`;
  }

  private isCacheValid(timestamp: Date, ttlMinutes: number): boolean {
    const expiresAt = new Date(timestamp.getTime() + ttlMinutes * 60 * 1000);
    return new Date() < expiresAt;
  }

  private isForecastCacheValid(createdAt: Date, ttlHours: number): boolean {
    const expiresAt = new Date(createdAt.getTime() + ttlHours * 60 * 60 * 1000);
    return new Date() < expiresAt;
  }
}
