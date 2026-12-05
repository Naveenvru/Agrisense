"""Machine-readable dataset provenance and manifest verification engine.

Provides standard manifest dataclasses, SHA-256 checksum computation and
verification, license verification classification, and strict gate checks
for downstream consumers.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from typing import Any, Dict, List, Optional


class LicenseStatus(str, Enum):
    VERIFIED = "verified"
    UNVERIFIED = "unverified"
    UNKNOWN = "unknown"


class ChecksumStatus(str, Enum):
    VERIFIED = "verified"
    MISMATCH = "mismatch"
    MISSING_FILE = "missing_file"
    DIRECTORY = "directory"


class QuarantineStatus(str, Enum):
    NONE = "none"
    QUARANTINED = "quarantined"
    RESTRICTED_DOMAIN = "restricted_domain"


@dataclass
class DatasetManifestEntry:
    dataset_id: str
    domain: str
    name: str
    file_path: str
    source_provider: str
    license_name: str
    license_status: str = LicenseStatus.UNKNOWN.value
    source_url: Optional[str] = None
    source_resource_id: Optional[str] = None
    retrieval_date_utc: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    checksum_sha256: Optional[str] = None
    checksum_status: str = ChecksumStatus.MISSING_FILE.value
    size_bytes: Optional[int] = None
    record_count: Optional[int] = None
    geographic_coverage: str = "unknown"
    temporal_coverage: Dict[str, Any] = field(default_factory=dict)
    contains_synthetic_or_interpolated: bool = False
    synthetic_reason: Optional[str] = None
    quarantine_status: str = QuarantineStatus.NONE.value
    quarantine_reason: Optional[str] = None
    production_eligible: bool = False
    eligibility_notes: Optional[str] = None
    intended_consumers: List[str] = field(default_factory=list)
    validation_report_path: Optional[str] = None
    metadata: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, raw: Dict[str, Any]) -> "DatasetManifestEntry":
        return cls(**raw)


def compute_file_sha256(path: Path, chunk_size: int = 1024 * 1024) -> str:
    """Compute SHA-256 hex digest using bounded streaming reads."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(chunk_size):
            digest.update(chunk)
    return digest.hexdigest()


def verify_file_checksum(
    path: Path, expected_sha256: Optional[str]
) -> Dict[str, Any]:
    """Verify a file exists and matches expected SHA-256."""
    if not path.exists():
        return {
            "status": ChecksumStatus.MISSING_FILE.value,
            "actual_sha256": None,
            "size_bytes": None,
        }
    if path.is_dir():
        return {
            "status": ChecksumStatus.DIRECTORY.value,
            "actual_sha256": None,
            "size_bytes": sum(f.stat().st_size for f in path.rglob("*") if f.is_file()),
        }

    actual = compute_file_sha256(path)
    size_bytes = path.stat().st_size
    if not expected_sha256:
        return {
            "status": ChecksumStatus.VERIFIED.value,
            "actual_sha256": actual,
            "size_bytes": size_bytes,
        }
    status = (
        ChecksumStatus.VERIFIED.value
        if actual.lower() == expected_sha256.lower()
        else ChecksumStatus.MISMATCH.value
    )
    return {
        "status": status,
        "actual_sha256": actual,
        "size_bytes": size_bytes,
    }


def evaluate_production_gate(entry: DatasetManifestEntry) -> Dict[str, Any]:
    """Evaluate whether a manifested dataset is safe for production ML or APIs."""
    reasons: List[str] = []

    if entry.contains_synthetic_or_interpolated:
        reasons.append(
            f"Dataset contains synthetic or interpolated values: {entry.synthetic_reason or 'flagged'}"
        )
    if entry.quarantine_status == QuarantineStatus.QUARANTINED.value:
        reasons.append(
            f"Dataset is quarantined: {entry.quarantine_reason or 'policy exclusion'}"
        )
    if entry.license_status != LicenseStatus.VERIFIED.value:
        reasons.append(
            f"License status is '{entry.license_status}' ({entry.license_name}); verified license required"
        )
    if entry.checksum_status in (
        ChecksumStatus.MISMATCH.value,
        ChecksumStatus.MISSING_FILE.value,
    ):
        reasons.append(f"Checksum check failed with status '{entry.checksum_status}'")
    if not entry.production_eligible:
        reasons.append(
            entry.eligibility_notes or "Dataset is not marked production_eligible"
        )

    return {
        "dataset_id": entry.dataset_id,
        "allowed": len(reasons) == 0,
        "reasons": reasons,
    }


def build_manifest_entry_for_file(
    *,
    dataset_id: str,
    domain: str,
    name: str,
    file_path: Path,
    repo_root: Path,
    source_provider: str,
    license_name: str,
    license_status: LicenseStatus,
    source_url: Optional[str] = None,
    source_resource_id: Optional[str] = None,
    retrieval_date_utc: Optional[str] = None,
    record_count: Optional[int] = None,
    geographic_coverage: str = "unknown",
    temporal_coverage: Optional[Dict[str, Any]] = None,
    contains_synthetic_or_interpolated: bool = False,
    synthetic_reason: Optional[str] = None,
    quarantine_status: QuarantineStatus = QuarantineStatus.NONE,
    quarantine_reason: Optional[str] = None,
    production_eligible: bool = False,
    eligibility_notes: Optional[str] = None,
    intended_consumers: Optional[List[str]] = None,
    validation_report_path: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> DatasetManifestEntry:
    """Create a DatasetManifestEntry directly from disk state (no hardcoded claims)."""
    rel_path = file_path.resolve().relative_to(repo_root.resolve()).as_posix()
    check = verify_file_checksum(file_path, expected_sha256=None)

    entry = DatasetManifestEntry(
        dataset_id=dataset_id,
        domain=domain,
        name=name,
        file_path=rel_path,
        source_provider=source_provider,
        license_name=license_name,
        license_status=license_status.value,
        source_url=source_url,
        source_resource_id=source_resource_id,
        retrieval_date_utc=retrieval_date_utc or datetime.now(timezone.utc).isoformat(),
        checksum_sha256=check["actual_sha256"],
        checksum_status=check["status"],
        size_bytes=check["size_bytes"],
        record_count=record_count,
        geographic_coverage=geographic_coverage,
        temporal_coverage=temporal_coverage or {},
        contains_synthetic_or_interpolated=contains_synthetic_or_interpolated,
        synthetic_reason=synthetic_reason,
        quarantine_status=quarantine_status.value,
        quarantine_reason=quarantine_reason,
        production_eligible=production_eligible,
        eligibility_notes=eligibility_notes,
        intended_consumers=intended_consumers or [],
        validation_report_path=validation_report_path,
        metadata=metadata or {},
    )

    gate = evaluate_production_gate(entry)
    if not gate["allowed"]:
        entry.production_eligible = False

    return entry


def write_manifest_json(
    output_path: Path, entries: List[DatasetManifestEntry], schema_version: str = "1.0.0"
) -> Path:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schema_version": schema_version,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "dataset_count": len(entries),
        "datasets": [entry.to_dict() for entry in entries],
    }
    output_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return output_path


def verify_manifest_file(
    manifest_path: Path, repo_root: Path
) -> Dict[str, Any]:
    """Validate every file checksum and gate condition inside an existing manifest JSON."""
    payload = json.loads(manifest_path.read_text(encoding="utf-8"))
    results: List[Dict[str, Any]] = []
    mismatches = 0
    missing = 0

    for item in payload.get("datasets", []):
        entry = DatasetManifestEntry.from_dict(item)
        target = repo_root / entry.file_path
        check = verify_file_checksum(target, entry.checksum_sha256)
        entry.checksum_status = check["status"]
        if check["status"] == ChecksumStatus.MISMATCH.value:
            mismatches += 1
        elif check["status"] == ChecksumStatus.MISSING_FILE.value:
            missing += 1

        gate = evaluate_production_gate(entry)
        results.append(
            {
                "dataset_id": entry.dataset_id,
                "file_path": entry.file_path,
                "checksum_status": check["status"],
                "expected_sha256": entry.checksum_sha256,
                "actual_sha256": check["actual_sha256"],
                "production_gate": gate,
            }
        )

    return {
        "manifest_path": str(manifest_path),
        "verified_at_utc": datetime.now(timezone.utc).isoformat(),
        "total": len(results),
        "checksum_mismatches": mismatches,
        "missing_files": missing,
        "all_checksums_valid": mismatches == 0 and missing == 0,
        "results": results,
    }
