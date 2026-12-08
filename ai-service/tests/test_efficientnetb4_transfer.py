import numpy as np

from src.disease_detection.datasets.plantvillage_loader import CLASS_NAMES_LIST
from src.disease_detection.training.efficientnetb4_transfer import (
    canonical_class,
    evaluate_existing_dataset_scope,
)


def test_dataset_alias_maps_only_to_verified_catalog_class():
    assert canonical_class("Tomato__Tomato_YellowLeaf__Curl_Virus") == (
        "Tomato___Tomato_Yellow_Leaf_Curl_Virus"
    )


def test_original_prediction_outside_dataset_scope_counts_as_incorrect():
    rows = [
        {"class_name": "Apple___Apple_scab", "split": "test"},
        {"class_name": "Apple___healthy", "split": "test"},
    ]
    probabilities = np.zeros((2, len(CLASS_NAMES_LIST)), dtype=np.float32)
    probabilities[0, CLASS_NAMES_LIST.index("Apple___Apple_scab")] = 0.9
    probabilities[1, CLASS_NAMES_LIST.index("Tomato___healthy")] = 0.9

    metrics = evaluate_existing_dataset_scope(
        probabilities,
        np.asarray(
            [
                CLASS_NAMES_LIST.index("Apple___Apple_scab"),
                CLASS_NAMES_LIST.index("Apple___healthy"),
            ]
        ),
        rows,
        "test",
        ["Apple___Apple_scab", "Apple___healthy"],
    )

    assert metrics["accuracy"] == 0.5
    assert metrics["unsupported_class_predictions"] == 1
    assert metrics["confusion_matrix_with_unsupported_column"][1][-1] == 1


def test_original_canonical_output_maps_to_aliased_dataset_folder():
    alias = "Tomato__Tomato_YellowLeaf__Curl_Virus"
    canonical = canonical_class(alias)
    rows = [{"class_name": alias, "split": "test"}]
    probabilities = np.zeros((1, len(CLASS_NAMES_LIST)), dtype=np.float32)
    probabilities[0, CLASS_NAMES_LIST.index(canonical)] = 1.0

    metrics = evaluate_existing_dataset_scope(
        probabilities,
        np.asarray([CLASS_NAMES_LIST.index(canonical)]),
        rows,
        "test",
        [alias],
    )

    assert metrics["accuracy"] == 1.0
    assert metrics["unsupported_class_predictions"] == 0
