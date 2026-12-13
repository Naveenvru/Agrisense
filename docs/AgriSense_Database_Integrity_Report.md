# AgriSense — Database Integrity & Recovery Audit Report

**Audit Timestamp:** 2026-12-13 17:00 IST (2026-12-13T11:30:00Z)  
**Live Stores Audited Read-Only:** PostgreSQL 16 + PostGIS 3.4 (`agrisense_db`), MongoDB 7 (`agrisense_mongo`), ChromaDB (`/app/chroma_db`)

---

## 1. PostgreSQL (`agrisense_db`) Integrity

- **Applied Schema Migrations (Live `agrisense-postgres`):** `27` rows in `agrisense_schema_migrations` (`01_extensions.sql` through `28_farmer_document_intelligence.sql`, excluding unused numbers `24`–`26`).
- **Pending Reconciled Migration (Verified in Isolated Stack `agrisense_v2_test` Only):** `29_twilio_whatsapp_notifications.sql` (`users.is_phone_verified`, `users.phone_verified_at`, `notification_preferences.preferred_channel`, `phone_verification_code_hash`, `phone_verification_expires_at`, `phone_verification_target`). Not applied to live `agrisense-postgres` pending approval.
- **Foreign Keys & Sequences:** `ALL_FOREIGN_KEYS_VALID` and `ALL_SEQUENCES_OK`.
- **Total Public Tables:** `58` (`34` populated, `24` empty).

### 1.1 Populated Tables (`34`)

| Table Name | Verified Row Count |
|---|---:|
| `spatial_ref_sys` | 8,500 |
| `notification_jobs` | 195 |
| `crop_recommendation_items` | 60 |
| `calendar_events` | 50 |
| `agrisense_schema_migrations` | 27 |
| `notification_attempts` | 24 |
| `users` | 21 |
| `weather_history` | 21 |
| `market_price_history` | 18 |
| `user_settings` | 18 |
| `notification_preferences` | 17 |
| `farmer_profiles` | 16 |
| `crop_agronomic_profiles` | 15 |
| `crops` | 15 |
| `farmer_land_parcels` | 14 |
| `marketplace_listings` | 11 |
| `farmer_crops` | 10 |
| `marketplace_order_history` | 10 |
| `crop_calendar_templates` | 9 |
| `decision_traces` | 9 |
| `disease_treatments` | 8 |
| `notification_consents` | 8 |
| `administrative_boundaries` | 7 |
| `calendar_revisions` | 7 |
| `generated_reports` | 7 |
| `marketplace_order_items` | 5 |
| `marketplace_orders` | 5 |
| `crop_recommendation_runs` | 4 |
| `diseases` | 4 |
| `marketplace_payments` | 4 |
| `marketplace_reviews` | 4 |
| `weather_locations` | 4 |
| `marketplace_carts` | 1 |
| `marketplace_inventory_reservations` | 1 |

### 1.2 Empty Tables (`24` tables, 0 rows)
`ai_predictions`, `calendar_update_requests`, `chat_history`, `crop_cycle_outcomes`, `crop_recommendation_feedback`, `disease_logs`, `district_climate_normals`, `district_crop_history_priors`, `farmer_crop_conditions`, `farmer_documents`, `farmer_soil_tests`, `files`, `knowledge_documents`, `legacy_crop_recommendations_archive`, `marketplace_cart_items`, `marketplace_deliveries`, `marketplace_images`, `marketplace_inventory_adjustments`, `marketplace_transactions`, `parcel_feature_records`, `parcel_soil_cache`, `prediction_explanations`, `satellite_processing_jobs`, `satellite_vegetation_observations`

### 1.3 PostGIS Geometry Audit
- Spatial columns: `administrative_boundaries.boundary_geom` (`7` rows), `farmer_land_parcels.boundary_geom` (`14` rows).
- Parcel polygon check on `farmer_land_parcels`: total `14`, non-null `boundary_geom` = `0`, valid `ST_IsValid(boundary_geom)` = `0`. (`spatial_ref_sys` = `8,500` SRIDs).

### 1.4 Farmer Profiles (`16` rows)

| Profile ID | User ID | Email | District | State |
|---|---|---|---|---|
| `1` | `2` | `nm800096@gmail.com` | `Default` | `Default` |
| `2` | `3` | `ravi@agrisense.test` | `Pune` | `Maharashtra` |
| `3` | `6` | `test_1782323316415@agrisense.test` | `Pune` | `Maharashtra` |
| `4` | `7` | `naveen@test.com` | `Bengaluru Rural` | `Karnataka` |
| `5` | `10` | `farmer_1788815015217@agrisense.com` | `Hassan` | `Karnataka` |
| `6` | `11` | `farmer_1788815048131@agrisense.com` | `Hassan` | `Karnataka` |
| `7` | `12` | `rn617823@gmail.com` | `Default` | `Default` |
| `8` | `8` | `navi@agrisense.test` | `(empty)` | `(empty)` |
| `9` | `13` | `naveenmc232005v@gmail.com` | `(empty)` | `(empty)` |
| `10` | `14` | `navi90974@gmail.com` | `Default` | `Default` |
| `11` | `15` | `farmer@agrisense.io` | `Pune` | `Maharashtra` |
| `12` | `16` | `suresh.farmer@agrisense.io` | `Nashik` | `Maharashtra` |
| `13` | `17` | `buyer@agrisense.io` | `(empty)` | `(empty)` |
| `14` | `20` | `demo.farmer@agrisense.test` | `Kolar` | `Karnataka` |
| `15` | `21` | `demo.buyer@agrisense.test` | `(empty)` | `(empty)` |
| `16` | `1` | `offline.verify@agrisense.test` | `Default` | `Default` |

---

## 2. MongoDB (`agrisense_mongo`) Integrity

- **Collections:** `34` total (`6` populated, `28` intentionally empty)
- **Total Documents:** **`5,283`**

### 2.1 Populated Collections (`6`)

| Collection | Documents | Indexes | Provenance / Notes |
|---|---:|---:|---|
| `geoboundary_cache` | 1 | 5 | GeoBoundary administrative polygon cache |
| `market_prices_v2` | 4,007 | 11 | GODL-India Quintal (3,488), MSAMB Quintal (256), data_gov_in_agmarknet Unknown (246) & Quintal (17) |
| `market_raw` | 263 | 7 | Restored raw AGMARKNET/mandi payload archive |
| `market_trends` | 816 | 5 | Derived daily historical observations (rising: 377, falling: 252, stable: 187; 0 dup keys) |
| `weather_forecast` | 163 | 5 | Cached regional forecast snapshots |
| `weather_history` | 33 | 5 | Application-collected regional weather history |

### 2.2 Market Prices Unit & Provenance Breakdown (`4,007` docs)

| Source (`market_prices_v2.source`) | Unit | Documents | Notes |
|---|---|---:|---|
| `Karnataka State Agricultural Marketing Board / AGMARKNET (GODL-India)` | `Quintal` | 3,488 | Restored historical dataset |
| `Maharashtra State Agricultural Marketing Board (MSAMB) / AGMARKNET` | `Quintal` | 256 | Restored historical dataset |
| `data_gov_in_agmarknet` | `Unknown` | 246 | External API omitted `unit` / `price_unit`; preserved honestly as `'Unknown'` |
| `data_gov_in_agmarknet` | `Quintal` | 17 | Verified official API docs with Quintal unit |

### 2.3 Derived `market_trends` Breakdown (`816` docs)
- Directions: **`rising: 377`**, **`falling: 252`**, **`stable: 187`** (`0` duplicate compound keys).
- Sources: **`784`** `Karnataka State Agricultural Marketing Board / AGMARKNET (GODL-India) (historical observation)`, **`32`** `Maharashtra State Agricultural Marketing Board (MSAMB) / AGMARKNET (historical observation)`.

### 2.4 Intentionally Empty Collections (`28`)

| Collection | Docs | Indexes | Status |
|---|---:|---:|---|
| `crop_events` | 0 | 9 | Intentionally empty (untriggered / lacks verified external dataset) |
| `demand_analytics` | 0 | 8 | Intentionally empty (untriggered / lacks verified external dataset) |
| `demand_history` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |
| `demand_intelligence` | 0 | 5 | Intentionally empty (untriggered / lacks verified external dataset) |
| `farmer_crop_conditions` | 0 | 7 | Intentionally empty (untriggered / lacks verified external dataset) |
| `harvest_analytics` | 0 | 6 | Intentionally empty (untriggered / lacks verified external dataset) |
| `harvest_history` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |
| `harvest_intelligence` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |
| `market_arrivals` | 0 | 7 | Intentionally empty (untriggered / lacks verified external dataset) |
| `market_cache` | 0 | 3 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_commodities` | 0 | 2 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_crop_varieties` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_districts` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_fertilizers` | 0 | 2 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_irrigation_types` | 0 | 2 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_mandis` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_pesticides` | 0 | 2 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_seasons` | 0 | 2 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_soil_types` | 0 | 2 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_states` | 0 | 2 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_taluks` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |
| `master_villages` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |
| `supply_analytics` | 0 | 8 | Intentionally empty (untriggered / lacks verified external dataset) |
| `supply_history` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |
| `supply_intelligence` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |
| `yield_analytics` | 0 | 8 | Intentionally empty (untriggered / lacks verified external dataset) |
| `yield_history` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |
| `yield_intelligence` | 0 | 4 | Intentionally empty (untriggered / lacks verified external dataset) |

---

## 3. ChromaDB (`agrisense-ai-service:/app/chroma_db`) Integrity

- **Collections:** **`5`** | **Total Records:** **`150`**

| Collection Name | Records |
|---|---:|
| `agrisense_bge_m3_v1` | 34 |
| `agrisense_bge_m3_v2` | 34 |
| `agricultural_advisories` | 10 |
| `agrisense_bge_fallback_v1` | 36 |
| `agrisense_bge_m3_v3` | 36 |
