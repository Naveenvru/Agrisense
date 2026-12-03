import { Injectable, Logger } from '@nestjs/common';
import { AiMlServiceClient } from '../../ai/ai-ml-service.client';
import {
  MarketPriceObservationSummary,
  ShortTermMlPriceSignal,
} from '../interfaces/crop-recommendation.types';
import { IMlMarketSignalProvider } from '../interfaces/evidence-providers.interface';

const MIN_USABLE_VALIDATION_R2 = 0.30;
const MIN_HISTORY_SERIES_LENGTH = 31;
const MAX_HISTORY_AGE_DAYS = 30;

@Injectable()
export class MlMarketSignalAdapter implements IMlMarketSignalProvider {
  private readonly logger = new Logger(MlMarketSignalAdapter.name);

  constructor(private readonly aiMlClient: AiMlServiceClient) {}

  async getShortTermPriceSignal(summary: MarketPriceObservationSummary): Promise<ShortTermMlPriceSignal> {
    const disclaimer =
      'Short-term 1-30 day APMC spot price estimate only; NOT valid for harvest-date price or profitability estimation.';

    const unavailable = (reason: string): ShortTermMlPriceSignal => ({
      available: false,
      horizonDays: null,
      forecastTargetDate: null,
      projectedModalPrice: null,
      priceChangePct: null,
      trendDirection: null,
      modelId: null,
      validationR2: null,
      validationWape: null,
      disclaimer,
      unavailableReason: reason,
    });

    if (!summary.latestMarketName || !summary.state) {
      return unavailable('Insufficient market or state provenance for ML price signal.');
    }

    if (summary.recentSeriesForMl.length < MIN_HISTORY_SERIES_LENGTH) {
      return unavailable(
        `Short-term ML forecast requires at least ${MIN_HISTORY_SERIES_LENGTH} consecutive observations in one market series (found ${summary.recentSeriesForMl.length}).`,
      );
    }

    const latestTs = summary.latestObservedDate ? new Date(summary.latestObservedDate).getTime() : 0;
    if (!latestTs || Date.now() - latestTs > MAX_HISTORY_AGE_DAYS * 86_400_000) {
      return unavailable('Latest market observation is older than 30 days; short-term forecast skipped.');
    }

    try {
      const forecast = await this.aiMlClient.getForecast({
        commodity: summary.commodity,
        market: summary.latestMarketName,
        state: summary.state,
        priceUnit: 'Quintal',
        horizonDays: 7,
        history: summary.recentSeriesForMl,
      });

      if (typeof forecast.validationR2 !== 'number' || forecast.validationR2 < MIN_USABLE_VALIDATION_R2) {
        return unavailable(
          `Registered LightGBM model R² (${forecast.validationR2}) is below usability threshold (${MIN_USABLE_VALIDATION_R2}).`,
        );
      }

      return {
        available: true,
        horizonDays: forecast.forecastHorizonDays,
        forecastTargetDate: forecast.forecastTargetDate,
        projectedModalPrice: forecast.projectedPrice,
        priceChangePct: forecast.priceChangePct,
        trendDirection: forecast.trendDirection,
        modelId: forecast.modelId,
        validationR2: forecast.validationR2,
        validationWape: forecast.validationWape,
        disclaimer,
        unavailableReason: null,
      };
    } catch (error: any) {
      this.logger.debug(`Optional ML price signal skipped for ${summary.commodity}: ${error?.message}`);
      return unavailable('No validated ML forecast model available for this commodity/horizon.');
    }
  }
}
