import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Crop } from '../crops/crop.entity';
import { SoilGridsClient } from './soilgrids.client';
import { DetailedSoilGridsProfile, SoilGridsProfile } from './soilgrids.types';
import { CropSoilRule, SoilSuitabilityEngine } from './soil-suitability.engine';

@Injectable()
export class SoilIntelligenceService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly soilGridsClient: SoilGridsClient,
    private readonly suitabilityEngine: SoilSuitabilityEngine,
    @InjectRepository(Crop)
    private readonly cropsRepository: Repository<Crop>,
  ) {}

  async getDetailedParcelSoil(latitude: number, longitude: number): Promise<DetailedSoilGridsProfile> {
    return this.soilGridsClient.getDetailedProfile(latitude, longitude);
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

    const latitude = Number(rows[0].latitude);
    const longitude = Number(rows[0].longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      throw new BadRequestException('This parcel has no GPS location or boundary centroid.');
    }

    const soilProfile = await this.soilGridsClient.getProfile(latitude, longitude);
    const suitability = this.suitabilityEngine.assess(crop.cropName, soilProfile);
    return {
      parcelId,
      crop: { id: crop.id, name: crop.cropName },
      soil: {
        source: 'SoilGrids v2.0',
        depth: '0-5cm',
        locationAccuracy: rows[0].locationAccuracy,
        reportedSoilType: rows[0].soilType ?? null,
        retrievedAt: new Date(),
        properties: soilProfile,
      },
      suitability,
    };
  }
}
