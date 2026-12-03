import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

export type CropOutcomeStatus = 'harvested' | 'failed' | 'abandoned';

@Entity({ name: 'crop_cycle_outcomes' })
export class CropCycleOutcome {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'farmer_crop_id', type: 'bigint', unique: true })
  farmerCropId: string;

  @Column({ name: 'recommendation_run_id', type: 'uuid', nullable: true })
  recommendationRunId: string | null;

  @Column({ name: 'recommendation_item_id', type: 'bigint', nullable: true })
  recommendationItemId: string | null;

  @Column({ name: 'user_id', type: 'bigint' })
  userId: string;

  @Column({ name: 'crop_outcome_status', type: 'varchar', length: 24 })
  cropOutcomeStatus: CropOutcomeStatus;

  @Column({ name: 'actual_yield_kg', type: 'numeric', precision: 12, scale: 2, nullable: true })
  actualYieldKg: number | null;

  @Column({ name: 'failure_reason', type: 'varchar', length: 160, nullable: true })
  failureReason: string | null;

  @Column({ name: 'input_cost_inr', type: 'numeric', precision: 12, scale: 2, nullable: true })
  inputCostInr: number | null;

  @Column({ name: 'gross_revenue_inr', type: 'numeric', precision: 12, scale: 2, nullable: true })
  grossRevenueInr: number | null;

  @Column({ name: 'soil_health_card_verified', type: 'boolean', default: false })
  soilHealthCardVerified: boolean;

  @Column({ name: 'farmer_notes', type: 'text', nullable: true })
  farmerNotes: string | null;

  @CreateDateColumn({ name: 'recorded_at', type: 'timestamptz' })
  recordedAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
