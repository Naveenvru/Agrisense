import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { EventBusService } from '../common/events/event-bus.service';
import { IDomainEvent } from '../common/events/event.types';
import { NotificationsService } from './notifications.service';

export interface WeatherAlertEventPayload {
  userId: string;
  parcelId: string;
  alertType: 'heat_stress' | 'heavy_rain' | 'high_wind';
  title: string;
  message: string;
  observedDateIst: string;
  severity?: 'moderate' | 'high';
}

export interface DiseaseDetectedEventPayload {
  userId: string;
  farmerCropId?: string;
  cropName?: string;
  prediction?: {
    predicted_crop?: string;
    predicted_condition?: string;
    is_healthy?: boolean;
    confidence_score?: number;
    confidence_tier?: string;
    uncertainty_advisory?: string;
  };
}

export interface MarketPriceAlertEventPayload {
  userId: string;
  commodity: string;
  market?: string;
  district?: string;
  modalPrice?: number;
  unit?: string;
  message?: string;
  observedDateIst?: string;
}

@Injectable()
export class NotificationEventsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationEventsService.name);

  constructor(
    private readonly notifications: NotificationsService,
    @Optional() private readonly eventBus?: EventBusService,
  ) {}

  onModuleInit(): void {
    if (!this.eventBus) return;
    this.eventBus.subscribe<WeatherAlertEventPayload>('weather.alert.triggered', (event) =>
      this.handleWeatherAlert(event),
    );
    this.eventBus.subscribe<DiseaseDetectedEventPayload>('disease.detected', (event) =>
      this.handleDiseaseDetected(event),
    );
    this.eventBus.subscribe<MarketPriceAlertEventPayload>('market.price.spike.detected', (event) =>
      this.handleMarketPriceAlert(event),
    );
  }

  async handleMarketPriceAlert(event: IDomainEvent<MarketPriceAlertEventPayload>): Promise<void> {
    const p = event.payload;
    if (!p?.userId || !p?.commodity) return;
    const dateKey = p.observedDateIst || new Date().toISOString().slice(0, 10);
    const marketLabel = p.market || p.district || 'regional-mandi';
    const priceSummary = p.modalPrice !== undefined
      ? `${p.commodity} @ ${p.modalPrice} ${p.unit || 'INR/quintal'} (${marketLabel})`
      : p.message || `Market update available for ${p.commodity} in ${marketLabel}.`;
    await this.notifications.enqueueEventNotification({
      userId: p.userId,
      notificationType: 'market_price_alert',
      idempotencyKey: `market-price:${p.userId}:${p.commodity.toLowerCase()}:${marketLabel.toLowerCase()}:${dateKey}`,
      payload: {
        commodity: p.commodity,
        market: p.market ?? null,
        district: p.district ?? null,
        priceSummary,
        message: p.message || priceSummary,
        observedDateIst: dateKey,
      },
    });
  }

  async handleWeatherAlert(event: IDomainEvent<WeatherAlertEventPayload>): Promise<void> {
    const p = event.payload;
    if (!p?.userId || !p?.parcelId || !p?.alertType) return;
    const dateKey = p.observedDateIst || new Date().toISOString().slice(0, 10);
    await this.notifications.enqueueEventNotification({
      userId: p.userId,
      notificationType: 'weather_alert',
      idempotencyKey: `weather-alert:${p.userId}:${p.parcelId}:${p.alertType}:${dateKey}`,
      payload: {
        parcelId: p.parcelId,
        alertType: p.alertType,
        title: p.title,
        message: p.message,
        severity: p.severity ?? 'high',
        observedDateIst: dateKey,
      },
    });
  }

  async handleDiseaseDetected(event: IDomainEvent<DiseaseDetectedEventPayload>): Promise<void> {
    const p = event.payload;
    const pred = p?.prediction;
    if (!p?.userId || !pred) return;

    const isLowConfidence = pred.confidence_tier === 'UNCERTAIN_LOW_CONFIDENCE' || (pred.confidence_score ?? 0) < 0.6;
    if (pred.is_healthy && !isLowConfidence) {
      return;
    }

    const crop = pred.predicted_crop || p.cropName || 'crop';
    const condition = pred.predicted_condition || 'leaf abnormality';
    const pct = Math.round(Number(pred.confidence_score ?? 0) * 100);
    const hourWindow = new Date().toISOString().slice(0, 13);

    const message = isLowConfidence
      ? `Low-confidence AI screening (${pct}%) on ${crop} (${condition}). Do NOT treat as confirmed diagnosis; verify visually or consult an extension officer.`
      : `AI vision screening flagged potential ${condition} on ${crop} (${pct}% model score). Verify symptoms in the field before applying treatment.`;

    await this.notifications.enqueueEventNotification({
      userId: p.userId,
      notificationType: 'disease_alert',
      idempotencyKey: `disease-alert:${p.userId}:${p.farmerCropId || crop.toLowerCase()}:${condition.toLowerCase()}:${hourWindow}`,
      payload: {
        farmerCropId: p.farmerCropId ?? null,
        predictedCrop: crop,
        predictedCondition: condition,
        confidenceScore: pred.confidence_score ?? null,
        confidenceTier: pred.confidence_tier ?? 'UNKNOWN',
        isConfirmedDiagnosis: false,
        message,
      },
    });
  }
}
