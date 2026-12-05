"""AgriSense Phase 3: Reproducible Dataset Synchronization & Karnataka Acquisition CLI.

Usage:
    python ai-service/scripts/run_phase3_data_engineering.py
    python ai-service/scripts/run_phase3_data_engineering.py --fetch-live
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
AI_SERVICE_DIR = ROOT_DIR / "ai-service"
if str(AI_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(AI_SERVICE_DIR))

from src.ingestion.catalog import run_phase3_synchronization
from src.ingestion.incremental import CheckpointStore, DataGovKarnatakaAcquirer
from src.ingestion.manifests import verify_manifest_file


def main() -> int:
    parser = argparse.ArgumentParser(description="AgriSense Phase 3 Data Engineering Pipeline")
    parser.add_argument(
        "--fetch-live",
        action="store_true",
        help="Attempt optional live Karnataka AGMARKNET pull using DATA_GOV_IN_API_KEY.",
    )
    args = parser.parse_args()

    summary = run_phase3_synchronization(ROOT_DIR)
    verification = verify_manifest_file(Path(summary["manifest_json_path"]), ROOT_DIR)
    summary["manifest_verification"] = {
        "total": verification["total"],
        "checksum_mismatches": verification["checksum_mismatches"],
        "missing_files": verification["missing_files"],
        "all_checksums_valid": verification["all_checksums_valid"],
    }

    if args.fetch_live:
        ckpt_store = CheckpointStore(
            AI_SERVICE_DIR / "data" / "manifests" / "ingestion_checkpoints.json"
        )
        acquirer = DataGovKarnatakaAcquirer(checkpoint_store=ckpt_store)
        live_outcome = acquirer.acquire_karnataka_prices()
        summary["live_acquisition"] = {
            "status": live_outcome.status,
            "records_fetched": live_outcome.records_fetched,
            "valid_records": live_outcome.valid_records,
            "quarantined_records": live_outcome.quarantined_records,
            "error_message": live_outcome.error_message,
        }

    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
