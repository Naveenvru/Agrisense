import { Injectable, Logger } from '@nestjs/common';
import { IMarketRawRecord, MarketValidationResult } from '../interfaces/market.interface';

/**
 * MarketQualityService — Phase 9
 *
 * Validates raw market records and rejects invalid/duplicate ones.
 *
 * Algorithms used
 * ────────────────
 * ✔ HashSet (Set<string>) — O(1) duplicate detection within a batch
 * ✔ Rule-based validation — required fields, price ranges, date sanity
 *
 * What it does NOT do
 * ────────────────────
 * ✗ No normalization
 * ✗ No persistence
 * ✗ No prediction
 */
@Injectable()
export class MarketQualityService {
  private readonly logger = new Logger(MarketQualityService.name);

  /** Prices above this ₹/Quintal threshold are retained but flagged for review. */
  private static readonly MAX_PRICE = 500_000;

  /** Permit retained history while still rejecting implausibly old records. */
  private static readonly MAX_DATE_AGE_DAYS = 3650;

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * Validate a batch of raw records.
   *
   * Uses a HashSet to detect duplicates within the current batch.
   * Duplicate detection key: commodity|market|date (YYYY-MM-DD)
   *
   * @param records Raw records from the collector
   * @returns       Partitioned valid and rejected records
   */
  validate(records: IMarketRawRecord[]): MarketValidationResult {
    /**
     * HashSet for in-batch duplicate detection.
     * Key format: "commodity|market|YYYY-MM-DD"
     * O(1) insertion and lookup.
     */
    const seenKeys = new Set<string>();

    const valid: IMarketRawRecord[] = [];
    const rejected: Array<{ record: IMarketRawRecord; reasons: string[] }> = [];
    let duplicateCount = 0;

    for (const record of records) {
      const reasons = this.validateRecord(record);

      if (reasons.length > 0) {
        rejected.push({ record, reasons });
        this.logger.debug(
          `REJECTED | commodity=${record.commodity} market=${record.market} reasons=[${reasons.join(', ')}]`,
        );
        continue;
      }

      // Duplicate detection via HashSet
      const dedupKey = this.dedupKey(record);
      if (seenKeys.has(dedupKey)) {
        duplicateCount++;
        rejected.push({ record, reasons: ['Duplicate record in batch'] });
        this.logger.debug(`DUPLICATE | key=${dedupKey}`);
        continue;
      }

      seenKeys.add(dedupKey);
      const outlierReason = this.getOutlierReason(record);
      valid.push(outlierReason
        ? { ...record, isOutlier: true, outlierReason }
        : record);
    }

    this.logger.log(
      `Quality check | total=${records.length} valid=${valid.length} rejected=${rejected.length} duplicates=${duplicateCount}`,
    );

    return {
      valid,
      rejected,
      totalInput: records.length,
      totalValid: valid.length,
      totalRejected: rejected.length,
      totalDuplicates: duplicateCount,
    };
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Validate a single record.
   * Returns an array of reason strings; empty array = valid.
   */
  private validateRecord(record: IMarketRawRecord): string[] {
    const reasons: string[] = [];

    // --- Required field checks ---
    if (!record.commodity?.trim()) {
      reasons.push('Missing commodity name');
    }
    if (!record.market?.trim()) {
      reasons.push('Missing market name');
    }
    if (!record.date) {
      reasons.push('Missing date');
    }
    if (!record.source?.trim()) {
      reasons.push('Missing source');
    }

    // --- Price validation ---
    if (record.minPrice === undefined || record.minPrice === null) {
      reasons.push('Missing minPrice');
    } else if (!Number.isFinite(Number(record.minPrice)) || record.minPrice <= 0) {
      reasons.push(`Invalid minPrice: ${record.minPrice} (must be a positive finite number)`);
    }

    if (record.maxPrice === undefined || record.maxPrice === null) {
      reasons.push('Missing maxPrice');
    } else if (!Number.isFinite(Number(record.maxPrice)) || record.maxPrice <= 0) {
      reasons.push(`Invalid maxPrice: ${record.maxPrice} (must be a positive finite number)`);
    }

    if (record.modalPrice === undefined || record.modalPrice === null) {
      reasons.push('Missing modalPrice');
    } else if (!Number.isFinite(Number(record.modalPrice)) || record.modalPrice <= 0) {
      reasons.push(`Invalid modalPrice: ${record.modalPrice} (must be a positive finite number)`);
    }

    // Price consistency: minPrice must not exceed maxPrice
    if (
      Number.isFinite(Number(record.minPrice)) &&
      Number.isFinite(Number(record.maxPrice)) &&
      (record.minPrice > record.maxPrice ||
        record.modalPrice < record.minPrice ||
        record.modalPrice > record.maxPrice)
    ) {
      reasons.push(
        `Price range invalid: modalPrice (${record.modalPrice}) must be between minPrice (${record.minPrice}) and maxPrice (${record.maxPrice})`,
      );
    }

    // --- Date validation ---
    if (record.date) {
      const date = new Date(record.date);
      const now = new Date();

      if (isNaN(date.getTime())) {
        reasons.push(`Invalid date format: ${record.date}`);
      } else if (date > now) {
        reasons.push(`Future date not allowed: ${date.toISOString()}`);
      } else {
        const ageDays =
          (now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24);
        if (ageDays > MarketQualityService.MAX_DATE_AGE_DAYS) {
          reasons.push(
            `Date too old: ${date.toISOString().slice(0, 10)} (>${MarketQualityService.MAX_DATE_AGE_DAYS} days)`,
          );
        }
      }
    }

    // --- Arrival quantity check ---
    if (record.arrivalQty !== undefined && record.arrivalQty !== null) {
      const qty = Number(record.arrivalQty);
      if (!Number.isFinite(qty) || qty < 0) {
        reasons.push(`Invalid arrivalQty: ${record.arrivalQty} (non-finite or negative)`);
      }
    }

    return reasons;
  }

  /**
   * Compute a location and variety aware HashSet deduplication key.
   */
  private dedupKey(record: IMarketRawRecord): string {
    const dateStr = new Date(record.date).toISOString().slice(0, 10);
    return [
      record.source,
      record.state,
      record.district,
      record.market,
      record.commodity,
      record.variety ?? '',
      record.grade ?? '',
      record.unit ?? '',
      record.sourceRecordId ?? '',
      dateStr,
    ]
      .map((value) => String(value).toLowerCase().trim())
      .join('|');
  }

  private getOutlierReason(record: IMarketRawRecord): string | undefined {
    const unit = (record.rawUnit ?? record.unit).trim().toLowerCase();
    if (['qtl', 'q', 'quintal', 'quintals'].includes(unit) && record.modalPrice > MarketQualityService.MAX_PRICE) {
      return `Modal price exceeds the review threshold of ${MarketQualityService.MAX_PRICE} per Quintal.`;
    }
    return undefined;
  }
}
