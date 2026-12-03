import { Inject, Injectable } from '@nestjs/common';
import {
  MarketAssessmentResult,
  MarketPriceObservationSummary,
  ShortTermMlPriceSignal,
} from '../interfaces/crop-recommendation.types';
import {
  IMarketEvidenceProvider,
  IMlMarketSignalProvider,
  MARKET_EVIDENCE_PROVIDER,
  ML_MARKET_SIGNAL_PROVIDER,
} from '../interfaces/evidence-providers.interface';
import { EvidenceQualityValidator } from '../validators/evidence-quality.validator';
import { EligibilityStatus } from '../entities/crop-recommendation-item.entity';

@Injectable()
export class MarketOpportunityService {
  constructor(
    @Inject(MARKET_EVIDENCE_PROVIDER)
    private readonly marketProvider: IMarketEvidenceProvider,
    @Inject(ML_MARKET_SIGNAL_PROVIDER)
    private readonly mlSignalProvider: IMlMarketSignalProvider,
    private readonly evidenceValidator: EvidenceQualityValidator,
  ) {}

  async assessCandidateMarket(params: {
    cropName: string;
    eligibility: EligibilityStatus;
    district: string | null;
    state: string | null;
  }): Promise<MarketAssessmentResult> {
    const disclaimer =
      'Market assessment is strictly separated from agronomic suitability and reflects historical/spot APMC prices, not harvest-date profitability.';

    if (params.eligibility === 'ineligible' || params.eligibility === 'insufficient-evidence') {
      return {
        status: 'insufficient-data',
        district: params.district,
        state: params.state,
        modalPriceInrPerQuintal: null,
        minPriceInrPerQuintal: null,
        maxPriceInrPerQuintal: null,
        volatilityCv: null,
        recordCount: 0,
        latestObservedDate: null,
        shortTermPriceSignal: null,
        sources: [],
        disclaimer: `${disclaimer} Market evaluation skipped because crop did not pass agronomic eligibility.`,
      };
    }

    let summary: MarketPriceObservationSummary | null = null;
    try {
      summary = await this.marketProvider.getCommodityMarketSummary(
        params.cropName,
        params.district,
        params.state,
      );
    } catch {
      summary = null;
    }

    const validation = this.evidenceValidator.validateMarketSummary(summary);
    if (!summary || !validation.isUsable) {
      return {
        status: 'insufficient-data',
        district: params.district,
        state: params.state,
        modalPriceInrPerQuintal: null,
        minPriceInrPerQuintal: null,
        maxPriceInrPerQuintal: null,
        volatilityCv: null,
        recordCount: summary?.recordCount ?? 0,
        latestObservedDate: summary?.latestObservedDate ?? null,
        shortTermPriceSignal: null,
        sources: summary?.sources ?? [],
        disclaimer: `${disclaimer} ${validation.warnings.join(' ')}`.trim(),
      };
    }

    const mlSignal: ShortTermMlPriceSignal = await this.mlSignalProvider.getShortTermPriceSignal(summary);

    return {
      status: mlSignal.available ? 'observed-with-short-term-signal' : 'observed-only',
      district: summary.district || params.district,
      state: summary.state || params.state,
      modalPriceInrPerQuintal: summary.avgModalPrice,
      minPriceInrPerQuintal: summary.minPrice,
      maxPriceInrPerQuintal: summary.maxPrice,
      volatilityCv: summary.volatilityCv,
      recordCount: summary.recordCount,
      latestObservedDate: summary.latestObservedDate,
      shortTermPriceSignal: mlSignal,
      sources: summary.sources,
      disclaimer,
    };
  }
}
