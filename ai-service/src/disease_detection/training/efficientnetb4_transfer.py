"""Audit, evaluate, and adapt the pinned EfficientNet-B4 disease checkpoint."""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
import re
import time
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np
import psutil
import tensorflow as tf
import tf_keras as keras
from PIL import Image, ImageFile
from scipy.optimize import minimize_scalar
from sklearn.metrics import classification_report, confusion_matrix

from src.disease_detection.datasets.plantvillage_loader import (
    CLASS_NAMES_LIST,
    PLANTVILLAGE_CLASSES,
)
from src.disease_detection.inference.predict import (
    MODEL_CHECKPOINT_SHA256,
    MODEL_INPUT_SIZE,
)
from src.mlops.reproducibility import (
    build_run_manifest,
    create_model_candidate,
    sha256_file as provenance_sha256,
    utc_now,
    verify_dataset_manifest,
    write_json as write_provenance_json,
)

LOGGER = logging.getLogger("efficientnetb4_transfer")
AI_SERVICE_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_DATASET = Path(os.getenv(
    "AGRISENSE_DISEASE_DATASET_ROOT",
    str(AI_SERVICE_ROOT / "data" / "external" / "disease_dataset1"),
)).expanduser()
if not os.getenv("AGRISENSE_DISEASE_DATASET_ROOT"):
    DEFAULT_DATASET = AI_SERVICE_ROOT / "data" / "external" / "disease_dataset1"
if not DEFAULT_DATASET.is_absolute():
    DEFAULT_DATASET = AI_SERVICE_ROOT / DEFAULT_DATASET
REPORT_ROOT = Path(os.getenv(
    "AGRISENSE_DISEASE_REPORT_ROOT",
    str(AI_SERVICE_ROOT / "reports" / "disease_efficientnetb4_transfer"),
)).expanduser()
if not os.getenv("AGRISENSE_DISEASE_REPORT_ROOT"):
    REPORT_ROOT = AI_SERVICE_ROOT / "reports" / "disease_efficientnetb4_transfer"
if not REPORT_ROOT.is_absolute():
    REPORT_ROOT = AI_SERVICE_ROOT / REPORT_ROOT
ORIGINAL_CHECKPOINT = Path(__file__).resolve().parents[3] / "models" / "disease" / "plant_disease_efficientnetb4.h5"
CANDIDATE_CHECKPOINT = (
    Path(__file__).resolve().parents[3]
    / "models"
    / "disease"
    / "candidates"
    / "efficientnetb4_dataset1_head_only.keras"
)
IMAGE_SIZE = (MODEL_INPUT_SIZE, MODEL_INPUT_SIZE)
SEED = 20261205
SPLIT_RATIOS = {"train": 0.70, "validation": 0.15, "test": 0.15}
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".tif", ".tiff"}
UUID_PREFIX = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
    re.IGNORECASE,
)
KNOWN_VARIANT_SUFFIX = re.compile(
    r"(?:_(?:90|180|270)deg|_new[^.]*|_flip(?:lr|ud))$",
    re.IGNORECASE,
)

# Explicit aliases reconcile folder spellings with the pinned checkpoint's
# verified PlantVillage class catalog. All other folder names must match it.
DATASET_CLASS_ALIASES = {
    "Pepper__bell___Bacterial_spot": "Pepper,_bell___Bacterial_spot",
    "Pepper__bell___healthy": "Pepper,_bell___healthy",
    "Tomato_Bacterial_spot": "Tomato___Bacterial_spot",
    "Tomato_Early_blight": "Tomato___Early_blight",
    "Tomato_Late_blight": "Tomato___Late_blight",
    "Tomato_Leaf_Mold": "Tomato___Leaf_Mold",
    "Tomato_Septoria_leaf_spot": "Tomato___Septoria_leaf_spot",
    "Tomato_Spider_mites_Two_spotted_spider_mite": "Tomato___Spider_mites Two-spotted_spider_mite",
    "Tomato__Target_Spot": "Tomato___Target_Spot",
    "Tomato__Tomato_YellowLeaf__Curl_Virus": "Tomato___Tomato_Yellow_Leaf_Curl_Virus",
    "Tomato__Tomato_mosaic_virus": "Tomato___Tomato_mosaic_virus",
    "Tomato_healthy": "Tomato___healthy",
}


@dataclass(frozen=True)
class ImageRecord:
    path: str
    class_name: str
    canonical_class: str
    source_group: str
    sha256: str
    dhash: int
    width: int
    height: int
    image_format: str
    image_mode: str
    size_bytes: int


class UnionFind:
    def __init__(self) -> None:
        self.parents: dict[str, str] = {}

    def find(self, value: str) -> str:
        self.parents.setdefault(value, value)
        if self.parents[value] != value:
            self.parents[value] = self.find(self.parents[value])
        return self.parents[value]

    def union(self, left: str, right: str) -> None:
        left_root, right_root = self.find(left), self.find(right)
        if left_root != right_root:
            self.parents[max(left_root, right_root)] = min(left_root, right_root)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def source_group_for(path: Path) -> str:
    name = path.name.split("___", 1)[0]
    if UUID_PREFIX.match(name):
        return name.casefold()
    stem = path.stem
    return KNOWN_VARIANT_SUFFIX.sub("", stem).casefold()


def difference_hash(image: Image.Image) -> int:
    pixels = list(image.convert("L").resize((9, 8), Image.Resampling.LANCZOS).getdata())
    value = 0
    for row in range(8):
        for col in range(8):
            value = (value << 1) | int(pixels[row * 9 + col] > pixels[row * 9 + col + 1])
    return value


def canonical_class(folder_name: str) -> str:
    result = DATASET_CLASS_ALIASES.get(folder_name, folder_name)
    if result not in PLANTVILLAGE_CLASSES:
        raise ValueError(
            f"Dataset folder {folder_name!r} has no verified mapping in the existing disease catalog."
        )
    return result


def scan_dataset(root: Path) -> tuple[list[ImageRecord], dict[str, Any], list[dict[str, str]]]:
    if not root.is_dir():
        raise FileNotFoundError(f"Disease dataset directory does not exist: {root}")

    ImageFile.LOAD_TRUNCATED_IMAGES = False
    classes = sorted(item.name for item in root.iterdir() if item.is_dir())
    if not classes:
        raise ValueError(f"No class folders found in {root}")
    class_map = {name: canonical_class(name) for name in classes}
    records: list[ImageRecord] = []
    errors: list[dict[str, str]] = []
    raw_counts: Counter[str] = Counter()
    class_stats: dict[str, Counter[str]] = defaultdict(Counter)
    formats: Counter[str] = Counter()
    modes: Counter[str] = Counter()
    exact_hashes: dict[str, list[str]] = defaultdict(list)
    source_groups: dict[str, list[ImageRecord]] = defaultdict(list)
    dimensions: list[tuple[int, int]] = []
    file_sizes: list[int] = []
    candidates = sorted(
        (
            file
            for class_dir in (root / name for name in classes)
            for file in class_dir.rglob("*")
            if file.is_file()
            and (file.suffix.casefold() in IMAGE_EXTENSIONS or not file.suffix)
        ),
        key=lambda item: str(item.relative_to(root)).casefold(),
    )

    for path in candidates:
        relative = path.relative_to(root).as_posix()
        folder_name = path.relative_to(root).parts[0]
        stats = class_stats[folder_name]
        stats["files"] += 1
        size_bytes = path.stat().st_size
        stats["bytes"] += size_bytes
        file_sizes.append(size_bytes)
        try:
            digest = sha256_file(path)
            with Image.open(path) as image:
                image_format = image.format or "unknown"
                image_mode = image.mode
                width, height = image.size
                image.verify()
            with Image.open(path) as image:
                image.load()
                image_hash = difference_hash(image)
            record = ImageRecord(
                path=relative,
                class_name=folder_name,
                canonical_class=class_map[folder_name],
                source_group=source_group_for(path),
                sha256=digest,
                dhash=image_hash,
                width=width,
                height=height,
                image_format=image_format,
                image_mode=image_mode,
                size_bytes=size_bytes,
            )
            records.append(record)
            source_groups[record.source_group].append(record)
            exact_hashes[digest].append(relative)
            dimensions.append((width, height))
            formats[image_format] += 1
            modes[image_mode] += 1
            stats["valid"] += 1
            stats[f"format:{image_format}"] += 1
            stats["pixels_below_100k"] += int(width * height < 100_000)
            stats["min_side"] = min(stats.get("min_side", min(width, height)), min(width, height))
            stats["max_side"] = max(stats.get("max_side", max(width, height)), max(width, height))
        except Exception as error:
            stats["corrupt"] += 1
            errors.append({"path": relative, "error": f"{type(error).__name__}: {error}"[:240]})
        raw_counts[folder_name] += 1

    duplicate_groups = [paths for paths in exact_hashes.values() if len(paths) > 1]
    near_duplicate_pairs = []
    for group_records in source_groups.values():
        for index, first in enumerate(group_records):
            for second in group_records[index + 1 :]:
                distance = (first.dhash ^ second.dhash).bit_count()
                if first.sha256 != second.sha256 and distance <= 8:
                    near_duplicate_pairs.append({
                        "left": first.path,
                        "right": second.path,
                        "dhash_distance": str(distance),
                    })

    class_counts = {
        name: {
            "files": int(class_stats[name]["files"]),
            "valid": int(class_stats[name]["valid"]),
            "corrupt": int(class_stats[name]["corrupt"]),
            "source_families": len({record.source_group for record in records if record.class_name == name}),
            "crop": PLANTVILLAGE_CLASSES[class_map[name]]["crop"],
            "condition": PLANTVILLAGE_CLASSES[class_map[name]]["condition"],
            "is_healthy": PLANTVILLAGE_CLASSES[class_map[name]]["is_healthy"],
            "min_side": int(class_stats[name].get("min_side", 0)),
            "max_side": int(class_stats[name].get("max_side", 0)),
            "formats": {
                key.removeprefix("format:"): int(value)
                for key, value in class_stats[name].items()
                if key.startswith("format:")
            },
            "pixels_below_100k": int(class_stats[name]["pixels_below_100k"]),
        }
        for name in classes
    }
    valid_class_counts = [item["valid"] for item in class_counts.values()]
    low_resolution_count = sum(
        int(class_stats[name]["pixels_below_100k"])
        for name in classes
    )
    audit = {
        "dataset_root_reference": "${AGRISENSE_DISEASE_DATASET_ROOT}",
        "dataset_root_env": "AGRISENSE_DISEASE_DATASET_ROOT",
        "dataset_license": "not provided; verify usage and redistribution rights",
        "class_count": len(classes),
        "crop_count": len({item["crop"] for item in class_counts.values()}),
        "crops": sorted({item["crop"] for item in class_counts.values()}),
        "recognized_files": len(candidates),
        "valid_images": len(records),
        "corrupt_or_unreadable": len(errors),
        "classes": class_counts,
        "class_imbalance": {
            "smallest_valid_class": min(class_counts, key=lambda name: class_counts[name]["valid"]),
            "smallest_valid_class_images": min(valid_class_counts),
            "largest_valid_class": max(class_counts, key=lambda name: class_counts[name]["valid"]),
            "largest_valid_class_images": max(valid_class_counts),
            "largest_to_smallest_ratio": max(valid_class_counts) / max(1, min(valid_class_counts)),
        },
        "formats": dict(formats),
        "modes": dict(modes),
        "dimensions": {
            "unique_count": len(set(dimensions)),
            "minimum": [min(width for width, _ in dimensions), min(height for _, height in dimensions)],
            "maximum": [max(width for width, _ in dimensions), max(height for _, height in dimensions)],
            "median": [
                float(np.median([width for width, _ in dimensions])),
                float(np.median([height for _, height in dimensions])),
            ],
        },
        "quality_screening": {
            "checks": [
                "readability",
                "image_dimensions",
                "pixel_count",
                "file_format",
                "color_mode",
                "file_size",
            ],
            "images_below_100k_pixels": low_resolution_count,
            "limitations": (
                "No validated automated blur, occlusion, or field-image quality threshold was applied; "
                "resolution and file characteristics are screening signals only."
            ),
        },
        "file_size_bytes": {
            "minimum": min(file_sizes),
            "median": float(np.median(file_sizes)),
            "maximum": max(file_sizes),
        },
        "duplicate_analysis": {
            "exact_duplicate_groups": len(duplicate_groups),
            "exact_duplicate_files": sum(len(group) for group in duplicate_groups),
            "exact_duplicate_cross_class_groups": sum(
                len({path.split("/", 1)[0] for path in group}) > 1
                for group in duplicate_groups
            ),
            "source_id_families": len(source_groups),
            "source_id_families_with_variants": sum(len(group) > 1 for group in source_groups.values()),
            "near_duplicate_pairs_same_source_dhash_distance_at_most_8": len(near_duplicate_pairs),
            "near_duplicate_examples": near_duplicate_pairs[:20],
            "source_id_families_crossing_classes": sum(
                len({record.class_name for record in group}) > 1
                for group in source_groups.values()
            ),
            "method": (
                "SHA-256 exact file hashing; source family from the filename prefix before '___' "
                "or a recognized augmentation suffix; 64-bit difference-hash comparisons within "
                "each source family (distance <= 8)."
            ),
        },
        "corrupt_examples": errors[:50],
    }
    return records, audit, errors


def make_grouped_splits(
    records: list[ImageRecord],
    seed: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    source_labels: dict[str, set[str]] = defaultdict(set)
    by_hash: dict[str, list[ImageRecord]] = defaultdict(list)
    union = UnionFind()
    for record in records:
        source_labels[record.source_group].add(record.class_name)
        union.find(record.source_group)
        by_hash[record.sha256].append(record)
    conflicts = {key: sorted(labels) for key, labels in source_labels.items() if len(labels) > 1}
    if conflicts:
        raise ValueError(f"Filename source IDs cross class labels: {list(conflicts.items())[:5]}")
    for same_hash in by_hash.values():
        for record in same_hash[1:]:
            union.union(same_hash[0].source_group, record.source_group)

    components: dict[str, list[ImageRecord]] = defaultdict(list)
    for record in records:
        components[union.find(record.source_group)].append(record)
    component_labels: dict[str, str] = {}
    representatives: dict[str, ImageRecord] = {}
    for component_id, members in components.items():
        labels = {record.class_name for record in members}
        if len(labels) != 1:
            raise ValueError(
                f"Exact duplicate images have conflicting labels: {sorted(labels)}"
            )
        component_labels[component_id] = next(iter(labels))
        representatives[component_id] = min(
            members,
            key=lambda record: (
                bool(KNOWN_VARIANT_SUFFIX.search(Path(record.path).stem)),
                record.path.casefold(),
            ),
        )

    grouped_by_class: dict[str, list[str]] = defaultdict(list)
    for component_id, class_name in component_labels.items():
        grouped_by_class[class_name].append(component_id)

    rng = np.random.default_rng(seed)
    assignment: dict[str, str] = {}
    for class_name in sorted(grouped_by_class):
        group_ids = sorted(grouped_by_class[class_name])
        shuffled = [group_ids[index] for index in rng.permutation(len(group_ids))]
        train_end = int(len(shuffled) * SPLIT_RATIOS["train"])
        validation_end = int(
            len(shuffled) * (SPLIT_RATIOS["train"] + SPLIT_RATIOS["validation"])
        )
        for component_id in shuffled[:train_end]:
            assignment[component_id] = "train"
        for component_id in shuffled[train_end:validation_end]:
            assignment[component_id] = "validation"
        for component_id in shuffled[validation_end:]:
            assignment[component_id] = "test"

    manifest = []
    for component_id, record in sorted(
        representatives.items(),
        key=lambda item: (item[1].class_name.casefold(), item[1].path.casefold()),
    ):
        manifest.append({
            "path": record.path,
            "class_name": record.class_name,
            "canonical_class": record.canonical_class,
            "source_group": component_id,
            "sha256": record.sha256,
            "split": assignment[component_id],
        })

    counts: dict[str, dict[str, int]] = {}
    for class_name in sorted(grouped_by_class):
        counts[class_name] = {
            split: sum(
                1
                for row in manifest
                if row["class_name"] == class_name and row["split"] == split
            )
            for split in ("train", "validation", "test")
        }
    metadata = {
        "seed": seed,
        "split_ratios_target": SPLIT_RATIOS,
        "split_method": "stratified by folder label; grouped by filename source family and exact SHA-256",
        "selected_one_representative_per_source_component": True,
        "source_components": len(components),
        "samples": len(manifest),
        "class_counts": counts,
    }
    return manifest, metadata


def write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, indent=2, sort_keys=True, default=json_default) + "\n",
        encoding="utf-8",
    )


def json_default(value: Any) -> Any:
    if isinstance(value, np.generic):
        return value.item()
    if isinstance(value, np.ndarray):
        return value.tolist()
    raise TypeError(f"Object of type {type(value).__name__} is not JSON serializable")


def write_json_atomic(path: Path, payload: Any) -> None:
    temporary_path = path.with_name(f"{path.name}.tmp")
    write_json(temporary_path, payload)
    temporary_path.replace(path)


def prepare_dataset(root: Path, output_dir: Path, seed: int) -> list[dict[str, Any]]:
    records, audit, errors = scan_dataset(root)
    manifest, split_metadata = make_grouped_splits(records, seed)
    audit["split"] = split_metadata
    audit["split"]["excluded_corrupt_files"] = len(errors)
    write_json(output_dir / "dataset_audit.json", audit)
    split_path = output_dir / "split_manifest.jsonl"
    split_path.parent.mkdir(parents=True, exist_ok=True)
    split_path.write_text(
        "".join(json.dumps(row, sort_keys=True) + "\n" for row in manifest),
        encoding="utf-8",
    )
    LOGGER.info(
        "Dataset inspected: %d classes, %d valid files, %d representatives, %d corrupt",
        audit["class_count"],
        audit["valid_images"],
        len(manifest),
        len(errors),
    )
    return manifest


def read_split_manifest(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        raise FileNotFoundError(f"Split manifest is missing: {path}; run --mode inspect first.")
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def read_split_seed(output_dir: Path) -> int:
    audit_path = output_dir / "dataset_audit.json"
    if not audit_path.is_file():
        raise FileNotFoundError(f"Dataset audit is missing: {audit_path}; run --mode inspect first.")
    audit = json.loads(audit_path.read_text(encoding="utf-8"))
    return int(audit["split"]["seed"])


def load_batch(root: Path, rows: list[dict[str, Any]], indices: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    images = []
    labels = []
    class_to_index = {name: index for index, name in enumerate(CLASS_NAMES_LIST)}
    for index in indices:
        row = rows[int(index)]
        image_path = root / Path(row["path"])
        with Image.open(image_path) as source:
            image = source.convert("RGB").resize(IMAGE_SIZE, Image.Resampling.NEAREST)
            images.append(np.asarray(image, dtype=np.float32))
        labels.append(class_to_index[row["canonical_class"]])
    return np.stack(images), np.asarray(labels, dtype=np.int64)


def ensure_feature_cache(
    root: Path,
    output_dir: Path,
    rows: list[dict[str, Any]],
    batch_size: int,
) -> tuple[np.ndarray, dict[str, Any]]:
    output_dir.mkdir(parents=True, exist_ok=True)
    cache_path = output_dir / f"backbone_features_seed_{SEED}.npy"
    metadata_path = output_dir / f"backbone_features_seed_{SEED}.metadata.json"
    progress_path = output_dir / f"backbone_features_seed_{SEED}.progress.json"
    manifest_hash = sha256_file(output_dir / "split_manifest.jsonl")
    if cache_path.is_file() and metadata_path.is_file():
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        if (
            metadata.get("split_manifest_sha256") == manifest_hash
            and metadata.get("source_checkpoint_sha256") == MODEL_CHECKPOINT_SHA256
            and metadata.get("sample_count") == len(rows)
        ):
            cached = np.load(cache_path, mmap_mode="r")
            if (
                cached.ndim == 2
                and cached.shape == (len(rows), metadata.get("feature_dimension"))
                and cached.dtype == np.float32
            ):
                return cached, metadata

    if sha256_file(ORIGINAL_CHECKPOINT) != MODEL_CHECKPOINT_SHA256:
        raise ValueError("The existing EfficientNet-B4 checkpoint does not match its pinned SHA-256.")
    original = keras.models.load_model(ORIGINAL_CHECKPOINT, compile=False)
    pooled = original.get_layer("global_average_pooling2d")
    feature_model = keras.Model(original.input, pooled.output, name="frozen_b4_feature_extractor")
    feature_dim = int(pooled.output_shape[-1])
    expected_progress = {
        "sample_count": len(rows),
        "feature_dimension": feature_dim,
        "source_checkpoint_sha256": MODEL_CHECKPOINT_SHA256,
        "split_manifest_sha256": manifest_hash,
    }
    progress: dict[str, Any] = {}
    if cache_path.is_file() and progress_path.is_file():
        try:
            progress = json.loads(progress_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            progress = {}
    can_resume = cache_path.is_file() and all(
        progress.get(key) == value for key, value in expected_progress.items()
    )
    cached: np.ndarray | None = None
    if can_resume:
        cached = np.load(cache_path, mmap_mode="r+")
        can_resume = cached.shape == (len(rows), feature_dim) and cached.dtype == np.float32
    if can_resume:
        if cached is None:
            raise RuntimeError("Feature-cache resume state is inconsistent.")
        features = cached
        next_index = int(progress.get("next_index", 0))
        if not 0 <= next_index <= len(rows):
            del features
            del cached
            can_resume = False
    if not can_resume:
        del cached
        features = np.lib.format.open_memmap(
            cache_path,
            mode="w+",
            dtype=np.float32,
            shape=(len(rows), feature_dim),
        )
        next_index = 0

    process = psutil.Process()
    peak_rss = process.memory_info().rss
    inference_seconds = float(progress.get("feature_extraction_model_seconds", 0.0)) if can_resume else 0.0
    peak_rss = max(
        peak_rss,
        int(progress.get("process_peak_rss_bytes_sampled", 0)) if can_resume else 0,
    )
    compiled_feature_model = tf.function(
        lambda images: feature_model(images, training=False),
        input_signature=[
            tf.TensorSpec(
                shape=[None, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE, 3],
                dtype=tf.float32,
            )
        ],
    )
    progress_interval = batch_size * 50
    for start in range(next_index, len(rows), batch_size):
        indices = np.arange(start, min(start + batch_size, len(rows)), dtype=np.int64)
        batch_images, _ = load_batch(root, rows, indices)
        started = time.perf_counter()
        batch_features = compiled_feature_model(batch_images)
        inference_seconds += time.perf_counter() - started
        features[start : start + len(indices)] = np.asarray(batch_features, dtype=np.float32)
        peak_rss = max(peak_rss, process.memory_info().rss)
        next_index = start + len(indices)
        if next_index % progress_interval == 0 or next_index == len(rows):
            features.flush()
            write_json_atomic(
                progress_path,
                {
                    **expected_progress,
                    "next_index": next_index,
                    "feature_extraction_model_seconds": inference_seconds,
                    "process_peak_rss_bytes_sampled": peak_rss,
                },
            )
            LOGGER.info("Extracted frozen B4 features for %d/%d grouped images", next_index, len(rows))
    features.flush()
    metadata = {
        "sample_count": len(rows),
        "feature_dimension": feature_dim,
        "source_checkpoint_sha256": MODEL_CHECKPOINT_SHA256,
        "split_manifest_sha256": manifest_hash,
        "feature_extraction_model_seconds": inference_seconds,
        "feature_extraction_seconds_per_image": inference_seconds / max(1, len(rows)),
        "process_peak_rss_bytes_sampled": peak_rss,
        "device": "CPU",
        "preprocessing": "PIL RGB resize to 380x380 with nearest-neighbor; float pixels in [0,255]",
    }
    write_json(metadata_path, metadata)
    progress_path.unlink(missing_ok=True)
    del compiled_feature_model, feature_model, original, features
    return np.load(cache_path, mmap_mode="r"), metadata


def temperature_scale(probabilities: np.ndarray, labels: np.ndarray, temperature: float) -> np.ndarray:
    logits = np.log(np.clip(probabilities, 1e-7, 1.0))
    scaled = logits / temperature
    scaled -= scaled.max(axis=1, keepdims=True)
    exp = np.exp(scaled)
    return exp / exp.sum(axis=1, keepdims=True)


def find_temperature(probabilities: np.ndarray, labels: np.ndarray) -> float:
    logits = np.log(np.clip(probabilities, 1e-7, 1.0))

    def objective(temperature: float) -> float:
        scaled = logits / temperature
        scaled -= scaled.max(axis=1, keepdims=True)
        log_norm = np.log(np.exp(scaled).sum(axis=1))
        return float(np.mean(log_norm - scaled[np.arange(len(labels)), labels]))

    result = minimize_scalar(objective, bounds=(0.25, 5.0), method="bounded")
    return float(result.x)


def calibration_metrics(probabilities: np.ndarray, labels: np.ndarray) -> dict[str, float]:
    confidences = probabilities.max(axis=1)
    predictions = probabilities.argmax(axis=1)
    correctness = (predictions == labels).astype(np.float64)
    ece = 0.0
    for lower in np.linspace(0.0, 1.0, 16)[:-1]:
        upper = lower + (1.0 / 15.0)
        mask = (confidences >= lower) & (
            confidences < upper if upper < 1.0 else confidences <= upper
        )
        if mask.any():
            ece += float(mask.mean()) * abs(float(correctness[mask].mean()) - float(confidences[mask].mean()))
    one_hot = np.eye(probabilities.shape[1], dtype=np.float64)[labels]
    nll = -np.log(np.clip(probabilities[np.arange(len(labels)), labels], 1e-7, 1.0)).mean()
    return {
        "expected_calibration_error_15_bins": float(ece),
        "multiclass_brier_score": float(np.mean(np.sum((probabilities - one_hot) ** 2, axis=1))),
        "negative_log_likelihood": float(nll),
    }


def selective_metrics(probabilities: np.ndarray, labels: np.ndarray) -> dict[str, Any]:
    confidence = probabilities.max(axis=1)
    predicted = probabilities.argmax(axis=1)
    result: dict[str, Any] = {}
    for threshold in (0.60, 0.85):
        accepted = confidence >= threshold
        result[f"confidence_threshold_{threshold:.2f}"] = {
            "coverage": float(accepted.mean()),
            "accuracy_when_accepted": (
                float((predicted[accepted] == labels[accepted]).mean())
                if accepted.any()
                else None
            ),
            "rejected_count": int((~accepted).sum()),
            "note": "In-distribution selective prediction only; this does not measure OOD detection.",
        }
    return result


def split_indices(rows: list[dict[str, Any]], split: str) -> np.ndarray:
    return np.asarray(
        [index for index, row in enumerate(rows) if row["split"] == split],
        dtype=np.int64,
    )


def evaluate_probabilities(
    test_probabilities: np.ndarray,
    test_labels: np.ndarray,
    validation_probabilities: np.ndarray,
    validation_labels: np.ndarray,
    class_names: list[str],
    rows: list[dict[str, Any]],
    model_name: str,
    inference_metadata: dict[str, Any],
) -> dict[str, Any]:
    report = classification_report(
        test_labels,
        test_probabilities.argmax(axis=1),
        labels=list(range(len(class_names))),
        target_names=class_names,
        output_dict=True,
        zero_division=0,
    )
    temperature = find_temperature(validation_probabilities, validation_labels)
    calibrated = temperature_scale(test_probabilities, test_labels, temperature)
    validation_report = classification_report(
        validation_labels,
        validation_probabilities.argmax(axis=1),
        labels=list(range(len(class_names))),
        target_names=class_names,
        output_dict=True,
        zero_division=0,
    )
    return {
        "model": model_name,
        "test_samples": len(test_labels),
        "class_names": class_names,
        "accuracy": float(np.mean(test_probabilities.argmax(axis=1) == test_labels)),
        "macro_precision": float(report["macro avg"]["precision"]),
        "macro_recall": float(report["macro avg"]["recall"]),
        "macro_f1": float(report["macro avg"]["f1-score"]),
        "weighted_precision": float(report["weighted avg"]["precision"]),
        "weighted_recall": float(report["weighted avg"]["recall"]),
        "weighted_f1": float(report["weighted avg"]["f1-score"]),
        "validation_metrics": {
            "accuracy": float(
                np.mean(validation_probabilities.argmax(axis=1) == validation_labels)
            ),
            "macro_f1": float(validation_report["macro avg"]["f1-score"]),
        },
        "per_class": {name: report[name] for name in class_names},
        "confusion_matrix": confusion_matrix(
            test_labels,
            test_probabilities.argmax(axis=1),
            labels=list(range(len(class_names))),
        ).tolist(),
        "calibration": {
            "temperature_fitted_on_validation_only": temperature,
            "uncalibrated": calibration_metrics(test_probabilities, test_labels),
            "temperature_scaled": calibration_metrics(calibrated, test_labels),
        },
        "selective_prediction": selective_metrics(test_probabilities, test_labels),
        "ood_evaluation": {
            "status": "not_evaluated",
            "reason": "No independent labeled out-of-distribution image set was provided.",
        },
        "inference_cpu": inference_metadata,
        "split_sample_counts": dict(Counter(row["split"] for row in rows)),
        "independence_limitations": (
            "The group-isolated test split is untouched by this training run, but may overlap the "
            "upstream PlantVillage data used to train the existing checkpoint. It is not independent "
            "field evidence and cannot establish real-world diagnostic accuracy."
        ),
    }


def benchmark_model(
    model: keras.Model,
    root: Path,
    rows: list[dict[str, Any]],
    batch_size: int,
) -> dict[str, Any]:
    test_indices = split_indices(rows, "test")
    indices = test_indices[: min(128, len(test_indices))]
    process = psutil.Process()
    before_rss = process.memory_info().rss
    total_seconds = 0.0
    count = 0
    for start in range(0, len(indices), batch_size):
        batch_images, _ = load_batch(root, rows, indices[start : start + batch_size])
        started = time.perf_counter()
        model(batch_images, training=False)
        elapsed = time.perf_counter() - started
        if start >= batch_size:
            total_seconds += elapsed
            count += len(batch_images)
    after_rss = process.memory_info().rss
    return {
        "device": "CPU",
        "batch_size": batch_size,
        "timed_images": count,
        "mean_seconds_per_image": total_seconds / max(1, count),
        "process_rss_before_bytes": before_rss,
        "process_rss_after_bytes": after_rss,
    }


def evaluate_existing_dataset_scope(
    probabilities: np.ndarray,
    labels: np.ndarray,
    rows: list[dict[str, Any]],
    split: str,
    dataset_class_names: list[str],
) -> dict[str, Any]:
    dataset_index = {name: index for index, name in enumerate(dataset_class_names)}
    original_index_to_dataset = {
        CLASS_NAMES_LIST.index(canonical_class(name)): index
        for name, index in dataset_index.items()
    }
    test_indices = split_indices(rows, split)
    if len(test_indices) != len(labels):
        raise ValueError(f"{split} row count does not match the baseline prediction count.")
    true_labels = np.asarray(
        [dataset_index[rows[int(index)]["class_name"]] for index in test_indices],
        dtype=np.int64,
    )
    unsupported_index = len(dataset_class_names)
    predicted_labels = np.asarray(
        [
            original_index_to_dataset.get(int(index), unsupported_index)
            for index in probabilities.argmax(axis=1)
        ],
        dtype=np.int64,
    )
    report = classification_report(
        true_labels,
        predicted_labels,
        labels=list(range(len(dataset_class_names))),
        target_names=dataset_class_names,
        output_dict=True,
        zero_division=0,
    )
    return {
        "samples": len(true_labels),
        "accuracy": float(np.mean(predicted_labels == true_labels)),
        "macro_f1": float(report["macro avg"]["f1-score"]),
        "macro_precision": float(report["macro avg"]["precision"]),
        "macro_recall": float(report["macro avg"]["recall"]),
        "weighted_precision": float(report["weighted avg"]["precision"]),
        "weighted_recall": float(report["weighted avg"]["recall"]),
        "weighted_f1": float(report["weighted avg"]["f1-score"]),
        "per_class": {name: report[name] for name in dataset_class_names},
        "confusion_matrix_with_unsupported_column": confusion_matrix(
            true_labels,
            predicted_labels,
            labels=list(range(len(dataset_class_names) + 1)),
        ).tolist(),
        "unsupported_class_predictions": int(np.sum(predicted_labels == unsupported_index)),
        "class_names": dataset_class_names,
        "note": (
            "Predictions in the original 38-class catalog that fall outside this dataset's "
            "verified class set are counted as incorrect rather than silently remapped."
        ),
    }


def evaluate_existing(root: Path, output_dir: Path, rows: list[dict[str, Any]], batch_size: int) -> None:
    features, feature_metadata = ensure_feature_cache(root, output_dir, rows, batch_size)
    existing = keras.models.load_model(ORIGINAL_CHECKPOINT, compile=False)
    if tuple(existing.input_shape[1:]) != (MODEL_INPUT_SIZE, MODEL_INPUT_SIZE, 3):
        raise ValueError(f"Unexpected original model input shape: {existing.input_shape}")
    if existing.output_shape[-1] != len(CLASS_NAMES_LIST):
        raise ValueError(f"Unexpected original model class count: {existing.output_shape}")
    head = keras.Model(
        existing.get_layer("global_average_pooling2d").output,
        existing.output,
        name="existing_b4_classifier_head",
    )
    indices = {split: split_indices(rows, split) for split in ("validation", "test")}
    labels = {
        split: np.asarray(
            [CLASS_NAMES_LIST.index(rows[int(index)]["canonical_class"]) for index in values],
            dtype=np.int64,
        )
        for split, values in indices.items()
    }
    probabilities = {
        split: np.asarray(head(features[values], training=False), dtype=np.float32)
        for split, values in indices.items()
    }
    dataset_class_names = sorted({row["class_name"] for row in rows})
    result = evaluate_probabilities(
        probabilities["test"],
        labels["test"],
        probabilities["validation"],
        labels["validation"],
        CLASS_NAMES_LIST,
        rows,
        "existing_pinned_efficientnetb4_38_class_head",
        benchmark_model(existing, root, rows, batch_size),
    )
    result["dataset_class_scope"] = {
        split: evaluate_existing_dataset_scope(
            probabilities[split],
            labels[split],
            rows,
            split,
            dataset_class_names,
        )
        for split in ("validation", "test")
    }
    result["dataset_root_reference"] = "${AGRISENSE_DISEASE_DATASET_ROOT}"
    result["dataset_root_env"] = "AGRISENSE_DISEASE_DATASET_ROOT"
    result["split_manifest_ref"] = "reports/disease_efficientnetb4_transfer/split_manifest.jsonl"
    result["split_seed"] = read_split_seed(output_dir)
    result["checkpoint_ref"] = "models/disease/plant_disease_efficientnetb4.h5"
    result["checkpoint_sha256"] = MODEL_CHECKPOINT_SHA256
    result["checkpoint_bytes"] = ORIGINAL_CHECKPOINT.stat().st_size
    result["feature_cache"] = feature_metadata
    write_json(output_dir / "existing_efficientnetb4_baseline.json", result)
    LOGGER.info(
        "Existing EfficientNet-B4 baseline (dataset classes) | test accuracy=%.4f macro-F1=%.4f",
        result["dataset_class_scope"]["test"]["accuracy"],
        result["dataset_class_scope"]["test"]["macro_f1"],
    )


def create_candidate(class_names: list[str], seed: int) -> keras.Model:
    tf.keras.utils.set_random_seed(seed)
    original = keras.models.load_model(ORIGINAL_CHECKPOINT, compile=False)
    backbone = original.get_layer("efficientnetb4")
    backbone.trainable = False

    inputs = keras.Input(shape=(MODEL_INPUT_SIZE, MODEL_INPUT_SIZE, 3), name="rgb_380")
    features = backbone(inputs, training=False)
    features = keras.layers.GlobalAveragePooling2D(name="candidate_global_average_pool")(features)
    features = keras.layers.Dense(
        256,
        activation="relu",
        kernel_regularizer=keras.regularizers.l2(1e-4),
        name="candidate_dense",
    )(features)
    features = keras.layers.Dropout(0.30, seed=seed + 3, name="candidate_dropout")(features)
    outputs = keras.layers.Dense(
        len(class_names),
        activation="softmax",
        name="candidate_class_probabilities",
    )(features)
    candidate = keras.Model(inputs, outputs, name="efficientnetb4_dataset1_head_only")
    candidate.compile(
        optimizer=keras.optimizers.AdamW(learning_rate=1e-3, weight_decay=1e-4),
        loss=keras.losses.SparseCategoricalCrossentropy(),
        metrics=[keras.metrics.SparseCategoricalAccuracy(name="accuracy")],
    )
    return candidate


def train_head(
    root: Path,
    output_dir: Path,
    rows: list[dict[str, Any]],
    seed: int,
    batch_size: int,
    epochs: int,
    candidate_path: Path,
) -> None:
    started_at = utc_now()
    started = time.perf_counter()
    baseline_path = output_dir / "existing_efficientnetb4_baseline.json"
    if not baseline_path.is_file():
        raise FileNotFoundError("Run --mode baseline and capture baseline evidence before training.")
    baseline = json.loads(baseline_path.read_text(encoding="utf-8"))
    current_manifest_hash = sha256_file(output_dir / "split_manifest.jsonl")
    if (
        baseline.get("checkpoint_sha256") != MODEL_CHECKPOINT_SHA256
        or baseline.get("feature_cache", {}).get("split_manifest_sha256") != current_manifest_hash
    ):
        raise ValueError(
            "The saved baseline does not match the pinned original checkpoint and current split manifest; "
            "rerun --mode baseline before training."
        )
    if candidate_path.exists():
        raise FileExistsError(
            f"Candidate already exists and will not be overwritten: {candidate_path}"
        )
    model_root = Path(os.getenv("AGRISENSE_DISEASE_MODEL_ROOT") or str(AI_SERVICE_ROOT / "models")).expanduser()
    if not model_root.is_absolute():
        model_root = AI_SERVICE_ROOT / model_root
    try:
        candidate_path.resolve().relative_to(model_root.resolve())
    except ValueError as error:
        raise ValueError(
            "The candidate artifact must be under AGRISENSE_DISEASE_MODEL_ROOT so it can be registered portably."
        ) from error
    dataset_manifest_path = AI_SERVICE_ROOT / "provenance" / "datasets" / "disease_dataset1_candidate_v1.json"
    if not dataset_manifest_path.is_file():
        raise FileNotFoundError(
            "A verified grouped-split dataset manifest is required before disease model training. "
            "Run reproducibility.py snapshot-disease --dataset1-root <mounted-private-dataset>."
        )
    dataset_verification = verify_dataset_manifest(dataset_manifest_path, root_override=root)
    if dataset_verification["status"] != "VERIFIED":
        raise ValueError(
            "Disease training dataset does not match its manifest; "
            f"verified {dataset_verification['verified_file_count']}/{dataset_verification['checked_file_count']} files."
        )
    dataset_manifest = json.loads(dataset_manifest_path.read_text(encoding="utf-8"))
    run_id = f"disease-head-seed{seed}-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}"
    tf.keras.utils.set_random_seed(seed)
    features, feature_metadata = ensure_feature_cache(root, output_dir, rows, batch_size)
    class_names = sorted({row["class_name"] for row in rows})
    class_to_index = {name: index for index, name in enumerate(class_names)}
    train_counts = Counter(row["class_name"] for row in rows if row["split"] == "train")
    total = sum(train_counts.values())
    class_weights = {
        class_to_index[name]: float(np.sqrt(total / (len(class_names) * count)))
        for name, count in train_counts.items()
    }
    normalizer = float(np.mean(list(class_weights.values())))
    class_weights = {key: value / normalizer for key, value in class_weights.items()}
    train_indices = split_indices(rows, "train")
    validation_indices = split_indices(rows, "validation")
    test_indices = split_indices(rows, "test")
    train_labels = np.asarray([class_to_index[rows[int(i)]["class_name"]] for i in train_indices])
    validation_labels = np.asarray(
        [class_to_index[rows[int(i)]["class_name"]] for i in validation_indices]
    )
    test_labels = np.asarray([class_to_index[rows[int(i)]["class_name"]] for i in test_indices])

    feature_input = keras.Input(shape=(int(features.shape[1]),), name="frozen_b4_features")
    dense = keras.layers.Dense(
        256,
        activation="relu",
        kernel_regularizer=keras.regularizers.l2(1e-4),
        name="candidate_dense",
    )(feature_input)
    dropped = keras.layers.Dropout(0.30, seed=seed + 3, name="candidate_dropout")(dense)
    output = keras.layers.Dense(
        len(class_names),
        activation="softmax",
        name="candidate_class_probabilities",
    )(dropped)
    classifier_head = keras.Model(feature_input, output, name="head_only_classifier")
    classifier_head.compile(
        optimizer=keras.optimizers.AdamW(learning_rate=1e-3, weight_decay=1e-4),
        loss=keras.losses.SparseCategoricalCrossentropy(),
        metrics=[keras.metrics.SparseCategoricalAccuracy(name="accuracy")],
    )
    history = classifier_head.fit(
        np.asarray(features[train_indices]),
        train_labels,
        validation_data=(np.asarray(features[validation_indices]), validation_labels),
        epochs=epochs,
        class_weight=class_weights,
        callbacks=[
            keras.callbacks.ReduceLROnPlateau(
                monitor="val_loss",
                factor=0.3,
                patience=2,
                min_lr=1e-6,
                verbose=1,
            ),
            keras.callbacks.EarlyStopping(
                monitor="val_loss",
                patience=5,
                restore_best_weights=True,
                verbose=1,
            ),
        ],
        verbose=2,
    )
    candidate = create_candidate(class_names, seed)
    candidate.get_layer("candidate_dense").set_weights(
        classifier_head.get_layer("candidate_dense").get_weights()
    )
    candidate.get_layer("candidate_class_probabilities").set_weights(
        classifier_head.get_layer("candidate_class_probabilities").get_weights()
    )
    candidate_path.parent.mkdir(parents=True, exist_ok=True)
    candidate.save(candidate_path)
    candidate = keras.models.load_model(candidate_path, compile=False)
    expected_input = (None, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE, 3)
    expected_output = (None, len(class_names))
    candidate_backbone = candidate.get_layer("efficientnetb4")
    if (
        candidate.input_shape != expected_input
        or candidate.output_shape != expected_output
        or candidate_backbone.trainable_weights
    ):
        raise ValueError(
            f"Saved candidate shape mismatch: input={candidate.input_shape}, "
            f"output={candidate.output_shape}"
        )
    parity_indices = test_indices[: min(batch_size, len(test_indices))]
    parity_images, _ = load_batch(root, rows, parity_indices)
    expected_probabilities = np.asarray(
        classifier_head(np.asarray(features[parity_indices]), training=False),
        dtype=np.float32,
    )
    saved_probabilities = np.asarray(candidate(parity_images, training=False), dtype=np.float32)
    parity_error = float(np.max(np.abs(expected_probabilities - saved_probabilities)))
    if not np.allclose(expected_probabilities, saved_probabilities, rtol=1e-4, atol=1e-5):
        raise ValueError(
            "Saved candidate predictions do not match cached-feature head predictions; "
            f"maximum absolute difference={parity_error:.8g}"
        )
    validation_probabilities = np.asarray(
        classifier_head(np.asarray(features[validation_indices]), training=False)
    )
    test_probabilities = np.asarray(
        classifier_head(np.asarray(features[test_indices]), training=False)
    )
    test_metrics = evaluate_probabilities(
        test_probabilities,
        test_labels,
        validation_probabilities,
        validation_labels,
        class_names,
        rows,
        "efficientnetb4_dataset1_head_only",
        benchmark_model(candidate, root, rows, batch_size),
    )
    test_metrics["dataset_root_reference"] = "${AGRISENSE_DISEASE_DATASET_ROOT}"
    test_metrics["dataset_root_env"] = "AGRISENSE_DISEASE_DATASET_ROOT"
    test_metrics["split_manifest_ref"] = "reports/disease_efficientnetb4_transfer/split_manifest.jsonl"
    write_json(output_dir / "head_only_test_evaluation.json", test_metrics)

    baseline_validation = baseline["dataset_class_scope"]["validation"]
    stage_a_validation_better = (
        test_metrics["validation_metrics"]["macro_f1"] > baseline_validation["macro_f1"]
        and test_metrics["validation_metrics"]["accuracy"] > baseline_validation["accuracy"]
    )
    checkpoint_hash = sha256_file(candidate_path)
    metadata = {
        "candidate_status": "research_candidate_not_for_automatic_deployment",
        "architecture": "EfficientNetB4",
        "input_shape": [MODEL_INPUT_SIZE, MODEL_INPUT_SIZE, 3],
        "preprocessing": {
            "color": "RGB",
            "resize": "PIL nearest-neighbor",
            "input_pixel_range": [0, 255],
            "normalization": "EfficientNet backbone embedded rescaling layer",
            "train_augmentation": (
                "none; source-family grouping retains one image per original/augmentation family"
            ),
        },
        "class_names": class_names,
        "canonical_class_names": [
            canonical_class(name) for name in class_names
        ],
        "class_to_index": class_to_index,
        "checkpoint_path": str(candidate_path),
        "checkpoint_sha256": checkpoint_hash,
        "saved_checkpoint_validation": {
            "input_shape": list(candidate.input_shape),
            "output_shape": list(candidate.output_shape),
            "backbone_trainable_weight_count": len(candidate_backbone.trainable_weights),
            "preprocessing_and_head_max_absolute_probability_difference": parity_error,
            "status": "passed",
        },
        "source_checkpoint_ref": "models/disease/plant_disease_efficientnetb4.h5",
        "source_checkpoint_sha256": MODEL_CHECKPOINT_SHA256,
        "dataset_root_reference": "${AGRISENSE_DISEASE_DATASET_ROOT}",
        "dataset_root_env": "AGRISENSE_DISEASE_DATASET_ROOT",
        "split_manifest_sha256": sha256_file(output_dir / "split_manifest.jsonl"),
        "split_seed": read_split_seed(output_dir),
        "feature_cache": feature_metadata,
        "seed": seed,
        "stage": "A_head_only",
        "frozen_layers": ["efficientnetb4"],
        "trainable_layers": [
            "candidate_dense",
            "candidate_class_probabilities",
        ],
        "optimizer": "AdamW",
        "learning_rate": 1e-3,
        "weight_decay": 1e-4,
        "learning_rate_scheduler": {
            "monitor": "val_loss",
            "factor": 0.3,
            "patience": 2,
            "minimum_learning_rate": 1e-6,
        },
        "early_stopping": {
            "monitor": "val_loss",
            "patience": 5,
            "restore_best_weights": True,
        },
        "loss": "SparseCategoricalCrossentropy",
        "class_imbalance": "square-root inverse-frequency weights normalized to mean 1",
        "class_weights_by_folder": {
            name: class_weights[index]
            for name, index in class_to_index.items()
        },
        "batch_size": batch_size,
        "requested_epochs": epochs,
        "completed_epochs": len(history.history.get("loss", [])),
        "best_validation_loss_epoch": int(np.argmin(history.history["val_loss"]) + 1),
        "training_history": history.history,
        "validation_metrics": test_metrics["validation_metrics"],
        "independent_test_report_ref": "reports/disease_efficientnetb4_transfer/head_only_test_evaluation.json",
        "test_metrics": {
            "accuracy": test_metrics["accuracy"],
            "macro_f1": test_metrics["macro_f1"],
            "weighted_f1": test_metrics["weighted_f1"],
        },
        "original_checkpoint_dataset_class_scope_test_metrics": baseline["dataset_class_scope"]["test"],
        "ood_evaluation": test_metrics["ood_evaluation"],
        "stage_b_decision": {
            "validation_both_accuracy_and_macro_f1_better_than_original": stage_a_validation_better,
            "status": "not_run_automatically",
            "reason": (
                "Selective fine-tuning needs a separate reviewed run; a validation gain is necessary "
                "but not sufficient to justify changing the deployment checkpoint."
            ),
        },
        "deployment_recommendation": (
            "Keep the original checkpoint active until an external field-image test set and "
            "labeled OOD evaluation establish that this candidate improves safe deployment performance."
        ),
    }
    write_json(candidate_path.with_suffix(".metadata.json"), metadata)

    config_reference = f"${{AGRISENSE_DISEASE_REPORT_ROOT}}/runs/{run_id}/training_config.json"
    evaluation_reference = "${AGRISENSE_DISEASE_REPORT_ROOT}/head_only_test_evaluation.json"
    run_config = {
        "architecture": "EfficientNetB4 frozen backbone plus 256-unit Dense/ReLU, dropout, and softmax head",
        "dataset_id": dataset_manifest["dataset_id"],
        "dataset_version": dataset_manifest["dataset_version"],
        "dataset_manifest_ref": "provenance/datasets/disease_dataset1_candidate_v1.json",
        "split_manifest_sha256": sha256_file(output_dir / "split_manifest.jsonl"),
        "source_checkpoint_sha256": MODEL_CHECKPOINT_SHA256,
        "seed": seed,
        "batch_size": batch_size,
        "requested_epochs": epochs,
        "optimizer": "AdamW",
        "learning_rate": 1e-3,
        "weight_decay": 1e-4,
        "loss": "SparseCategoricalCrossentropy",
        "early_stopping": {"monitor": "val_loss", "patience": 5, "restore_best_weights": True},
        "training_script": "src/disease_detection/training/efficientnetb4_transfer.py",
        "training_script_sha256": provenance_sha256(Path(__file__)),
    }
    run_directory = output_dir / "runs" / run_id
    write_json(run_directory / "training_config.json", run_config)
    run_manifest = build_run_manifest(
        run_id=run_id,
        model_name="EfficientNetB4 Dataset1 head-only research candidate",
        dataset_id=dataset_manifest["dataset_id"],
        dataset_version=dataset_manifest["dataset_version"],
        repository_root=AI_SERVICE_ROOT.parent,
        training_config=run_config,
        status="COMPLETED",
        started_at=started_at,
        completed_at=utc_now(),
        elapsed_seconds=round(time.perf_counter() - started, 3),
        seed_values={"tensorflow": seed, "numpy": seed},
        hardware={
            "device": "GPU" if tf.config.list_physical_devices("GPU") else "CPU",
            "gpu_devices": [device.name for device in tf.config.list_physical_devices("GPU")],
        },
        feature_schema_version="plantvillage-class-map-v1",
        transformation_versions={
            "image_preprocessing": "plantvillage-efficientnetb4-rgb-nearest-380-v1",
            "split": "grouped-source-family-stratified-v1",
        },
        evaluation_report_ref=evaluation_reference,
    )
    write_provenance_json(run_directory / "run_manifest.json", run_manifest)
    metadata.update({
        "model_status": "CANDIDATE",
        "dataset_id": dataset_manifest["dataset_id"],
        "dataset_version": dataset_manifest["dataset_version"],
        "dataset_manifest_ref": "provenance/datasets/disease_dataset1_candidate_v1.json",
        "training_run_id": run_id,
        "training_config_ref": config_reference,
        "run_manifest_ref": f"${{AGRISENSE_DISEASE_REPORT_ROOT}}/runs/{run_id}/run_manifest.json",
        "evaluation_report_ref": evaluation_reference,
        "run_manifest_schema_version": run_manifest["run_schema_version"],
    })
    write_json(candidate_path.with_suffix(".metadata.json"), metadata)

    model_root = Path(os.getenv("AGRISENSE_DISEASE_MODEL_ROOT") or str(AI_SERVICE_ROOT / "models")).expanduser()
    if not model_root.is_absolute():
        model_root = AI_SERVICE_ROOT / model_root
    candidate_record = create_model_candidate(
        model_id=f"efficientnetb4-dataset1-head-{run_id}",
        model_name="EfficientNetB4 Dataset1 head-only research candidate",
        model_version=run_id,
        task="disease_detection",
        artifact_path=candidate_path,
        artifact_root=model_root,
        dataset_id=dataset_manifest["dataset_id"],
        dataset_version=dataset_manifest["dataset_version"],
        training_run_id=run_id,
        feature_schema_version="plantvillage-class-map-v1",
        training_config_ref=config_reference,
        evaluation_report_ref=evaluation_reference,
        framework="TensorFlow / tf-keras",
        runtime_version=tf.__version__,
        metadata={
            "candidate_status": "research_candidate_not_for_automatic_deployment",
            "artifact_root_env": "AGRISENSE_DISEASE_MODEL_ROOT",
        },
    )
    registry_path = Path(os.getenv("AGRISENSE_MODEL_REGISTRY_PATH") or str(AI_SERVICE_ROOT / "provenance" / "model_registry.json")).expanduser()
    if not registry_path.is_absolute():
        registry_path = AI_SERVICE_ROOT / registry_path
    registry = json.loads(registry_path.read_text(encoding="utf-8")) if registry_path.exists() else []
    if not isinstance(registry, list):
        raise ValueError("The configured model registry must be a JSON list.")
    registry = [item for item in registry if item.get("model_id") != candidate_record["model_id"]]
    registry.append(candidate_record)
    write_provenance_json(registry_path, registry)
    LOGGER.info("Saved isolated EfficientNet-B4 candidate to %s", candidate_path)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET)
    parser.add_argument("--output-dir", type=Path, default=REPORT_ROOT)
    parser.add_argument("--candidate", type=Path, default=CANDIDATE_CHECKPOINT)
    parser.add_argument("--mode", choices=("inspect", "baseline", "train-head"), required=True)
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--epochs", type=int, default=20)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    if not args.dataset.is_dir():
        parser.error(
            "Disease image source directory is missing. Mount/provide the private dataset and set "
            "AGRISENSE_DISEASE_DATASET_ROOT or pass --dataset. No download is attempted."
        )

    if args.mode == "inspect":
        prepare_dataset(args.dataset, args.output_dir, args.seed)
        return
    rows = read_split_manifest(args.output_dir / "split_manifest.jsonl")
    if args.mode == "baseline":
        evaluate_existing(args.dataset, args.output_dir, rows, args.batch_size)
    else:
        train_head(
            args.dataset,
            args.output_dir,
            rows,
            args.seed,
            args.batch_size,
            args.epochs,
            args.candidate,
        )


if __name__ == "__main__":
    main()
