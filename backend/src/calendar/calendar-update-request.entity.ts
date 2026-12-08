import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'calendar_update_requests' })
@Index('uq_calendar_update_requests_cycle_key', ['farmerCropId', 'idempotencyKey'], { unique: true })
@Index('ix_calendar_update_requests_status_updated', ['status', 'updatedAt'])
export class CalendarUpdateRequest {
  @PrimaryGeneratedColumn({ name: 'request_id', type: 'bigint' })
  id: string;

  @Column({ name: 'farmer_id', type: 'bigint' })
  farmerId: string;

  @Column({ name: 'farmer_crop_id', type: 'bigint' })
  farmerCropId: string;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 200 })
  idempotencyKey: string;

  @Column({ name: 'source_module', type: 'varchar', length: 80 })
  sourceModule: string;

  @Column({ name: 'source_event_id', type: 'varchar', length: 128, nullable: true })
  sourceEventId: string | null;

  @Column({ type: 'varchar', length: 20 })
  status: 'processing' | 'committed' | 'unchanged' | 'failed';

  @Column({ name: 'attempt_count', type: 'integer', default: 1 })
  attemptCount: number;

  @Column({ name: 'revision_id', type: 'bigint', nullable: true })
  revisionId: string | null;

  @Column({ name: 'last_error', type: 'varchar', length: 160, nullable: true })
  lastError: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
