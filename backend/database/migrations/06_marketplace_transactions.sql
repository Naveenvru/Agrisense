ALTER TYPE listing_status ADD VALUE IF NOT EXISTS 'inactive';

CREATE TABLE marketplace_carts (
    id BIGSERIAL PRIMARY KEY,
    customer_id BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE marketplace_cart_items (
    id BIGSERIAL PRIMARY KEY,
    cart_id BIGINT NOT NULL REFERENCES marketplace_carts(id) ON DELETE CASCADE,
    listing_id BIGINT NOT NULL REFERENCES marketplace_listings(id) ON DELETE CASCADE,
    quantity NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
    UNIQUE (cart_id, listing_id)
);

ALTER TABLE marketplace_listings
    ADD COLUMN IF NOT EXISTS variety VARCHAR(255),
    ADD COLUMN IF NOT EXISTS harvest_date DATE,
    ADD COLUMN IF NOT EXISTS quality_grade VARCHAR(100),
    ADD COLUMN IF NOT EXISTS minimum_order_quantity NUMERIC(12,2) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS reserved_quantity NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS sold_quantity NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS delivery_available BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS locality VARCHAR(160);

CREATE TABLE marketplace_orders (
    id BIGSERIAL PRIMARY KEY,
    order_number VARCHAR(32) NOT NULL UNIQUE,
    customer_id BIGINT NOT NULL REFERENCES users(id),
    farmer_profile_id BIGINT NOT NULL REFERENCES farmer_profiles(id),
    status VARCHAR(40) NOT NULL DEFAULT 'PENDING_FARMER_CONFIRMATION',
    payment_status VARCHAR(30) NOT NULL DEFAULT 'UNPAID',
    fulfilment_method VARCHAR(20) NOT NULL,
    delivery_address JSONB,
    subtotal NUMERIC(14,2) NOT NULL CHECK (subtotal >= 0),
    idempotency_key VARCHAR(100) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE marketplace_order_items (
    id BIGSERIAL PRIMARY KEY,
    order_id BIGINT NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
    listing_id BIGINT REFERENCES marketplace_listings(id) ON DELETE SET NULL,
    product_name VARCHAR(255) NOT NULL,
    variety VARCHAR(255),
    unit VARCHAR(50) NOT NULL,
    quantity NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
    line_total NUMERIC(14,2) NOT NULL CHECK (line_total >= 0)
);

CREATE TABLE marketplace_inventory_reservations (
    id BIGSERIAL PRIMARY KEY,
    listing_id BIGINT NOT NULL REFERENCES marketplace_listings(id),
    order_id BIGINT NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
    quantity NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    released_at TIMESTAMPTZ
);

CREATE TABLE marketplace_order_history (
    id BIGSERIAL PRIMARY KEY,
    order_id BIGINT NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
    from_status VARCHAR(40),
    to_status VARCHAR(40) NOT NULL,
    changed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_marketplace_listings_discovery
    ON marketplace_listings (status, crop_id, locality);
CREATE INDEX idx_marketplace_orders_customer ON marketplace_orders (customer_id, created_at DESC);
CREATE INDEX idx_marketplace_orders_farmer ON marketplace_orders (farmer_profile_id, created_at DESC);
CREATE INDEX idx_marketplace_reservations_order ON marketplace_inventory_reservations (order_id);

CREATE TABLE marketplace_inventory_adjustments (
    id BIGSERIAL PRIMARY KEY,
    listing_id BIGINT NOT NULL REFERENCES marketplace_listings(id) ON DELETE CASCADE,
    quantity_delta NUMERIC(12,2) NOT NULL CHECK (quantity_delta <> 0),
    reason VARCHAR(40) NOT NULL,
    changed_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_marketplace_inventory_adjustments_listing
    ON marketplace_inventory_adjustments (listing_id, created_at DESC);
