import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { InjectModel } from '@nestjs/mongoose';
import { InjectRepository } from '@nestjs/typeorm';
import { Model } from 'mongoose';
import { Repository } from 'typeorm';
import { FarmerCrop } from './farmer-crop.entity';
import { CropCondition } from './crop-condition.schema';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { CropEvent, CropEventDocument } from './crop-event.schema';
import { CropCycleOutcome } from '../crop-recommendations/entities/crop-cycle-outcome.entity';
import {
  CropEventEnvelope,
  CropEventProcessingStatus,
  CropEventType,
  validateCropEventEnvelope,
} from './crop-event.contract';

@Injectable()
export class CropEventProcessorService {
  private readonly logger = new Logger(CropEventProcessorService.name);

  constructor(
    @InjectRepository(FarmerCrop) private readonly farmerCrops: Repository<FarmerCrop>,
    @InjectRepository(FarmerProfile) private readonly farmerProfiles: Repository<FarmerProfile>,
    @InjectModel(CropCondition.name) private readonly conditions: Model<CropCondition>,
    @InjectModel(CropEvent.name) private readonly events: Model<CropEvent>,
    @InjectRepository(CropCycleOutcome) private readonly outcomes: Repository<CropCycleOutcome>,
  ) {}

  /**
   * Trusted internal adapter for the authenticated crop-condition workflow.
   * It records a reviewable event only; it never generates or persists calendar tasks.
   */
  async processConditionObservation(
    farmerId: string,
    farmerCropId: string,
    sourceRecordId: string,
  ): Promise<CropEventDocument> {
    if (!farmerId?.trim() || !farmerCropId?.trim() || !sourceRecordId?.trim()) {
      throw new ForbiddenException('Crop events require authenticated farmer, crop-cycle and source-record identities.');
    }

    const { cropCycle, farmerProfile } = await this.resolveOwnedCycle(farmerId, farmerCropId, CropEventType.CROP_CONDITION_RECORDED);

    const observation = await this.conditions.findById(sourceRecordId).lean().exec() as any;
    if (!observation) throw new NotFoundException('Crop-condition source record was not found.');
    if (
      observation.userId !== farmerId ||
      observation.farmerProfileId !== farmerProfile.id ||
      observation.parcelId !== cropCycle.parcelId ||
      observation.farmerCropId !== farmerCropId
    ) {
      this.logger.warn(`Crop event source ownership rejected | cropCycleId=${farmerCropId} source=CROP_CONDITION_RECORDED`);
      throw new ForbiddenException('Crop-condition source record does not belong to this farmer and crop cycle.');
    }

    const sourceId = String(observation._id);
    const payload = {
      conditionLabel: observation.conditionLabel,
      growthStage: observation.growthStage,
      soilMoisturePercent: observation.soilMoisturePercent,
      airTemperatureC: observation.airTemperatureC,
      rainfallMm: observation.rainfallMm,
      irrigationStatus: observation.irrigationStatus,
      symptomsAndSigns: observation.symptomsAndSigns,
      notes: observation.notes,
    };
    const hasReviewEvidence = [
      observation.growthStage,
      observation.soilMoisturePercent,
      observation.airTemperatureC,
      observation.rainfallMm,
      observation.irrigationStatus,
      observation.symptomsAndSigns,
      observation.notes,
    ].some((item) => item !== undefined && item !== null && item !== '');
    const idempotencyKey = `farmer_crop_conditions:${sourceId}`;
    const envelope: CropEventEnvelope = {
      eventId: randomUUID(),
      eventType: CropEventType.CROP_CONDITION_RECORDED,
      farmerId,
      farmerCropId,
      sourceModule: 'farmer-crops',
      sourceRecordId: sourceId,
      occurredAt: new Date(observation.observedAt),
      receivedAt: new Date(),
      eventPayload: payload,
      evidence: {
        provenance: 'farmer_reported',
        growthStageInterpretation: 'unvalidated_free_form_report',
      },
      processingStatus: hasReviewEvidence
        ? CropEventProcessingStatus.AWAITING_REVIEW
        : CropEventProcessingStatus.IGNORED,
      processingReason: hasReviewEvidence
        ? 'Farmer-reported evidence is recorded for review; calendar reassessment is gated on A10-03 safe persistence.'
        : 'Condition label has no additional structured evidence for reassessment.',
      idempotencyKey,
      schemaVersion: 1,
    };
    validateCropEventEnvelope(envelope);

    return this.persistEvent(envelope);
  }

  /** Records only farmer-entered completed-harvest outcomes, not model readiness predictions. */
  async processHarvestOutcome(
    farmerId: string,
    farmerCropId: string,
    sourceRecordId: string,
  ): Promise<CropEventDocument> {
    if (!farmerId?.trim() || !farmerCropId?.trim() || !sourceRecordId?.trim()) {
      throw new ForbiddenException('Crop events require authenticated farmer, crop-cycle and source-record identities.');
    }

    await this.resolveOwnedCycle(farmerId, farmerCropId, CropEventType.HARVEST_SIGNAL_RECEIVED);
    const outcome = await this.outcomes.findOne({ where: { id: sourceRecordId } });
    if (!outcome) throw new NotFoundException('Harvest outcome source record was not found.');
    if (outcome.userId !== farmerId || outcome.farmerCropId !== farmerCropId || outcome.cropOutcomeStatus !== 'harvested') {
      this.logger.warn(`Crop event source ownership rejected | cropCycleId=${farmerCropId} source=HARVEST_SIGNAL_RECEIVED`);
      throw new ForbiddenException('Harvest outcome source record does not belong to this farmer and crop cycle.');
    }

    const sourceId = String(outcome.id);
    const envelope: CropEventEnvelope = {
      eventId: randomUUID(),
      eventType: CropEventType.HARVEST_SIGNAL_RECEIVED,
      farmerId,
      farmerCropId,
      sourceModule: 'farmer-crops',
      sourceRecordId: sourceId,
      occurredAt: outcome.recordedAt instanceof Date ? outcome.recordedAt : new Date(outcome.recordedAt),
      receivedAt: new Date(),
      eventPayload: {
        cropOutcomeStatus: outcome.cropOutcomeStatus,
        actualYieldKg: outcome.actualYieldKg,
      },
      evidence: {
        provenance: 'farmer_reported_outcome',
        modelPredictionUsedAsConfirmation: false,
      },
      processingStatus: CropEventProcessingStatus.AWAITING_REVIEW,
      processingReason: 'Farmer-reported harvest outcome is recorded for review; calendar changes remain gated on A10-03 safe persistence.',
      idempotencyKey: `crop_cycle_outcomes:${sourceId}`,
      schemaVersion: 1,
    };
    validateCropEventEnvelope(envelope);
    return this.persistEvent(envelope);
  }

  private async resolveOwnedCycle(farmerId: string, farmerCropId: string, eventType: CropEventType) {
    const cropCycle = await this.farmerCrops.findOne({
      where: { id: farmerCropId },
      relations: { parcel: true },
    });
    if (!cropCycle) throw new NotFoundException('Crop cycle for event was not found.');

    const farmerProfile = await this.farmerProfiles.findOne({ where: { userId: farmerId } });
    if (!farmerProfile || cropCycle.parcel?.farmerProfileId !== farmerProfile.id) {
      this.logger.warn(`Crop event ownership rejected | cropCycleId=${farmerCropId} source=${eventType}`);
      throw new ForbiddenException('Farmer does not own the crop cycle for this event.');
    }
    return { cropCycle, farmerProfile };
  }

  private async persistEvent(envelope: CropEventEnvelope): Promise<CropEventDocument> {
    const { farmerId, farmerCropId, idempotencyKey } = envelope;
    const identity = { farmerId, farmerCropId, idempotencyKey };
    const existing = await this.events.findOne(identity).lean().exec();
    if (existing) {
      this.logger.debug(`Duplicate crop event replayed | eventId=${existing.eventId} cropCycleId=${farmerCropId}`);
      return existing as CropEventDocument;
    }

    try {
      const created = await this.events.findOneAndUpdate(
        identity,
        { $setOnInsert: envelope },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ).lean().exec();
      if (!created) throw new Error('Crop event upsert returned no record.');
      this.logger.log(`Crop event recorded | eventId=${created.eventId} cropCycleId=${farmerCropId} status=${created.processingStatus}`);
      return created as CropEventDocument;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        const raced = await this.events.findOne(identity).lean().exec();
        if (raced) {
          this.logger.debug(`Concurrent duplicate crop event resolved | eventId=${raced.eventId} cropCycleId=${farmerCropId}`);
          return raced as CropEventDocument;
        }
      }
      throw error;
    }
  }
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: number }).code === 11000);
}
