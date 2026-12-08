"""Download and detect formats for the 4 Google Drive datasets + India District Crop Dataset."""
from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import gdown
import requests

ROOT = Path("ai-service/AgriSense_Crop_Intelligence/datasets")
DRIVE_DIR = ROOT / "raw" / "drive"
EXT_DIR = ROOT / "external"
DRIVE_DIR.mkdir(parents=True, exist_ok=True)
EXT_DIR.mkdir(parents=True, exist_ok=True)

DRIVE_FILES = {
    "dataset1_agriculture_yield": "1qIqGEduuzm--sSh3BZ8dmb4vbqgA6byf",
    "dataset2_crop_yield": "1mX_TwvfYlz_R-IK9MBmrLOOmBNMEYWKV",
    "dataset3_fertilizer_prediction": "1sNJde7l-VyObBRFle2sQD9zfZeVLtyjq",
    "dataset4_irrigation_prediction": "1SdDhK_WSMzlCXihaWeF5SuNdanT2mnwv",
}


def detect_and_extract(raw_path: Path, name: str) -> dict:
    head = raw_path.read_bytes()[:16]
    if zipfile.is_zipfile(raw_path):
        extract_dir = DRIVE_DIR / f"{name}_extracted"
        extract_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(raw_path, "r") as zf:
            members = zf.namelist()
            zf.extractall(extract_dir)
        return {"format": "zip", "members": members, "extracted_to": str(extract_dir)}
    if head.startswith(b"\xd0\xcf\x11\xe0") or head.startswith(b"PK\x03\x04"):
        xlsx_path = raw_path.with_suffix(".xlsx")
        raw_path.replace(xlsx_path)
        return {"format": "excel", "path": str(xlsx_path)}
    csv_path = raw_path.with_suffix(".csv")
    raw_path.replace(csv_path)
    return {"format": "csv_or_text", "path": str(csv_path)}


results = {"drive": {}, "external": {}}

for name, fid in DRIVE_FILES.items():
    tmp_path = DRIVE_DIR / f"{name}.bin"
    try:
        out = gdown.download(id=fid, output=str(tmp_path), quiet=True)
        if not out or not Path(out).exists():
            results["drive"][name] = {"status": "failed", "file_id": fid, "error": "gdown returned None"}
            continue
        p = Path(out)
        size = p.stat().st_size
        meta = detect_and_extract(p, name)
        results["drive"][name] = {"status": "ok", "file_id": fid, "size_bytes": size, **meta}
    except Exception as exc:
        results["drive"][name] = {"status": "failed", "file_id": fid, "error": repr(exc)}

# Public Dataset 1: India District Crop Dataset GitHub API tree + download
try:
    tree_resp = requests.get(
        "https://api.github.com/repos/priyanshupriyank04/india-district-crop-dataset/git/trees/main?recursive=1",
        timeout=30,
    )
    if tree_resp.status_code != 200:
        tree_resp = requests.get(
            "https://api.github.com/repos/priyanshupriyank04/india-district-crop-dataset/git/trees/master?recursive=1",
            timeout=30,
        )
    tree_resp.raise_for_status()
    tree = tree_resp.json().get("tree", [])
    india_dir = EXT_DIR / "india_district_crop_dataset"
    india_dir.mkdir(parents=True, exist_ok=True)
    downloaded_files = []
    for item in tree:
        if item.get("type") == "blob":
            rel = item["path"]
            if rel.lower().endswith((".csv", ".json", ".md", ".txt", ".parquet")):
                raw_url = f"https://raw.githubusercontent.com/priyanshupriyank04/india-district-crop-dataset/main/{rel}"
                r = requests.get(raw_url, timeout=60)
                if r.status_code != 200:
                    raw_url = f"https://raw.githubusercontent.com/priyanshupriyank04/india-district-crop-dataset/master/{rel}"
                    r = requests.get(raw_url, timeout=60)
                r.raise_for_status()
                dest = india_dir / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(r.content)
                downloaded_files.append({"path": rel, "bytes": len(r.content)})
    results["external"]["india_district_crop_dataset"] = {"status": "ok", "files": downloaded_files}
except Exception as exc:
    results["external"]["india_district_crop_dataset"] = {"status": "failed", "error": repr(exc)}

# Public Dataset 2: Kaggle Crop_recommendation.csv public mirror search (verify exact 2200 rows x 8 cols)
kaggle_mirrors = [
    "https://raw.githubusercontent.com/atharvaingle/Crop-Recommendation-Dataset/master/Crop_recommendation.csv",
    "https://raw.githubusercontent.com/Gladiator07/Harvestify/master/Data-processed/crop_recommendation.csv",
]
kaggle_ok = False
for url in kaggle_mirrors:
    try:
        r = requests.get(url, timeout=30)
        if r.status_code == 200 and "N,P,K,temperature,humidity,ph,rainfall,label" in r.text[:200]:
            dest = EXT_DIR / "Crop_recommendation.csv"
            dest.write_bytes(r.content)
            results["external"]["kaggle_crop_recommendation"] = {
                "status": "ok",
                "source_url": url,
                "bytes": len(r.content),
            }
            kaggle_ok = True
            break
    except Exception:
        pass
if not kaggle_ok:
    results["external"]["kaggle_crop_recommendation"] = {
        "status": "unavailable_without_kaggle_auth",
        "note": "Tested public mirrors failed; requires Kaggle API credentials or manual CSV.",
    }

out_manifest = ROOT / "raw" / "download_manifest.json"
out_manifest.write_text(json.dumps(results, indent=2), encoding="utf-8")
print(json.dumps(results, indent=2))
