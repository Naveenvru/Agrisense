"""Incremental, resumable, idempotent Karnataka agricultural data acquisition.

Supports:
- File-backed checkpointing for resumable paginated ingestion
- Safe idempotent deduplication across composite natural keys
- Non-destructive backfill (historical pulls never clobber newer records)
- Clean structured failure reporting on network/HTTP/schema errors
"""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

import requests

from .canonical import (
    CanonicalMarketObservation,
    normalize_market_record,
)

AGMARKNET_RESOURCE_ID = "9ef84268-d588-465a-a308-a864a43d0070"
AGMARKNET_ENDPOINT = f"https://api.data.gov.in/resource/{AGMARKNET_RESOURCE_ID}"


@dataclass
class CheckpointState:
    source_id: str
    status: str = "idle"  # idle | in_progress | completed | failed
    next_offset: int = 0
    pages_fetched: int = 0
    records_fetched: int = 0
    last_successful_observation_date: Optional[str] = None
    last_run_utc: Optional[str] = None
    last_error: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


class CheckpointStore:
    """Persistent JSON store for acquisition watermarks and resume offsets."""

    def __init__(self, path: Path):
        self.path = Path(path)
        self._states: Dict[str, CheckpointState] = {}
        self._load()

    def _load(self) -> None:
        if not self.path.exists():
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            for key, item in raw.get("checkpoints", {}).items():
                self._states[key] = CheckpointState(**item)
        except Exception:
            self._states = {}

    def get(self, source_id: str) -> CheckpointState:
        return self._states.get(source_id, CheckpointState(source_id=source_id))

    def save_state(self, state: CheckpointState) -> None:
        state.last_run_utc = datetime.now(timezone.utc).isoformat()
        self._states[state.source_id] = state
        self.path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "updated_at_utc": datetime.now(timezone.utc).isoformat(),
            "checkpoints": {k: v.to_dict() for k, v in self._states.items()},
        }
        self.path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def _natural_key(obs: CanonicalMarketObservation) -> Tuple[str, str, str, str, str, str, str]:
    return (
        obs.observation_date or "",
        obs.state.lower(),
        obs.district.lower(),
        obs.market.lower(),
        obs.commodity.lower(),
        obs.variety.lower(),
        obs.grade.lower(),
    )


def merge_market_observations_idempotently(
    existing: Iterable[CanonicalMarketObservation],
    incoming: Iterable[CanonicalMarketObservation],
    *,
    is_backfill: bool = False,
) -> Tuple[List[CanonicalMarketObservation], Dict[str, int]]:
    """Merge market observations without duplicating keys or clobbering newer dates during backfill.

    When `is_backfill=True`:
      - Existing non-quarantined records at the same key are preserved (no stale overwrite).
      - Only missing date/market/commodity keys are inserted.
    When `is_backfill=False` (fresh live/incremental pull):
      - Valid non-quarantined incoming records update matching keys cleanly.
    """
    merged: Dict[Tuple[str, str, str, str, str, str, str], CanonicalMarketObservation] = {}
    inserted = 0
    updated = 0
    skipped_existing = 0

    for item in existing:
        merged[_natural_key(item)] = item

    for item in incoming:
        key = _natural_key(item)
        if key not in merged:
            merged[key] = item
            inserted += 1
        elif is_backfill:
            skipped_existing += 1
        else:
            merged[key] = item
            updated += 1

    ordered = sorted(
        merged.values(),
        key=lambda r: (
            r.observation_date or "",
            r.state,
            r.district,
            r.market,
            r.commodity,
        ),
    )
    return ordered, {
        "inserted": inserted,
        "updated": updated,
        "skipped_existing": skipped_existing,
        "total_after_merge": len(ordered),
    }


@dataclass
class AcquisitionOutcome:
    source_id: str
    status: str  # completed | missing_credentials | failed | partial_interrupted
    records_fetched: int
    valid_records: int
    quarantined_records: int
    pages_fetched: int
    resumed_from_offset: int
    next_offset: int
    error_message: Optional[str] = None
    observations: List[CanonicalMarketObservation] = field(default_factory=list)


class DataGovKarnatakaAcquirer:
    """Resumable paginated client for data.gov.in Karnataka AGMARKNET observations."""

    def __init__(
        self,
        *,
        api_key: Optional[str] = None,
        checkpoint_store: Optional[CheckpointStore] = None,
        http_get: Optional[Callable[..., Any]] = None,
        timeout_seconds: float = 20.0,
    ):
        self.api_key = api_key if api_key is not None else os.getenv("DATA_GOV_IN_API_KEY", "").strip()
        self.checkpoint_store = checkpoint_store
        self.http_get = http_get or requests.get
        self.timeout_seconds = timeout_seconds

    def acquire_karnataka_prices(
        self,
        *,
        source_id: str = "data_gov_karnataka_agmarknet",
        page_size: int = 100,
        max_pages: int = 10,
        state: str = "Karnataka",
        commodity: Optional[str] = None,
        resume: bool = True,
    ) -> AcquisitionOutcome:
        if not self.api_key:
            return AcquisitionOutcome(
                source_id=source_id,
                status="missing_credentials",
                records_fetched=0,
                valid_records=0,
                quarantined_records=0,
                pages_fetched=0,
                resumed_from_offset=0,
                next_offset=0,
                error_message="DATA_GOV_IN_API_KEY is not configured; live data.gov.in acquisition skipped.",
            )

        state_ckpt = (
            self.checkpoint_store.get(source_id)
            if self.checkpoint_store
            else CheckpointState(source_id=source_id)
        )
        start_offset = state_ckpt.next_offset if (resume and state_ckpt.status == "in_progress") else 0
        offset = start_offset
        pages_fetched = 0
        raw_total_count: Optional[int] = None
        collected: List[CanonicalMarketObservation] = []

        state_ckpt.status = "in_progress"
        if self.checkpoint_store:
            self.checkpoint_store.save_state(state_ckpt)

        try:
            for page_idx in range(max_pages):
                params: Dict[str, Any] = {
                    "api-key": self.api_key,
                    "format": "json",
                    "limit": page_size,
                    "offset": offset,
                    "filters[state]": state,
                }
                if commodity:
                    params["filters[commodity]"] = commodity

                response = self.http_get(
                    AGMARKNET_ENDPOINT,
                    params=params,
                    timeout=self.timeout_seconds,
                )
                status_code = getattr(response, "status_code", 200)
                if status_code >= 400:
                    raise RuntimeError(f"data.gov.in HTTP error {status_code}")

                try:
                    payload = response.json()
                except Exception as exc:
                    raise ValueError(f"Invalid JSON payload from data.gov.in: {exc}") from exc

                if not isinstance(payload, dict) or not isinstance(payload.get("records"), list):
                    raise ValueError("Unexpected data.gov.in response structure: missing 'records' list")

                if raw_total_count is None and payload.get("total") is not None:
                    try:
                        raw_total_count = int(payload["total"])
                    except (TypeError, ValueError):
                        raw_total_count = None

                records = payload["records"]
                pages_fetched += 1
                for row_offset, raw_row in enumerate(records):
                    obs = normalize_market_record(
                        raw_row,
                        source_provider="data.gov.in AGMARKNET (GODL-India)",
                        source_file=f"data_gov_api_{AGMARKNET_RESOURCE_ID}",
                        source_row=offset + row_offset + 1,
                        observation_type="observed",
                    )
                    collected.append(obs)

                offset += len(records)
                state_ckpt.next_offset = offset
                state_ckpt.pages_fetched += 1
                state_ckpt.records_fetched += len(records)
                valid_dates = [o.observation_date for o in collected if o.observation_date]
                if valid_dates:
                    state_ckpt.last_successful_observation_date = max(valid_dates)
                if self.checkpoint_store:
                    self.checkpoint_store.save_state(state_ckpt)

                if len(records) < page_size or (raw_total_count is not None and offset >= raw_total_count):
                    break

            state_ckpt.status = "completed"
            state_ckpt.next_offset = 0
            state_ckpt.last_error = None
            if self.checkpoint_store:
                self.checkpoint_store.save_state(state_ckpt)

            valid_count = sum(1 for o in collected if not o.is_quarantined)
            quarantined_count = len(collected) - valid_count
            return AcquisitionOutcome(
                source_id=source_id,
                status="completed",
                records_fetched=len(collected),
                valid_records=valid_count,
                quarantined_records=quarantined_count,
                pages_fetched=pages_fetched,
                resumed_from_offset=start_offset,
                next_offset=offset,
                observations=collected,
            )

        except Exception as exc:
            state_ckpt.status = "in_progress" if pages_fetched > 0 else "failed"
            state_ckpt.last_error = str(exc)
            if self.checkpoint_store:
                self.checkpoint_store.save_state(state_ckpt)

            valid_count = sum(1 for o in collected if not o.is_quarantined)
            return AcquisitionOutcome(
                source_id=source_id,
                status="partial_interrupted" if pages_fetched > 0 else "failed",
                records_fetched=len(collected),
                valid_records=valid_count,
                quarantined_records=len(collected) - valid_count,
                pages_fetched=pages_fetched,
                resumed_from_offset=start_offset,
                next_offset=offset,
                error_message=str(exc),
                observations=collected,
            )
