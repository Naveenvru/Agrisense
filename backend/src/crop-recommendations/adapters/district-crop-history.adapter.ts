import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DistrictCropHistoryPrior } from '../entities/district-crop-history-prior.entity';
import { DistrictHistoryPriorAssessment } from '../interfaces/crop-recommendation.types';
import { IDistrictCropHistoryProvider } from '../interfaces/evidence-providers.interface';

@Injectable()
export class DistrictCropHistoryAdapter implements IDistrictCropHistoryProvider {
  constructor(
    @InjectRepository(DistrictCropHistoryPrior)
    private readonly priorsRepo: Repository<DistrictCropHistoryPrior>,
  ) {}

  async findDistrictHistoryPrior(
    stateName: string | null | undefined,
    districtName: string | null | undefined,
    season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round',
    cropName: string,
  ): Promise<DistrictHistoryPriorAssessment> {
    const cleanState = stateName?.trim() || null;
    const cleanDistrict = districtName?.trim() || null;

    if (!cleanState || !cleanDistrict) {
      return {
        available: false,
        stateName: cleanState,
        districtName: cleanDistrict,
        season,
        historicalAreaSharePct: null,
        meanYieldTPerHa: null,
        yieldVolatilityCv: null,
        yearsObserved: 0,
        sourceDataset: null,
        licenseName: null,
        priorNote: 'District/state unavailable; district-season historical crop prior not evaluated.',
      };
    }

    try {
      const record = await this.priorsRepo
        .createQueryBuilder('prior')
        .where('LOWER(prior.state_name) = LOWER(:stateName)', { stateName: cleanState })
        .andWhere('LOWER(prior.district_name) = LOWER(:districtName)', { districtName: cleanDistrict })
        .andWhere('prior.season = :season', { season })
        .andWhere('LOWER(prior.crop_name) = LOWER(:cropName)', { cropName })
        .orderBy('prior.years_observed', 'DESC')
        .getOne();

      if (!record || record.yearsObserved <= 0) {
        return {
          available: false,
          stateName: cleanState,
          districtName: cleanDistrict,
          season,
          historicalAreaSharePct: null,
          meanYieldTPerHa: null,
          yieldVolatilityCv: null,
          yearsObserved: 0,
          sourceDataset: null,
          licenseName: null,
          priorNote: `No verified ${season} district-crop census prior loaded for ${cropName} in ${cleanDistrict}, ${cleanState}. Historical popularity omitted (not fabricated).`,
        };
      }

      return {
        available: true,
        stateName: record.stateName,
        districtName: record.districtName,
        season: record.season,
        historicalAreaSharePct: record.areaSharePct != null ? Number(record.areaSharePct) : null,
        meanYieldTPerHa: record.meanYieldTHa != null ? Number(record.meanYieldTHa) : null,
        yieldVolatilityCv: record.yieldCv != null ? Number(record.yieldCv) : null,
        yearsObserved: record.yearsObserved,
        sourceDataset: `${record.sourceDataset} (${record.baselinePeriod})`,
        licenseName: record.licenseName,
        priorNote: `Historical ${record.season} district prior: ${record.areaSharePct ?? 'N/A'}% area share across ${record.yearsObserved} years (contextual prior only, does not establish field suitability).`,
      };
    } catch {
      return {
        available: false,
        stateName: cleanState,
        districtName: cleanDistrict,
        season,
        historicalAreaSharePct: null,
        meanYieldTPerHa: null,
        yieldVolatilityCv: null,
        yearsObserved: 0,
        sourceDataset: null,
        licenseName: null,
        priorNote: 'District crop history prior table unavailable; historical popularity prior omitted.',
      };
    }
  }
}
