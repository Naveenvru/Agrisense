import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { validateParcelCoordinates } from '../common/utils/coordinate-validator.util';
import {
  aggregateWeatherByIstDay,
  getIstDayBoundsUtc,
  toIstDateString,
  toIstTimestampString,
} from '../common/utils/ist-time.util';
import { WeatherMapper } from '../integrations/weather/weather.mapper';
import { SoilHealthCardFallbackProvider } from '../soil-intelligence/soil-provider.abstraction';
import { SoilIntelligenceService } from '../soil-intelligence/soil-intelligence.service';
import { SoilSuitabilityEngine } from '../soil-intelligence/soil-suitability.engine';
import { ParcelFeaturesController } from './parcel-features.controller';
import { ParcelFeaturesService } from './parcel-features.service';

describe('Phase 5 Soil & Weather Intelligence Integration', () => {
  describe('Coordinate validation (no (0,0) fallback)', () => {
    it('accepts valid Karnataka WGS84 coordinates and rejects null, invalid bounds, and (0,0)', () => {
      expect(validateParcelCoordinates(12.9716, 77.5946, 'Bengaluru')).toEqual({
        latitude: 12.9716,
        longitude: 77.5946,
      });

      expect(() => validateParcelCoordinates(null, 77.5, 'missing lat')).toThrow(BadRequestException);
      expect(() => validateParcelCoordinates(12.9, undefined, 'missing lon')).toThrow(BadRequestException);
      expect(() => validateParcelCoordinates(95, 77.5, 'lat > 90')).toThrow(BadRequestException);
      expect(() => validateParcelCoordinates(-91, 77.5, 'lat < -90')).toThrow(BadRequestException);
      expect(() => validateParcelCoordinates(12.9, 185, 'lon > 180')).toThrow(BadRequestException);
      expect(() => validateParcelCoordinates(0, 0, 'null island')).toThrow(BadRequestException);
      expect(() => validateParcelCoordinates('0', '0', 'string null island')).toThrow(BadRequestException);
    });
  });

  describe('Indian Standard Time (Asia/Kolkata) handling & midnight boundaries', () => {
    it('converts UTC instants cleanly to IST calendar dates and daily aggregates without UTC shift bugs', () => {
      // Exact UTC <-> IST midnight boundary: 18:30 UTC == 00:00+05:30 next day
      expect(toIstDateString('2026-12-05T18:29:59.999Z')).toBe('2026-12-05');
      expect(toIstDateString('2026-12-05T18:30:00.000Z')).toBe('2026-12-06');
      expect(toIstTimestampString('2026-12-05T19:00:00.000Z')).toBe('2026-12-06T00:30:00.000+05:30');

      const bounds = getIstDayBoundsUtc('2026-12-06');
      expect(bounds.startUtc.toISOString()).toBe('2026-12-05T18:30:00.000Z');
      expect(bounds.endUtc.toISOString()).toBe('2026-12-06T18:29:59.999Z');

      // Group early morning IST (prev UTC day 19:00Z & 20:00Z) + afternoon IST cleanly into 2026-12-06
      const buckets = aggregateWeatherByIstDay([
        { timestamp: '2026-12-05T19:00:00.000Z', temperature: 20, humidity: 80, rainfall: 2, windSpeed: 1.5 },
        { timestamp: '2026-12-06T08:00:00.000Z', temperature: 28, humidity: 60, rainfall: 3, windSpeed: 2.5 },
      ]);
      expect(buckets).toHaveLength(1);
      expect(buckets[0].localDateIst).toBe('2026-12-06');
      expect(buckets[0].meanTemperatureC).toBe(24);
      expect(buckets[0].totalRainfallMm).toBe(5);
      expect(buckets[0].observationCount).toBe(2);
    });
  });

  describe('Soil intelligence: persistent cache, manual lab precedence & conflict tracking', () => {
    it('uses persistent parcel_soil_cache before calling live SoilGrids', async () => {
      const cachedProfile = {
        topsoil: {
          pH: 6.4,
          sandPercent: 48,
          clayPercent: 24,
          siltPercent: 28,
          organicCarbonGPerKg: 7.1,
          nitrogenGPerKg: 0.7,
          bulkDensityGPerCm3: 1.31,
        },
        subsoil: null,
        depthsReturned: ['0-5cm'],
        hasSubsoilDepth: false,
        uncertainty: { pHIqrWidth: 0.5, sandIqrWidth: 8, clayIqrWidth: 6 },
        spatialResolutionMeters: 250,
        source: 'ISRIC SoilGrids v2.0',
        measurementType: 'modeled_spatial_estimate',
        retrievedAt: '2026-12-01T10:00:00.000Z',
      };

      const dataSourceMock: any = {
        query: jest.fn(async (sql: string) => {
          if (sql.includes('FROM parcel_soil_cache')) {
            return [{ mappedProfile: cachedProfile, retrievedAt: new Date('2026-12-01T10:00:00.000Z') }];
          }
          return [];
        }),
      };
      const soilGridsClientMock: any = {
        getDetailedProfile: jest.fn(),
      };

      const service = new SoilIntelligenceService(
        dataSourceMock,
        soilGridsClientMock,
        new SoilSuitabilityEngine(),
        { findOne: jest.fn() } as any,
        new SoilHealthCardFallbackProvider(dataSourceMock),
      );

      const res = await service.getDetailedParcelSoil(13.13, 78.13, '12');
      expect(res.cacheStatus).toBe('fresh_persistent_cache');
      expect(res.rootZoneCovered).toBe(false); // 0-5cm topsoil only
      expect(soilGridsClientMock.getDetailedProfile).not.toHaveBeenCalled();
    });

    it('gives manual laboratory Soil Health Card strict precedence over remote SoilGrids and preserves conflicting measurements', async () => {
      const dataSourceMock: any = {
        query: jest.fn(async (sql: string) => {
          if (sql.includes('FROM farmer_soil_tests')) {
            return [
              {
                pH: 7.4,
                sandPercent: null,
                clayPercent: null,
                siltPercent: null,
                organicCarbonGPerKg: 8.5,
                nitrogenGPerKg: null,
                bulkDensityGPerCm3: null,
                phosphorusKgHa: 28,
                potassiumKgHa: 210,
                originalMeasurement: { nitrogenKgHa: 320 },
                depthLabel: '0-15cm',
                sampleDate: '2026-11-25',
                labName: 'UAS KVK Lab',
                verified: true,
              },
              {
                pH: 6.2,
                sandPercent: null,
                clayPercent: null,
                siltPercent: null,
                organicCarbonGPerKg: 5.0,
                nitrogenGPerKg: null,
                bulkDensityGPerCm3: null,
                phosphorusKgHa: 18,
                potassiumKgHa: 160,
                originalMeasurement: {},
                depthLabel: '0-15cm',
                sampleDate: '2024-06-10',
                labName: 'Older Lab Sample',
                verified: true,
              },
            ];
          }
          return [];
        }),
      };

      const soilGridsClientMock: any = {
        getDetailedProfile: jest.fn(async () => ({
          topsoil: {
            pH: 6.1, // Differs from lab 7.4 -> must trigger conflict entry while lab 7.4 wins
            sandPercent: 50,
            clayPercent: 25,
            siltPercent: 25,
            organicCarbonGPerKg: 6.0,
            nitrogenGPerKg: 0.6,
            bulkDensityGPerCm3: 1.35,
          },
          subsoil: {
            pH: 6.3,
            sandPercent: 45,
            clayPercent: 30,
            siltPercent: 25,
            organicCarbonGPerKg: 4.5,
            nitrogenGPerKg: 0.4,
            bulkDensityGPerCm3: 1.4,
          },
          depthsReturned: ['0-5cm', '15-30cm'],
          hasSubsoilDepth: true,
          uncertainty: { pHIqrWidth: 0.9, sandIqrWidth: 10, clayIqrWidth: 8 },
          spatialResolutionMeters: 250,
          source: 'ISRIC SoilGrids v2.0',
          measurementType: 'modeled_spatial_estimate',
          retrievedAt: new Date().toISOString(),
        })),
      };

      const service = new SoilIntelligenceService(
        dataSourceMock,
        soilGridsClientMock,
        new SoilSuitabilityEngine(),
        { findOne: jest.fn() } as any,
        new SoilHealthCardFallbackProvider(dataSourceMock),
      );

      const merged = await service.getDetailedParcelSoil(12.52, 76.89, '15');
      expect(merged.topsoil.pH).toBe(7.4); // Lab won over modeled 6.1 & older lab 6.2
      expect(merged.topsoil.sandPercent).toBe(50); // Filled from SoilGrids where lab omitted texture
      expect(merged.measurementType).toBe('laboratory_measurement');
      expect(merged.propertyProvenance?.pH.measurementType).toBe('laboratory_measurement');
      expect(merged.propertyProvenance?.sandPercent.measurementType).toBe('modeled_spatial_estimate');
      expect(merged.conflictingMeasurements?.some((c) => c.property === 'pH')).toBe(true);
      expect(merged.conflictingMeasurements?.filter((c) => c.property === 'pH').length).toBe(2);
    });

    it('throws SoilGrids provider failure when both remote SoilGrids and lab measurements are unavailable', async () => {
      const dataSourceMock: any = { query: jest.fn(async () => []) };
      const soilGridsClientMock: any = {
        getDetailedProfile: jest.fn(async () => {
          throw new Error('ISRIC timeout after 15000ms');
        }),
      };
      const service = new SoilIntelligenceService(
        dataSourceMock,
        soilGridsClientMock,
        new SoilSuitabilityEngine(),
        { findOne: jest.fn() } as any,
        new SoilHealthCardFallbackProvider(dataSourceMock),
      );

      await expect(service.getDetailedParcelSoil(12.52, 76.89, '15')).rejects.toThrow(
        'ISRIC timeout after 15000ms',
      );
    });
  });

  describe('WeatherMapper genuine fields & ParcelFeatures pipeline', () => {
    it('maps windDirectionDeg, tempMin, and tempMax from OpenWeather payloads', () => {
      const mapper = new WeatherMapper();
      const current = mapper.mapCurrentWeather(
        {
          coord: { lon: 77.59, lat: 12.97 },
          weather: [{ id: 801, main: 'Clouds', description: 'few clouds', icon: '02d' }],
          main: { temp: 26.5, feels_like: 27.1, temp_min: 21.0, temp_max: 29.2, pressure: 1012, humidity: 62 },
          visibility: 10000,
          wind: { speed: 3.4, deg: 145 },
          clouds: { all: 20 },
          dt: 1764961200,
          sys: { country: 'IN', sunrise: 1, sunset: 2 },
          name: 'Bengaluru',
        },
        12.97,
        77.59,
      );

      expect(current.windDirectionDeg).toBe(145);
      expect(current.tempMin).toBe(21.0);
      expect(current.tempMax).toBe(29.2);
    });

    it('builds partial traceable parcel feature bundle honestly without fabricating missing providers & enforces parcel ownership', async () => {
      const landParcelsMock: any = {
        findOneByUser: jest.fn(async (parcelId: string, userId: string) => {
          if (userId !== 'owner-farmer') {
            throw new ForbiddenException('Access denied');
          }
          return {
            id: parcelId,
            farmerProfileId: 'fp-1',
            parcelName: 'Mandya Wetland Plot',
            latitude: 12.52,
            longitude: 76.89,
            locationAccuracy: 'gps',
            district: 'Mandya',
            state: 'Karnataka',
            irrigationType: 'Canal',
            soilType: 'Red Loamy',
          };
        }),
      };

      const soilServiceMock: any = {
        getDetailedParcelSoil: jest.fn(async () => ({
          topsoil: {
            pH: 6.5,
            sandPercent: 42,
            clayPercent: 28,
            siltPercent: 30,
            organicCarbonGPerKg: 7.4,
            nitrogenGPerKg: 0.72,
            bulkDensityGPerCm3: 1.3,
          },
          subsoil: null,
          depthsReturned: ['0-5cm'],
          hasSubsoilDepth: false,
          rootZoneCovered: false,
          uncertainty: { pHIqrWidth: 0.4, sandIqrWidth: 5, clayIqrWidth: 5 },
          spatialResolutionMeters: 250,
          source: 'ISRIC SoilGrids v2.0',
          measurementType: 'modeled_spatial_estimate',
          retrievedAt: '2026-12-05T08:00:00.000Z',
        })),
      };

      const weatherServiceMock: any = {
        getCurrentWeather: jest.fn(async () => {
          throw new Error('OpenWeather 401 unauthorized');
        }),
        getForecast: jest.fn(async () => ({
          forecasts: [
            {
              forecastDate: new Date('2026-12-06T03:00:00Z'),
              temperature: 25,
              humidity: 70,
              rainProbability: 20,
              rainfall: 1.5,
              windSpeed: 2.2,
              weatherCondition: 'Rain',
              weatherDescription: 'light rain',
              weatherIcon: '10d',
            },
          ],
          source: 'openweather',
          climatologyDisclaimer: '5-day operational forecast only, not climatology.',
          fetchedAt: new Date('2026-12-05T09:00:00Z'),
        })),
        getWeatherHistory: jest.fn(async () => ({
          dailyAggregatesIst: [
            {
              localDateIst: '2026-12-05',
              timezone: 'Asia/Kolkata',
              observationCount: 2,
              meanTemperatureC: 24.5,
              minTemperatureC: 20.0,
              maxTemperatureC: 29.0,
              meanHumidityPct: 68,
              totalRainfallMm: 0,
              maxWindSpeedMs: 3.1,
            },
          ],
        })),
      };

      const climateNormalsMock: any = {
        findSeasonalNormals: jest.fn(async () => ({
          available: false,
          unavailableReason: 'Normals absent',
        })),
      };

      const dataSourceMock: any = {
        query: jest.fn(async () => [{ id: 'pfr-99' }]),
      };

      const pfService = new ParcelFeaturesService(
        landParcelsMock,
        soilServiceMock,
        weatherServiceMock,
        climateNormalsMock,
        dataSourceMock,
      );

      // Cross-farmer isolation check
      await expect(pfService.getParcelFeatures('10', 'intruder-user')).rejects.toThrow(
        ForbiddenException,
      );

      const bundle = await pfService.getParcelFeatures('10', 'owner-farmer', { season: 'Kharif' });
      expect(bundle.persistedRecordId).toBe('pfr-99');
      expect(bundle.missingFeatures).toContain('weather_current_observation');
      expect(bundle.missingFeatures).toContain('historical_district_climate_normals');
      expect(bundle.weatherCurrentSummary.available).toBe(false);
      expect(bundle.weatherForecastSummary.available).toBe(true);
      expect(bundle.istDailySummary[0].localDateIst).toBe('2026-12-05');

      const phFeature = bundle.featureRecords.find((f) => f.featureId === 'soil_ph');
      expect(phFeature?.measurementClassification).toBe('modeled_spatial_estimate');
      expect(phFeature?.isEstimated).toBe(true);
      expect(phFeature?.soilDepth).toBe('0-5cm');

      // Auth & Role guard verification on ParcelFeaturesController
      const classGuards = Reflect.getMetadata(GUARDS_METADATA, ParcelFeaturesController);
      expect(classGuards).toContain(JwtAuthGuard);
      const refreshGuards = Reflect.getMetadata(
        GUARDS_METADATA,
        ParcelFeaturesController.prototype.refreshFeatures,
      );
      expect(refreshGuards).toContain(RolesGuard);
    });
  });
});
