import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DistrictClimateNormal } from './district-climate-normal.entity';

export interface ClimateNormalsEvidence {
  available: boolean;
  districtName: string | null;
  stateName: string | null;
  agroClimaticZone: string | null;
  season: string;
  seasonalMeanTempMinC: number | null;
  seasonalMeanTempMaxC: number | null;
  seasonalRainfallMm: number | null;
  rainyDaysMean: number | null;
  baselinePeriod: string | null;
  sourceDataset: string | null;
  datasetVersion: string | null;
  unavailableReason: string | null;
}

@Injectable()
export class ClimateNormalsService {
  constructor(
    @InjectRepository(DistrictClimateNormal)
    private readonly normalsRepository: Repository<DistrictClimateNormal>,
  ) {}

  async findSeasonalNormals(
    stateName: string | null | undefined,
    districtName: string | null | undefined,
    season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round',
  ): Promise<ClimateNormalsEvidence> {
    const cleanState = stateName?.trim() || null;
    const cleanDistrict = districtName?.trim() || null;
    if (!cleanState || !cleanDistrict) {
      return {
        available: false,
        districtName: cleanDistrict,
        stateName: cleanState,
        agroClimaticZone: null,
        season,
        seasonalMeanTempMinC: null,
        seasonalMeanTempMaxC: null,
        seasonalRainfallMm: null,
        rainyDaysMean: null,
        baselinePeriod: null,
        sourceDataset: null,
        datasetVersion: null,
        unavailableReason: 'District and state are required to look up historical seasonal climate normals.',
      };
    }

    const querySeason = season === 'Year-round' ? 'Annual' : season;
    const rows = await this.normalsRepository
      .createQueryBuilder('normal')
      .where('LOWER(normal.state_name) = LOWER(:stateName)', { stateName: cleanState })
      .andWhere('LOWER(normal.district_name) = LOWER(:districtName)', { districtName: cleanDistrict })
      .andWhere('normal.season = :season', { season: querySeason })
      .getMany();

    if (!rows.length) {
      return {
        available: false,
        districtName: cleanDistrict,
        stateName: cleanState,
        agroClimaticZone: null,
        season,
        seasonalMeanTempMinC: null,
        seasonalMeanTempMaxC: null,
        seasonalRainfallMm: null,
        rainyDaysMean: null,
        baselinePeriod: null,
        sourceDataset: null,
        datasetVersion: null,
        unavailableReason: `No verified historical ${querySeason} climate normals are loaded for ${cleanDistrict}, ${cleanState}. Five-day weather forecasts are not substituted for seasonal climate normals.`,
      };
    }

    // Either a single seasonal summary row (month IS NULL) or monthly rows aggregated
    const seasonalRow = rows.find((item) => item.month == null);
    if (seasonalRow) {
      return {
        available: true,
        districtName: seasonalRow.districtName,
        stateName: seasonalRow.stateName,
        agroClimaticZone: seasonalRow.agroClimaticZone,
        season,
        seasonalMeanTempMinC: Number(seasonalRow.meanTempMinC),
        seasonalMeanTempMaxC: Number(seasonalRow.meanTempMaxC),
        seasonalRainfallMm: Number(seasonalRow.meanRainfallMm),
        rainyDaysMean: seasonalRow.rainyDaysMean == null ? null : Number(seasonalRow.rainyDaysMean),
        baselinePeriod: seasonalRow.baselinePeriod,
        sourceDataset: seasonalRow.sourceDataset,
        datasetVersion: seasonalRow.datasetVersion,
        unavailableReason: null,
      };
    }

    const tempMinAvg = rows.reduce((sum, r) => sum + Number(r.meanTempMinC), 0) / rows.length;
    const tempMaxAvg = rows.reduce((sum, r) => sum + Number(r.meanTempMaxC), 0) / rows.length;
    const rainSum = rows.reduce((sum, r) => sum + Number(r.meanRainfallMm), 0);
    const rainyDaysTotal = rows.every((r) => r.rainyDaysMean != null)
      ? rows.reduce((sum, r) => sum + Number(r.rainyDaysMean || 0), 0)
      : null;

    return {
      available: true,
      districtName: rows[0].districtName,
      stateName: rows[0].stateName,
      agroClimaticZone: rows[0].agroClimaticZone,
      season,
      seasonalMeanTempMinC: Number(tempMinAvg.toFixed(2)),
      seasonalMeanTempMaxC: Number(tempMaxAvg.toFixed(2)),
      seasonalRainfallMm: Number(rainSum.toFixed(2)),
      rainyDaysMean: rainyDaysTotal,
      baselinePeriod: rows[0].baselinePeriod,
      sourceDataset: rows[0].sourceDataset,
      datasetVersion: rows[0].datasetVersion,
      unavailableReason: null,
    };
  }
}
