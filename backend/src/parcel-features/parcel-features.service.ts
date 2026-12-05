import { Injectable, Logger, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { validateParcelCoordinates } from '../common/utils/coordinate-validator.util';
import {
  toIstDateString,
  toIstTimestampString,
} from '../common/utils/ist-time.util';
import { LandParcelsService } from '../land-parcels/land-parcels.service';
import { SoilIntelligenceService } from '../soil-intelligence/soil-intelligence.service';
import { DetailedSoilGridsProfile } from '../soil-intelligence/soilgrids.types';
import {
  ClimateNormalsEvidence,
  ClimateNormalsService,
} from '../weather/climate-normals.service';
import { WeatherService } from '../weather/weather.service';
import {
  ParcelFeatureBundle,
  ParcelFeatureEntry,
} from './parcel-feature.types';

const SOIL_ESTIMATE_TTL_DAYS = 180;
const WEATHER_CURRENT_TTL_MINUTES = 30;
const WEATHER_FORECAST_TTL_HOURS = 3;

@Injectable()
export class ParcelFeaturesService {
  private readonly logger = new Logger(ParcelFeaturesService.name);

  constructor(
    private readonly landParcelsService: LandParcelsService,
    private readonly soilIntelligenceService: SoilIntelligenceService,
    private readonly weatherService: WeatherService,
    private readonly climateNormalsService: ClimateNormalsService,
    @Optional() private readonly dataSource?: DataSource,
  ) {}

  async getParcelFeatures(
    parcelId: string,
    userId: string,
    options?: {
      refresh?: boolean;
      season?: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round';
    },
  ): Promise<ParcelFeatureBundle> {
    const parcel = await this.landParcelsService.findOneByUser(parcelId, userId);
    const coords = validateParcelCoordinates(
      parcel.latitude,
      parcel.longitude,
      `parcel ${parcelId} feature aggregation`,
    );
    const district = parcel.district ?? parcel.landProfile?.district ?? null;
    const state = parcel.state ?? parcel.landProfile?.state ?? null;
    const irrigationType = parcel.irrigationType ?? parcel.landProfile?.irrigationType ?? null;
    const reportedSoilType = parcel.soilType ?? parcel.landProfile?.soilType ?? null;
    const season = options?.season ?? 'Kharif';
    const now = new Date();
    const nowIso = now.toISOString();

    // Retrieve multi-domain signals in parallel, isolating provider outages honestly
    let soil: DetailedSoilGridsProfile | null = null;
    let soilError: string | null = null;
    const soilPromise = this.soilIntelligenceService
      .getDetailedParcelSoil(coords.latitude, coords.longitude, String(parcel.id))
      .then((res) => {
        soil = res;
      })
      .catch((err: any) => {
        soilError = err?.message || 'Soil provider unavailable';
      });

    let currentWeather: Awaited<ReturnType<WeatherService['getCurrentWeather']>> | null = null;
    let currentWeatherError: string | null = null;
    const currentWeatherPromise = this.weatherService
      .getCurrentWeather(String(parcel.id), userId)
      .then((res) => {
        currentWeather = res;
      })
      .catch((err: any) => {
        currentWeatherError = err?.message || 'OpenWeather current observation unavailable';
      });

    let forecastWeather: Awaited<ReturnType<WeatherService['getForecast']>> | null = null;
    let forecastError: string | null = null;
    const forecastPromise = this.weatherService
      .getForecast(String(parcel.id), userId)
      .then((res) => {
        forecastWeather = res;
      })
      .catch((err: any) => {
        forecastError = err?.message || 'OpenWeather forecast unavailable';
      });

    let historyWeather: Awaited<ReturnType<WeatherService['getWeatherHistory']>> | null = null;
    const historyPromise = this.weatherService
      .getWeatherHistory(String(parcel.id), userId)
      .then((res) => {
        historyWeather = res;
      })
      .catch(() => {
        historyWeather = null;
      });

    let climateNormals: ClimateNormalsEvidence | null = null;
    const normalsPromise = this.climateNormalsService
      .findSeasonalNormals(state, district, season)
      .then((res) => {
        climateNormals = res;
      })
      .catch(() => {
        climateNormals = null;
      });

    await Promise.all([
      soilPromise,
      currentWeatherPromise,
      forecastPromise,
      historyPromise,
      normalsPromise,
    ]);

    const featureRecords: ParcelFeatureEntry[] = [];
    const missingFeatures: string[] = [];

    // 1. Soil Features (preserving per-property depth + lab vs modeled provenance)
    if (!soil) {
      missingFeatures.push('soil_profile');
      featureRecords.push({
        parcelId: String(parcel.id),
        featureId: 'soil_profile',
        category: 'soil',
        value: null,
        unit: 'pH / % / g/kg',
        sourceProvider: 'Unavailable',
        observationDate: null,
        observationDateIst: null,
        retrievedAt: nowIso,
        soilDepth: null,
        measurementClassification: 'unavailable',
        isEstimated: true,
        qualityStatus: 'missing',
        freshnessStatus: 'missing',
        metadata: { error: soilError },
      });
    } else {
      const s = soil as DetailedSoilGridsProfile;
      const soilPropSpecs: Array<{
        key: keyof DetailedSoilGridsProfile['topsoil'];
        id: string;
        unit: string;
      }> = [
        { key: 'pH', id: 'soil_ph', unit: 'pH' },
        { key: 'sandPercent', id: 'soil_sand_pct', unit: '%' },
        { key: 'clayPercent', id: 'soil_clay_pct', unit: '%' },
        { key: 'siltPercent', id: 'soil_silt_pct', unit: '%' },
        { key: 'organicCarbonGPerKg', id: 'soil_organic_carbon', unit: 'g/kg' },
        { key: 'nitrogenGPerKg', id: 'soil_nitrogen_total', unit: 'g/kg' },
      ];

      for (const spec of soilPropSpecs) {
        const val = s.topsoil[spec.key];
        const prov = s.propertyProvenance?.[spec.key];
        const isLab =
          prov?.measurementType === 'laboratory_measurement' ||
          (!prov && s.measurementType === 'laboratory_measurement');
        const obsDate = prov?.observedAt ?? s.retrievedAt;
        if (val === null) {
          missingFeatures.push(spec.id);
        }
        featureRecords.push({
          parcelId: String(parcel.id),
          featureId: spec.id,
          category: 'soil',
          value: val,
          unit: spec.unit,
          sourceProvider: prov?.source ?? s.source,
          observationDate: obsDate,
          observationDateIst: obsDate ? toIstDateString(obsDate) : null,
          retrievedAt: s.retrievedAt,
          soilDepth: prov?.depth ?? (s.depthsReturned[0] || '0-5cm'),
          measurementClassification:
            val === null
              ? 'unavailable'
              : isLab
                ? 'laboratory_measurement'
                : 'modeled_spatial_estimate',
          isEstimated: !isLab,
          qualityStatus:
            val === null
              ? 'missing'
              : s.conflictingMeasurements?.some((c) => c.property === spec.key)
                ? 'conflict'
                : 'valid',
          freshnessStatus: val === null ? 'missing' : 'fresh',
          metadata: {
            rootZoneCovered: Boolean(s.rootZoneCovered),
            spatialResolutionMeters: isLab ? 0 : s.spatialResolutionMeters,
          },
        });
      }
    }

    // 2. Current Weather Observation Features
    const cw = currentWeather as Awaited<ReturnType<WeatherService['getCurrentWeather']>> | null;
    if (!cw) {
      missingFeatures.push('weather_current_observation');
      featureRecords.push({
        parcelId: String(parcel.id),
        featureId: 'weather_current_observation',
        category: 'weather_current',
        value: null,
        unit: 'degC',
        sourceProvider: 'OpenWeather API',
        observationDate: null,
        observationDateIst: null,
        retrievedAt: nowIso,
        soilDepth: null,
        measurementClassification: 'unavailable',
        isEstimated: false,
        qualityStatus: 'missing',
        freshnessStatus: 'missing',
        metadata: { error: currentWeatherError },
      });
    } else {
      const obsDate = cw.timestamp ? new Date(cw.timestamp).toISOString() : nowIso;
      const obsIst = cw.localDateIst ?? toIstDateString(obsDate);
      const cwFreshness = cw.freshnessStatus ?? 'fresh';
      for (const [id, value, unit] of [
        ['weather_current_temperature', cw.temperature, 'degC'],
        ['weather_current_humidity', cw.humidity, '%'],
        ['weather_current_rainfall', cw.rainfall, 'mm/h'],
        ['weather_current_wind_speed', cw.windSpeed, 'm/s'],
      ] as const) {
        featureRecords.push({
          parcelId: String(parcel.id),
          featureId: id,
          category: 'weather_current',
          value,
          unit,
          sourceProvider: cw.source === 'cache' ? 'OpenWeather (Cached)' : 'OpenWeather API',
          observationDate: obsDate,
          observationDateIst: obsIst,
          retrievedAt: cw.cachedAt ? new Date(cw.cachedAt).toISOString() : nowIso,
          soilDepth: null,
          measurementClassification: 'current_observation',
          isEstimated: false,
          qualityStatus: 'valid',
          freshnessStatus: cwFreshness,
        });
      }
    }

    // 3. Short-Term Forecast Summary (Explicitly distinguished from climatology!)
    const fw = forecastWeather as Awaited<ReturnType<WeatherService['getForecast']>> | null;
    const forecastSummary = (() => {
      const slots = fw?.forecasts ?? [];
      if (!fw || !slots.length) {
        missingFeatures.push('weather_short_term_forecast');
        return {
          available: false,
          source: 'OpenWeather 5-day Forecast',
          fetchedAt: null,
          slotsCount: 0,
          forecastMinTempC: null,
          forecastMaxTempC: null,
          forecastTotalRainfallMm: null,
          freshnessStatus: 'missing' as const,
          climatologyDisclaimer: '5-day forecast unavailable; never substituted as seasonal climatology.',
          error: forecastError,
        };
      }
      const temps = slots.map((s) => s.temperature).filter(Number.isFinite);
      const rains = slots.map((s) => s.rainfall ?? 0).filter(Number.isFinite);
      return {
        available: true,
        source: fw.source === 'cache' ? 'OpenWeather Forecast (Cached)' : 'OpenWeather 5-day Forecast',
        fetchedAt: fw.fetchedAt ? new Date(fw.fetchedAt).toISOString() : nowIso,
        slotsCount: slots.length,
        forecastMinTempC: temps.length ? Number(Math.min(...temps).toFixed(2)) : null,
        forecastMaxTempC: temps.length ? Number(Math.max(...temps).toFixed(2)) : null,
        forecastTotalRainfallMm: rains.length ? Number(rains.reduce((a, b) => a + b, 0).toFixed(2)) : 0,
        freshnessStatus: fw.freshnessStatus ?? ('fresh' as const),
        climatologyDisclaimer:
          fw.climatologyDisclaimer ||
          '5-day short-term forecast is operational weather guidance only, not historical seasonal climatology.',
      };
    })();

    featureRecords.push({
      parcelId: String(parcel.id),
      featureId: 'weather_short_term_forecast_rainfall_5d',
      category: 'weather_forecast',
      value: forecastSummary.forecastTotalRainfallMm,
      unit: 'mm/5d',
      sourceProvider: forecastSummary.source,
      observationDate: forecastSummary.fetchedAt,
      observationDateIst: forecastSummary.fetchedAt ? toIstDateString(forecastSummary.fetchedAt) : null,
      retrievedAt: nowIso,
      soilDepth: null,
      measurementClassification: forecastSummary.available ? 'short_term_forecast' : 'unavailable',
      isEstimated: true,
      qualityStatus: forecastSummary.available ? 'valid' : 'missing',
      freshnessStatus: forecastSummary.freshnessStatus,
      metadata: {
        slotsCount: forecastSummary.slotsCount,
        disclaimer: forecastSummary.climatologyDisclaimer,
      },
    });

    // 4. Historical District Climate Normals (honest availability check)
    const cn = climateNormals as ClimateNormalsEvidence | null;
    if (!cn?.available) {
      missingFeatures.push('historical_district_climate_normals');
    }
    featureRecords.push({
      parcelId: String(parcel.id),
      featureId: 'historical_seasonal_rainfall_normal',
      category: 'historical_climate',
      value: cn?.available ? cn.seasonalRainfallMm : null,
      unit: 'mm/season',
      sourceProvider: cn?.sourceDataset || 'District Climate Normals',
      observationDate: cn?.available ? cn.baselinePeriod : null,
      observationDateIst: null,
      retrievedAt: nowIso,
      soilDepth: null,
      measurementClassification: cn?.available ? 'historical_climatology' : 'unavailable',
      isEstimated: false,
      qualityStatus: cn?.available ? 'valid' : 'missing',
      freshnessStatus: cn?.available ? 'fresh' : 'missing',
      metadata: {
        season,
        unavailableReason: cn?.unavailableReason ?? 'Historical district climate normals unavailable.',
      },
    });

    const weatherCurrentSummary = {
      available: Boolean(cw),
      source: cw ? (cw.source === 'cache' ? 'OpenWeather (Cached)' : 'OpenWeather API') : 'Unavailable',
      observedAt: cw?.timestamp ? new Date(cw.timestamp).toISOString() : null,
      localDateIst: cw?.timestamp ? toIstDateString(cw.timestamp) : null,
      temperatureC: cw?.temperature ?? null,
      humidityPct: cw?.humidity ?? null,
      rainfallMm: cw?.rainfall ?? null,
      windSpeedMs: cw?.windSpeed ?? null,
      windDirectionDeg: cw?.windDirectionDeg ?? null,
      freshnessStatus: cw ? (cw.freshnessStatus ?? 'fresh') : ('missing' as const),
    };

    const hw = historyWeather as Awaited<ReturnType<WeatherService['getWeatherHistory']>> | null;
    const istDailySummary = hw?.dailyAggregatesIst ?? [];
    const cachePolicy = {
      soilEstimateTtlDays: SOIL_ESTIMATE_TTL_DAYS,
      weatherCurrentTtlMinutes: WEATHER_CURRENT_TTL_MINUTES,
      weatherForecastTtlHours: WEATHER_FORECAST_TTL_HOURS,
    };

    const persistedRecordId = await this.persistParcelFeatureRecord({
      parcelId: String(parcel.id),
      farmerProfileId: String(parcel.farmerProfileId),
      latitude: coords.latitude,
      longitude: coords.longitude,
      district,
      state,
      featureRecords,
      soilSummary: soil,
      weatherCurrentSummary,
      weatherForecastSummary: forecastSummary,
      historicalClimateSummary: climateNormals,
      istDailySummary,
      now,
    });

    return {
      parcelId: String(parcel.id),
      farmerProfileId: String(parcel.farmerProfileId),
      parcelName: parcel.parcelName ?? null,
      coordinates: {
        latitude: coords.latitude,
        longitude: coords.longitude,
        locationAccuracy: parcel.locationAccuracy ?? 'unknown',
      },
      locationContext: {
        district,
        state,
        irrigationType,
        reportedSoilType,
      },
      featureRecords,
      soilSummary: soil,
      weatherCurrentSummary,
      weatherForecastSummary: forecastSummary,
      historicalClimateSummary: climateNormals,
      istDailySummary,
      missingFeatures: Array.from(new Set(missingFeatures)),
      cachePolicy,
      persistedRecordId,
      aggregatedAt: nowIso,
      aggregatedAtIst: toIstTimestampString(now),
    };
  }

  private async persistParcelFeatureRecord(params: {
    parcelId: string;
    farmerProfileId: string;
    latitude: number;
    longitude: number;
    district: string | null;
    state: string | null;
    featureRecords: ParcelFeatureEntry[];
    soilSummary: DetailedSoilGridsProfile | null;
    weatherCurrentSummary: ParcelFeatureBundle['weatherCurrentSummary'];
    weatherForecastSummary: ParcelFeatureBundle['weatherForecastSummary'];
    historicalClimateSummary: ClimateNormalsEvidence | null;
    istDailySummary: ParcelFeatureBundle['istDailySummary'];
    now: Date;
  }): Promise<string | null> {
    if (!this.dataSource) return null;

    const soilFetchedAt = params.soilSummary?.retrievedAt
      ? new Date(params.soilSummary.retrievedAt)
      : null;
    const soilExpiresAt = soilFetchedAt
      ? new Date(soilFetchedAt.getTime() + SOIL_ESTIMATE_TTL_DAYS * 24 * 60 * 60 * 1000)
      : null;
    const cwFetchedAt = params.weatherCurrentSummary.observedAt
      ? new Date(params.weatherCurrentSummary.observedAt)
      : null;
    const cwExpiresAt = cwFetchedAt
      ? new Date(cwFetchedAt.getTime() + WEATHER_CURRENT_TTL_MINUTES * 60 * 1000)
      : null;
    const fwFetchedAt = params.weatherForecastSummary.fetchedAt
      ? new Date(params.weatherForecastSummary.fetchedAt)
      : null;
    const fwExpiresAt = fwFetchedAt
      ? new Date(fwFetchedAt.getTime() + WEATHER_FORECAST_TTL_HOURS * 60 * 60 * 1000)
      : null;

    try {
      const rows = await this.dataSource.query(
        `INSERT INTO parcel_feature_records (
           parcel_id, farmer_profile_id, latitude, longitude, district, state,
           feature_records, soil_snapshot, weather_current_snapshot,
           weather_forecast_snapshot, historical_climate_snapshot, ist_daily_summary,
           soil_fetched_at, soil_expires_at,
           weather_current_fetched_at, weather_current_expires_at,
           weather_forecast_fetched_at, weather_forecast_expires_at,
           aggregated_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7::jsonb, $8::jsonb, $9::jsonb,
           $10::jsonb, $11::jsonb, $12::jsonb,
           $13, $14, $15, $16, $17, $18,
           $19, $19
         )
         ON CONFLICT (parcel_id) DO UPDATE SET
           latitude = EXCLUDED.latitude,
           longitude = EXCLUDED.longitude,
           district = EXCLUDED.district,
           state = EXCLUDED.state,
           feature_records = EXCLUDED.feature_records,
           soil_snapshot = COALESCE(EXCLUDED.soil_snapshot, parcel_feature_records.soil_snapshot),
           weather_current_snapshot = EXCLUDED.weather_current_snapshot,
           weather_forecast_snapshot = EXCLUDED.weather_forecast_snapshot,
           historical_climate_snapshot = COALESCE(EXCLUDED.historical_climate_snapshot, parcel_feature_records.historical_climate_snapshot),
           ist_daily_summary = EXCLUDED.ist_daily_summary,
           soil_fetched_at = COALESCE(EXCLUDED.soil_fetched_at, parcel_feature_records.soil_fetched_at),
           soil_expires_at = COALESCE(EXCLUDED.soil_expires_at, parcel_feature_records.soil_expires_at),
           weather_current_fetched_at = EXCLUDED.weather_current_fetched_at,
           weather_current_expires_at = EXCLUDED.weather_current_expires_at,
           weather_forecast_fetched_at = EXCLUDED.weather_forecast_fetched_at,
           weather_forecast_expires_at = EXCLUDED.weather_forecast_expires_at,
           aggregated_at = EXCLUDED.aggregated_at,
           updated_at = EXCLUDED.updated_at
         RETURNING id`,
        [
          params.parcelId,
          params.farmerProfileId,
          params.latitude,
          params.longitude,
          params.district,
          params.state,
          JSON.stringify(params.featureRecords),
          params.soilSummary ? JSON.stringify(params.soilSummary) : null,
          JSON.stringify(params.weatherCurrentSummary),
          JSON.stringify(params.weatherForecastSummary),
          params.historicalClimateSummary ? JSON.stringify(params.historicalClimateSummary) : null,
          JSON.stringify(params.istDailySummary),
          soilFetchedAt,
          soilExpiresAt,
          cwFetchedAt,
          cwExpiresAt,
          fwFetchedAt,
          fwExpiresAt,
          params.now,
        ],
      );
      return rows?.[0]?.id != null ? String(rows[0].id) : null;
    } catch (err: any) {
      this.logger.debug(`Persistent parcel_feature_records upsert skipped: ${err?.message}`);
      return null;
    }
  }
}
