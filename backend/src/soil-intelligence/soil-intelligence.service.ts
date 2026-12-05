import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Crop } from '../crops/crop.entity';
import { SoilGridsClient } from './soilgrids.client';
import { DetailedSoilGridsProfile, SoilGridsProfile } from './soilgrids.types';
import { CropSoilRule, SoilSuitabilityEngine } from './soil-suitability.engine';
import { SoilHealthCardFallbackProvider } from './soil-provider.abstraction';

@Injectable()
export class SoilIntelligenceService {
  private readonly logger = new Logger(SoilIntelligenceService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly soilGridsClient: SoilGridsClient,
    private readonly suitabilityEngine: SoilSuitabilityEngine,
    @InjectRepository(Crop)
    private readonly cropsRepository: Repository<Crop>,
    @Optional() private readonly fallbackProvider?: SoilHealthCardFallbackProvider,
  ) {}

  async getDetailedParcelSoil(
    latitude: number,
    longitude: number,
    parcelId?: string,
  ): Promise<DetailedSoilGridsProfile> {
    try {
      return await this.soilGridsClient.getDetailedProfile(latitude, longitude);
    } catch (error: unknown) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      if (this.fallbackProvider) {
        const fallback = await this.fallbackProvider.fetchSoilProfile({
          parcelId,
          latitude,
          longitude,
        });
        if (fallback) {
          this.logger.warn(
            `SoilGrids unavailable (${(error as Error)?.message}); using verified fallback source=${fallback.source}.`,
          );
          return fallback;
        }
      }
      throw error;
    }
  }

  scoreWithRule(rule: CropSoilRule, soil: SoilGridsProfile) {
    return this.suitabilityEngine.assessWithRule(rule, soil);
  }

  async assessParcel(parcelId: string, cropId: string, userId: string) {
    if (!/^\d+$/.test(parcelId) || !/^\d+$/.test(cropId)) {
      throw new BadRequestException('Parcel and crop IDs must be positive integers.');
    }

    const rows = await this.dataSource.query(
      `SELECT flp.id, flp.soil_type AS "soilType",
              flp.location_accuracy AS "locationAccuracy",
              ST_Y(COALESCE(flp.location, flp.centroid)::geometry) AS latitude,
              ST_X(COALESCE(flp.location, flp.centroid)::geometry) AS longitude
         FROM farmer_land_parcels flp
         JOIN farmer_profiles fp ON fp.id = flp.farmer_profile_id
        WHERE flp.id = $1 AND fp.user_id = $2
        LIMIT 1`,
      [parcelId, userId],
    );
    if (!rows[0]) throw new NotFoundException('Owned parcel not found.');

    const crop = await this.cropsRepository.findOne({ where: { id: cropId } });
    if (!crop) throw new NotFoundException('Crop not found in master catalog.');

    if (rows[0].latitude === null || rows[0].longitude === null) {
      throw new BadRequestException('This parcel has no GPS location or boundary centroid.');
    }

    const latitude = Number(rows[0].latitude);
    const longitude = Number(rows[0].longitude);
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180 ||
      (latitude === 0 && longitude === 0)
    ) {
      throw new BadRequestException('Parcel coordinates are invalid for soil intelligence lookup.');
    }

    let soilProfile: SoilGridsProfile | null = null;
    let soilSource = 'ISRIC SoilGrids v2.0';
    let measurementType: 'modeled_spatial_estimate' | 'laboratory_measurement' = 'modeled_spatial_estimate';
    let depth = '0-5cm';
    let retrievedAt = new Date().toISOString();
    let providerNote = '250 m spatial model estimate from SoilGrids; not a laboratory soil measurement.';

    try {
      soilProfile = await this.soilGridsClient.getProfile(latitude, longitude);
    } catch (primaryError: any) {
      if (this.fallbackProvider) {
        const fallback = await this.fallbackProvider.fetchSoilProfile({
          parcelId,
          latitude,
          longitude,
        });
        if (fallback) {
          soilProfile = fallback.topsoil;
          soilSource = fallback.source;
          measurementType = 'laboratory_measurement';
          depth = fallback.depthsReturned[0] || '0-15cm';
          retrievedAt = fallback.retrievedAt;
          providerNote = fallback.providerNote || 'Verified Soil Health Card / laboratory record.';
        }
      }
      if (!soilProfile) {
        throw primaryError instanceof BadRequestException || primaryError instanceof ServiceUnavailableException
          ? primaryError
          : new ServiceUnavailableException(
              `Soil intelligence is unavailable: ${primaryError?.message || 'provider unreachable'} and no verified Soil Health Card record exists.`,
            );
      }
    }

    const suitability = this.suitabilityEngine.assess(crop.cropName, soilProfile);
    return {
      parcelId,
      crop: { id: crop.id, name: crop.cropName },
      soil: {
        source: soilSource,
        measurementType,
        depth,
        providerNote,
        locationAccuracy: rows[0].locationAccuracy,
        reportedSoilType: rows[0].soilType ?? null,
        retrievedAt,
        properties: soilProfile,
      },
      suitability,
    };
  }
}
