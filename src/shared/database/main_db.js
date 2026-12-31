require('dotenv').config();

const crypto = require('crypto');
const { Pool } = require('pg');

const DB_HOST = process.env.DB_HOST || 'localhost';
const DB_PORT = process.env.DB_PORT || 5432;
const DB_NAME = process.env.DB_NAME || 'karcenter';
const DB_USER = process.env.DB_USER || 'postgres';
const DB_PASSWORD = process.env.DB_PASSWORD || 'postgres';

const pool = new Pool({
    host: DB_HOST,
    port: DB_PORT,
    database: DB_NAME,
    user: DB_USER,
    password: DB_PASSWORD,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
});

pool.on('connect', () => {
    console.log('✅ [DB] PostgreSQL connected');
});

pool.on('error', (err) => {
    console.error('❌ [DB] PostgreSQL connection error:', err.message);
});

// ---------------------------------------------------------------------------
// Schema. Every statement is idempotent (IF NOT EXISTS / ADD COLUMN IF NOT
// EXISTS) so the same file bootstraps a fresh database and upgrades an older
// one. Columns that older deployments created through ALTER TABLE are listed
// first so the CREATE TABLE below and the migrations never diverge.
// ---------------------------------------------------------------------------
const createTablesSQL = `
    CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        phone_number VARCHAR(64) UNIQUE NOT NULL,
        tier VARCHAR(20) DEFAULT 'ASSOCIATE',
        language VARCHAR(5) DEFAULT 'fr',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_tier_limits (
        id SERIAL PRIMARY KEY,
        tier VARCHAR(20) UNIQUE NOT NULL,
        max_stock INTEGER,
        max_check_week INTEGER,
        max_alert_slots INTEGER,
        alert_delay_minutes INTEGER,
        max_post_day INTEGER,
        groupe_dynamic BOOLEAN DEFAULT FALSE,
        demande_history_days INTEGER,
        details_scope VARCHAR(20) DEFAULT 'own',
        -- Strategy "hub": how late a tier sees a demand, how many of its
        -- cars the hub promotes, how many publication groups it may select.
        demand_delay_minutes INTEGER,
        hub_cars INTEGER,
        max_groups INTEGER DEFAULT 5
    );


    CREATE TABLE IF NOT EXISTS user_usage (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        check_count INTEGER DEFAULT 0,
        check_week_start DATE DEFAULT CURRENT_DATE,
        post_count INTEGER DEFAULT 0,
        post_day DATE DEFAULT CURRENT_DATE,
        UNIQUE(user_id)
    );

    CREATE TABLE IF NOT EXISTS alerts_v2 (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        make TEXT,
        model TEXT,
        is_active BOOLEAN DEFAULT TRUE,
        delay_minutes INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS alert_deliveries (
        id SERIAL PRIMARY KEY,
        alert_id INTEGER NOT NULL REFERENCES alerts_v2(id) ON DELETE CASCADE,
        car_id INTEGER,
        delivered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        car_make TEXT,
        car_model TEXT
    );

    CREATE TABLE IF NOT EXISTS whatsapp_groups (
        id TEXT PRIMARY KEY,
        subject TEXT NOT NULL,
        participants_count INTEGER DEFAULT 0,
        last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS cars (
        id SERIAL PRIMARY KEY,
        type VARCHAR(10) NOT NULL,
        model TEXT NOT NULL,
        year VARCHAR(10),
        price INTEGER,
        price_text TEXT NOT NULL,
        city TEXT,
        characteristics TEXT,
        condition TEXT,
        user_id INTEGER,
        sender_jid TEXT,
        lead_status VARCHAR(20) DEFAULT 'NEW',
        is_sold BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_selected_groups (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        group_id TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS raw_messages (
        id SERIAL PRIMARY KEY,
        whatsapp_msg_id TEXT NOT NULL,
        sender TEXT NOT NULL,
        time TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        group_id TEXT,
        text_content TEXT NOT NULL,
        media_ids TEXT,
        text_hash TEXT,
        processed BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS media_assets (
        id SERIAL PRIMARY KEY,
        file_path TEXT NOT NULL,
        file_type TEXT NOT NULL,
        sender TEXT,
        group_id TEXT,
        timestamp INTEGER,
        whatsapp_msg_id TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS inventories (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS inventory_items (
        id SERIAL PRIMARY KEY,
        inventory_id INTEGER NOT NULL,
        car_id INTEGER NOT NULL,
        FOREIGN KEY (inventory_id) REFERENCES inventories(id) ON DELETE CASCADE,
        FOREIGN KEY (car_id) REFERENCES cars(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wanted_cars (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        model TEXT NOT NULL,
        min_year INTEGER,
        max_year INTEGER,
        max_price INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS alerts (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        car_id INTEGER NOT NULL,
        alert_type TEXT NOT NULL,
        message TEXT NOT NULL,
        read_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (car_id) REFERENCES cars(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS feedback (
        id SERIAL PRIMARY KEY,
        user_id INTEGER,
        subject TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS message_queue (
        id SERIAL PRIMARY KEY,
        message_id TEXT NOT NULL,
        jid TEXT NOT NULL,
        content TEXT NOT NULL,
        media_path TEXT,
        media_type TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        attempts INTEGER DEFAULT 0,
        error_message TEXT
    );

    CREATE TABLE IF NOT EXISTS authentication (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    -- Multi-tenant: which Kars account received a message / owns a listing.
    CREATE TABLE IF NOT EXISTS user_groups (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        group_id TEXT NOT NULL REFERENCES whatsapp_groups(id) ON DELETE CASCADE,
        session_jid TEXT,
        last_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, group_id)
    );

    -- Per-user pipeline state of a listing (the global cars.lead_status let
    -- one user mark another user's lead as IGNORED).
    CREATE TABLE IF NOT EXISTS car_leads (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        car_id INTEGER NOT NULL REFERENCES cars(id) ON DELETE CASCADE,
        status VARCHAR(20) NOT NULL DEFAULT 'NEW',
        notes TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (user_id, car_id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type VARCHAR(30) NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        car_id INTEGER REFERENCES cars(id) ON DELETE SET NULL,
        post_id INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        read_at TIMESTAMP
    );

    -- Central platform: what a user asks the platform to relay to others.
    CREATE TABLE IF NOT EXISTS platform_posts (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type VARCHAR(20) NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        make TEXT,
        model TEXT,
        min_year INTEGER,
        max_year INTEGER,
        budget_min INTEGER,
        budget_max INTEGER,
        city TEXT,
        car_id INTEGER REFERENCES cars(id) ON DELETE SET NULL,
        contact_pref VARCHAR(20) DEFAULT 'IN_APP',
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expires_at TIMESTAMP,
        CHECK (type IN ('DEMAND', 'PROMOTION'))
    );
    CREATE INDEX IF NOT EXISTS idx_platform_posts_feed ON platform_posts (status, type, created_at DESC);

    -- Listings the platform proposes to a demand, and promotions matched by
    -- a demand. Never computed client-side: the pool is the platform's.
    CREATE TABLE IF NOT EXISTS platform_matches (
        post_id INTEGER NOT NULL REFERENCES platform_posts(id) ON DELETE CASCADE,
        car_id INTEGER NOT NULL REFERENCES cars(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (post_id, car_id)
    );

    -- A user answering a post (demand or promotion).
    CREATE TABLE IF NOT EXISTS platform_interests (
        id SERIAL PRIMARY KEY,
        post_id INTEGER NOT NULL REFERENCES platform_posts(id) ON DELETE CASCADE,
        owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        car_id INTEGER REFERENCES cars(id) ON DELETE SET NULL,
        message TEXT,
        phone TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (post_id, user_id)
    );

    -- Outbound WhatsApp traffic, throttled per target: a dispatcher sends
    -- what is due, never a request handler.
    CREATE TABLE IF NOT EXISTS outbound_queue (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        session_jid TEXT NOT NULL,
        jid TEXT NOT NULL,
        text TEXT NOT NULL,
        media_path TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        not_before TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_outbound_due ON outbound_queue (status, not_before);

    CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_cars_type ON cars(type);
    CREATE INDEX IF NOT EXISTS idx_cars_is_sold ON cars(is_sold);
    CREATE INDEX IF NOT EXISTS idx_cars_user ON cars(user_id);
    CREATE INDEX IF NOT EXISTS idx_raw_messages_processed ON raw_messages(processed);
    CREATE INDEX IF NOT EXISTS idx_raw_messages_text ON raw_messages(text_content);
    CREATE INDEX IF NOT EXISTS idx_raw_messages_text_hash ON raw_messages(text_hash);

    -- Everything the hub shows: one row per real, dated event. Never
    -- fabricated, never older than the retention window.
    CREATE TABLE IF NOT EXISTS activity_events (
        id BIGSERIAL PRIMARY KEY,
        type VARCHAR(40) NOT NULL,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        actor_name TEXT,
        car_id INTEGER REFERENCES cars(id) ON DELETE CASCADE,
        post_id INTEGER REFERENCES platform_posts(id) ON DELETE CASCADE,
        scope VARCHAR(10) NOT NULL DEFAULT 'personal',
        payload JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_activity_scope_created ON activity_events (scope, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_user_created ON activity_events (user_id, created_at DESC);

    -- Declared sales: the only base of the commission and of the trial bonus.
    CREATE TABLE IF NOT EXISTS sales_ledger (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        car_id INTEGER NOT NULL REFERENCES cars(id) ON DELETE CASCADE,
        sale_price INTEGER,
        margin_amount INTEGER,
        commission_rate NUMERIC(5,4) NOT NULL,
        commission_amount INTEGER,
        bonus_days INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (car_id)
    );

    CREATE TABLE IF NOT EXISTS reviews (
        id SERIAL PRIMARY KEY,
        post_id INTEGER NOT NULL REFERENCES platform_posts(id) ON DELETE CASCADE,
        from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        to_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
        comment TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (post_id, from_user)
    );

    -- Which member saw which promoted car (fair rotation, never twice in 7 days).
    CREATE TABLE IF NOT EXISTS hub_promotions (
        id SERIAL PRIMARY KEY,
        car_id INTEGER NOT NULL REFERENCES cars(id) ON DELETE CASCADE,
        owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        shown_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        channel VARCHAR(10) NOT NULL DEFAULT 'feed',
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (car_id, shown_user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_hub_promotions_owner ON hub_promotions (owner_user_id, created_at DESC);

    -- Market quotes: median of recent active listings per model / year / city.
    CREATE TABLE IF NOT EXISTS market_quotes (
        id SERIAL PRIMARY KEY,
        brand TEXT NOT NULL,
        model TEXT NOT NULL,
        year TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        sample_count INTEGER NOT NULL DEFAULT 0,
        price_low INTEGER,
        price_median INTEGER,
        price_high INTEGER,
        computed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (brand, model, year, city)
    );
`;

// Each migration runs once, tracked in schema_migrations. Written so that a
// half-applied state on an older deployment (columns added by hand) is fine.
const MIGRATIONS = [
    {
        name: '2026_01_users_accounts',
        sql: `
            -- Accounts created with an email carry a placeholder in the legacy
            -- phone column: it must fit.
            ALTER TABLE users ALTER COLUMN phone_number TYPE VARCHAR(64);
            ALTER TABLE users ADD COLUMN IF NOT EXISTS identifier TEXT;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name TEXT;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS wa_jid TEXT;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS wa_status VARCHAR(20) NOT NULL DEFAULT 'NOT_LINKED';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS wa_last_seen TIMESTAMP;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS wa_linked_at TIMESTAMP;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS wa_pairing_code TEXT;
            -- Epoch milliseconds: a timestamp without zone is read back in the
            -- server's zone by some drivers, which would mis-date the expiry.
            ALTER TABLE users ADD COLUMN IF NOT EXISTS wa_pairing_expires_ms BIGINT;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS wa_qr TEXT;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS share_consent BOOLEAN NOT NULL DEFAULT FALSE;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS is_visitor BOOLEAN NOT NULL DEFAULT FALSE;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP;
            CREATE UNIQUE INDEX IF NOT EXISTS users_identifier_uidx ON users (identifier) WHERE identifier IS NOT NULL;
            CREATE UNIQUE INDEX IF NOT EXISTS users_wa_jid_uidx ON users (wa_jid) WHERE wa_jid IS NOT NULL;
        `,
    },
    {
        name: '2026_01_raw_messages_owner',
        sql: `
            -- No foreign key: rows of accounts deleted later must not block the
            -- upgrade (legacy rows get owner 0, which no user matches).
            ALTER TABLE raw_messages ADD COLUMN IF NOT EXISTS source_user_id INTEGER;
            ALTER TABLE raw_messages DROP CONSTRAINT IF EXISTS raw_messages_source_user_id_fkey;
            ALTER TABLE raw_messages ADD COLUMN IF NOT EXISTS session_jid TEXT;
            ALTER TABLE raw_messages ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT FALSE;
            ALTER TABLE raw_messages ADD COLUMN IF NOT EXISTS push_name TEXT;
            ALTER TABLE raw_messages ALTER COLUMN group_id TYPE TEXT;
            UPDATE raw_messages SET source_user_id = 0 WHERE source_user_id IS NULL;
            ALTER TABLE raw_messages ALTER COLUMN source_user_id SET DEFAULT 0;
            ALTER TABLE raw_messages ALTER COLUMN source_user_id SET NOT NULL;
            ALTER TABLE raw_messages DROP CONSTRAINT IF EXISTS raw_messages_whatsapp_msg_id_key;
            CREATE UNIQUE INDEX IF NOT EXISTS raw_messages_msg_owner_uidx ON raw_messages (whatsapp_msg_id, source_user_id);
            CREATE INDEX IF NOT EXISTS idx_raw_messages_owner_unprocessed ON raw_messages (source_user_id, processed, timestamp);
        `,
    },
    {
        name: '2026_01_cars_provenance',
        sql: `
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS source_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS group_id TEXT;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS raw_message_ids JSONB NOT NULL DEFAULT '[]';
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS media_ids JSONB NOT NULL DEFAULT '[]';
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS commission TEXT;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS is_direct BOOLEAN NOT NULL DEFAULT FALSE;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS brand TEXT;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS phone TEXT;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS content_hash TEXT;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
            CREATE INDEX IF NOT EXISTS idx_cars_source_created ON cars (source_user_id, created_at DESC);
            -- One row per (owner, content): concurrent extractions and double
            -- submissions collapse instead of duplicating the listing.
            CREATE UNIQUE INDEX IF NOT EXISTS cars_content_owner_uidx ON cars (content_hash, source_user_id);
            DROP INDEX IF EXISTS idx_cars_content_owner;
            CREATE INDEX IF NOT EXISTS idx_cars_brand ON cars (brand);
            CREATE INDEX IF NOT EXISTS idx_cars_price ON cars (price);
        `,
    },
    {
        name: '2026_01_media_owner',
        sql: `
            ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
            ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS session_jid TEXT;
            CREATE INDEX IF NOT EXISTS idx_media_msg ON media_assets (whatsapp_msg_id);
        `,
    },
    {
        name: '2026_01_wanted_active',
        sql: `
            ALTER TABLE wanted_cars ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
            ALTER TABLE wanted_cars ADD COLUMN IF NOT EXISTS make TEXT;
            ALTER TABLE wanted_cars ADD COLUMN IF NOT EXISTS max_price INTEGER;
            CREATE INDEX IF NOT EXISTS idx_wanted_user ON wanted_cars (user_id, is_active);
        `,
    },
    {
        name: '2026_01_alerts_read',
        sql: `
            ALTER TABLE alerts ADD COLUMN IF NOT EXISTS read_at TIMESTAMP;
        `,
    },
    {
        name: '2026_02_hub_vision',
        sql: `
            -- Freemium: the trial starts with the account, every declared sale
            -- grants extra days (cap 45 in total), the plan is the tier.
            ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
            UPDATE users SET trial_started_at = created_at WHERE trial_started_at IS NULL;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_extra_days INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS plan_paid_until TIMESTAMP;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS city TEXT;
            -- Visibility in the live feed and in the hub promotion: a single,
            -- explained switch, off at any time without losing any function.
            ALTER TABLE users ADD COLUMN IF NOT EXISTS activity_visible BOOLEAN NOT NULL DEFAULT TRUE;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS hub_promotion BOOLEAN NOT NULL DEFAULT TRUE;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS sales_count INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS rating_avg NUMERIC(3,2);
            ALTER TABLE users ADD COLUMN IF NOT EXISTS rating_count INTEGER NOT NULL DEFAULT 0;

            -- Listing types and the declared sale.
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS flash_until TIMESTAMP;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS urgent_until TIMESTAMP;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS sold_at TIMESTAMP;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS sale_price INTEGER;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS sale_margin INTEGER;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS cote_low INTEGER;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS cote_median INTEGER;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS cote_high INTEGER;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS cote_sample INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS cote_computed_at TIMESTAMP;
            CREATE INDEX IF NOT EXISTS idx_cars_type_created ON cars (type, is_sold, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_cars_model ON cars (model);

            -- Hub tiers: latency of demands, promoted cars, publication groups.
            -- Their values are seeded by seedTiers() right after this migration.
            ALTER TABLE user_tier_limits ADD COLUMN IF NOT EXISTS demand_delay_minutes INTEGER;
            ALTER TABLE user_tier_limits ADD COLUMN IF NOT EXISTS hub_cars INTEGER;
            ALTER TABLE user_tier_limits ADD COLUMN IF NOT EXISTS max_groups INTEGER DEFAULT 5;
        `,
    },
    {
        name: '2026_01_inventory_unique',
        sql: `
            CREATE UNIQUE INDEX IF NOT EXISTS inventory_items_uidx ON inventory_items (inventory_id, car_id);
            CREATE UNIQUE INDEX IF NOT EXISTS user_selected_groups_uidx ON user_selected_groups (user_id, group_id);
        `,
    },
    {
        name: '2026_03_uiux_cahier',
        sql: `
            -- UI/UX brief (December 2026).
            -- Reports from several distinct accounts hide a listing from every feed.
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMP;
            -- "Vérifié" is reserved to inspected car parks: nothing sets it today,
            -- so the badge is never shown for an individual.
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS park_verified BOOLEAN NOT NULL DEFAULT FALSE;
            -- Origin of a listing (LOCAL second-hand / IMPORT from Europe) in its
            -- own column. Only a member's own choice is trusted: extracted rows
            -- keep no origin until the source message states it.
            ALTER TABLE cars ADD COLUMN IF NOT EXISTS origin VARCHAR(10);
            UPDATE cars SET origin = CASE condition WHEN 'O.C' THEN 'LOCAL' WHEN 'O.E' THEN 'IMPORT' ELSE NULL END
             WHERE sender_jid = 'MANUAL_ENTRY';

            -- One comment thread per listing content: every account that holds a
            -- copy of the same ad reads and writes the same thread.
            CREATE TABLE IF NOT EXISTS car_comments (
                id SERIAL PRIMARY KEY,
                content_key TEXT NOT NULL,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                body TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                hidden_at TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_car_comments_content ON car_comments (content_key, created_at);

            CREATE TABLE IF NOT EXISTS favorites (
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                car_id INTEGER NOT NULL REFERENCES cars(id) ON DELETE CASCADE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, car_id)
            );

            -- Reports: one active report per account and per listing content.
            CREATE TABLE IF NOT EXISTS reports (
                id SERIAL PRIMARY KEY,
                reporter_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                car_id INTEGER REFERENCES cars(id) ON DELETE SET NULL,
                content_key TEXT NOT NULL,
                sender_digits TEXT,
                owner_user_id INTEGER,
                reason VARCHAR(20) NOT NULL CHECK (reason IN ('WRONG_INFO', 'UNAVAILABLE', 'SUSPICIOUS')),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                cancelled_at TIMESTAMP,
                UNIQUE (reporter_user_id, content_key)
            );
            CREATE INDEX IF NOT EXISTS idx_reports_content ON reports (content_key) WHERE cancelled_at IS NULL;

            -- A sender blocked after several confirmed reports: nothing new from
            -- this number is listed any more, its listings are hidden.
            CREATE TABLE IF NOT EXISTS blocked_senders (
                jid_digits TEXT PRIMARY KEY,
                reason TEXT,
                blocked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS message_templates (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                body TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            -- Memory of the WhatsApp replies about a listing: the 3-minute
            -- anti-spam window and the contextual reminder both read it.
            CREATE TABLE IF NOT EXISTS message_replies (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                car_id INTEGER REFERENCES cars(id) ON DELETE SET NULL,
                content_key TEXT,
                jid TEXT NOT NULL,
                text TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_replies_user ON message_replies (user_id, created_at DESC);

            -- Who saw a listing first: lets the UI say, once a demand is no
            -- longer delayed, that others already saw it.
            CREATE TABLE IF NOT EXISTS ad_views (
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                content_key TEXT NOT NULL,
                first_viewed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, content_key)
            );

            CREATE TABLE IF NOT EXISTS support_requests (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                kind VARCHAR(20) NOT NULL,
                context JSONB NOT NULL DEFAULT '{}',
                status VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'CLOSED')),
                answer TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            ALTER TABLE user_tier_limits ADD COLUMN IF NOT EXISTS message_templates INTEGER;

            -- A send the member chose to schedule is shown in his history; the
            -- paced sends of an immediate diffusion stay invisible (§9.2).
            ALTER TABLE outbound_queue ADD COLUMN IF NOT EXISTS is_scheduled BOOLEAN NOT NULL DEFAULT FALSE;

            -- Market quotes now follow the 15 / 5 rule: per model, per reference
            -- year (± 2 years) and per explicit origin.
            ALTER TABLE market_quotes ADD COLUMN IF NOT EXISTS origin VARCHAR(10) NOT NULL DEFAULT '';
            ALTER TABLE market_quotes ADD COLUMN IF NOT EXISTS model_total INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE market_quotes DROP CONSTRAINT IF EXISTS market_quotes_brand_model_year_city_key;
            CREATE UNIQUE INDEX IF NOT EXISTS market_quotes_uidx ON market_quotes (brand, model, year, origin);
        `,
    },
];

function placeholders(count, offset) {
    return Array.from({ length: count }, (_, i) => `$${offset + i + 1}`).join(', ');
}

async function runMigrations(client) {
    await client.query('BEGIN');
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                name TEXT PRIMARY KEY,
                applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        for (const migration of MIGRATIONS) {
            const applied = await client.query(
                'SELECT 1 FROM schema_migrations WHERE name = $1',
                [migration.name]
            );
            if (applied.rows.length > 0) continue;
            await client.query(migration.sql);
            await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [migration.name]);
            console.log(`✅ [DB] Migration applied: ${migration.name}`);
        }
        await seedTiers(client);
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    }
}

// Tier limits are seeded after the migrations (the hub columns exist then).
// Existing tiers keep their values; missing values get the documented ones.
const TIERS_SEED = [
    ['OBSERVER', 0, 3, 1, 180, 0, false, 1, 'none', 1440, 0, 0, 1],
    ['ASSOCIATE', 10, 10, 2, 60, 3, false, 3, 'own', 360, 2, 5, 3],
    ['BROKER', 30, 50, 5, 30, 10, false, 15, 'own', 60, 5, 8, 5],
    ['PREMIUM', 100, 200, 15, 0, 30, false, 30, 'global', 0, 10, 12, 5],
    ['SYNDICATE', null, 200, 5, 0, null, true, 30, 'global', 0, null, null, null],
];

async function seedTiers(client) {
    for (const row of TIERS_SEED) {
        await client.query(
            `INSERT INTO user_tier_limits (tier, max_stock, max_check_week, max_alert_slots, alert_delay_minutes, max_post_day, groupe_dynamic, demande_history_days, details_scope, demand_delay_minutes, hub_cars, max_groups, message_templates)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (tier) DO NOTHING`, row
        );
        // An older deployment already had the tier: only its missing hub values are filled.
        await client.query(
            `UPDATE user_tier_limits SET
                demand_delay_minutes = COALESCE(demand_delay_minutes, $2::int),
                hub_cars = COALESCE(hub_cars, $3::int),
                max_groups = COALESCE(max_groups, $4::int, 5),
                message_templates = COALESCE(message_templates, $5::int)
             WHERE tier = $1::text`,
            [row[0], row[9], row[10], row[11], row[12]]
        );
    }
}

let initPromise = null;

/** Create the schema, run pending migrations, resolve with the pool. */
function initDatabase() {
    if (!initPromise) {
        initPromise = (async () => {
            await pool.query(createTablesSQL);
            console.log('✅ [DB] PostgreSQL tables initialized');
            const client = await pool.connect();
            try {
                await runMigrations(client);
            } finally {
                client.release();
            }
            return pool;
        })().catch((err) => {
            initPromise = null;
            throw err;
        });
    }
    return initPromise;
}

async function getReadyPool() {
    await initDatabase();
    return pool;
}

function generateTextHash(text) {
    return crypto.createHash('sha256').update(String(text || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex');
}

/** Normalize an identifier (email or phone) for lookup. */
function normalizeIdentifier(value) {
    const raw = String(value || '').trim();
    if (!raw) return raw;
    if (raw.includes('@')) return raw.toLowerCase();
    return raw.replace(/[^0-9]/g, '');
}

function normalizeJid(value) {
    const digits = String(value || '').replace(/[^0-9]/g, '');
    if (digits.length < 5) return null;
    return `${digits}@s.whatsapp.net`;
}

function normalizePhone(value) {
    const digits = String(value || '').replace(/[^0-9]/g, '');
    return digits.length >= 5 ? digits : null;
}

// ---------------------------------------------------------------------------
// Raw messages
// ---------------------------------------------------------------------------

/**
 * Persist inbound messages. Each entry carries `source_user_id` (the account
 * whose WhatsApp received it). Uniqueness is (message id, owner): the same
 * group message seen by two linked accounts belongs to both of them.
 */
async function saveRawMessages(messages) {
    if (!Array.isArray(messages) || messages.length === 0) return 0;

    const values = messages
        .filter((msg) => msg && msg.whatsapp_msg_id && msg.text != null)
        .map((msg) => [
            String(msg.whatsapp_msg_id),
            msg.sender || 'unknown',
            msg.time || new Date(Number(msg.timestamp || 0) * 1000).toISOString(),
            Number(msg.timestamp) || Math.floor(Date.now() / 1000),
            msg.group || null,
            String(msg.text),
            JSON.stringify(Array.isArray(msg.media_ids) ? msg.media_ids : []),
            generateTextHash(msg.text),
            false,
            Number(msg.source_user_id) || 0,
            msg.session_jid || null,
            Boolean(msg.is_private),
            msg.push_name || null,
        ]);
    if (values.length === 0) return 0;

    const rows = values.map((_, i) => `(${placeholders(13, i * 13)})`).join(", ");

    const result = await pool.query(
        `INSERT INTO raw_messages
            (whatsapp_msg_id, sender, time, timestamp, group_id, text_content, media_ids, text_hash, processed,
             source_user_id, session_jid, is_private, push_name)
         VALUES ${rows}
         ON CONFLICT (whatsapp_msg_id, source_user_id) DO NOTHING`,
        values.flat()
    );
    return result.rowCount;
}

async function getUnprocessedMessages(limit = 40, sourceUserId = null) {
    const res = await pool.query(
        `SELECT * FROM raw_messages
         WHERE processed = FALSE AND source_user_id > 0
           AND ($1::int IS NULL OR source_user_id = $1)
         ORDER BY timestamp ASC LIMIT $2`,
        [sourceUserId, limit]
    );
    return res.rows;
}

/** Oldest unprocessed batch of a single owner, so one extraction serves one tenant. */
async function nextUnprocessedBatch(limit = 40) {
    const res = await pool.query(
        `SELECT source_user_id FROM raw_messages
         WHERE processed = FALSE AND source_user_id > 0
         GROUP BY source_user_id
         ORDER BY MIN(timestamp) ASC
         LIMIT 1`
    );
    const ownerId = res.rows[0]?.source_user_id;
    if (!ownerId) return { ownerId: null, messages: [] };
    return { ownerId, messages: await getUnprocessedMessages(limit, ownerId) };
}

async function countUnprocessedMessages(sourceUserId = null) {
    const res = await pool.query(
        `SELECT COUNT(*)::int AS count FROM raw_messages
         WHERE processed = FALSE AND ($1::int IS NULL OR source_user_id = $1)`,
        [sourceUserId]
    );
    return res.rows[0].count;
}

async function markMessagesAsProcessed(messageIds, outcome = 'done') {
    if (!Array.isArray(messageIds) || messageIds.length === 0) return;
    const list = messageIds.map((id) => Number(id)).filter(Number.isInteger);
    if (list.length === 0) return;
    await pool.query(
        `UPDATE raw_messages SET processed = TRUE WHERE id IN (${placeholders(list.length, 0)})`,
        list
    );
}

async function saveMediaAsset(filePath, fileType, sender, groupId, timestamp, whatsappMsgId, extras = {}) {
    const res = await pool.query(
        `INSERT INTO media_assets (file_path, file_type, sender, group_id, timestamp, whatsapp_msg_id, user_id, session_jid)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [filePath, fileType, sender, groupId, timestamp, whatsappMsgId, extras.userId || null, extras.sessionJid || null]
    );
    return res.rows[0].id;
}

// ---------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------

/**
 * Parse a price text ("4 500 000 FCFA", "12.5M", "12,5M") into an integer FCFA.
 */
function parsePrice(priceText) {
    if (priceText == null) return null;
    const compact = String(priceText).replace(/\s/g, '').replace(',', '.');
    const millions = compact.match(/(\d+(?:\.\d+)?)\s*m/i);
    if (millions) return Math.round(parseFloat(millions[1]) * 1000000);
    const match = compact.match(/(\d+)/);
    return match ? parseInt(match[1], 10) : null;
}

function parseCarLine(line) {
    if (typeof line !== 'string') return null;
    const parts = line.split('|').map((p) => p.trim());
    // [time] | [type] | phone | model | year | price | city | characteristics | COMM: x | [Sources: MSG_001, MSG_002]
    if (parts.length < 10) return null;
    const type = (parts[1] || '').replace(/[\[\]]/g, '').toUpperCase();
    if (type !== 'VENTE' && type !== 'ACHAT') return null;
    const model = (parts[3] || '').trim();
    if (model.length < 2) return null;
    const sources = (parts[9].match(/MSG_\d+/g) || []).map((s) => s.replace('MSG_', ''));
    return {
        type,
        phone: parts[2],
        model: model.toUpperCase(),
        brand: (model.trim().split(/\s+/)[0] || '').toUpperCase(),
        year: cleanValue(parts[4]),
        price_text: cleanValue(parts[5]) || '—',
        city: cleanValue(parts[6]),
        characteristics: cleanValue(parts[7]),
        commission: cleanValue((parts[8] || '').replace(/^COMM:\s*/i, '')),
        sources,
        raw_line: line,
    };
}

/** A missing value is stored as NULL, never as a placeholder text. */
function cleanValue(value) {
    const v = String(value ?? '').trim();
    if (!v || v === '—' || v === '-' || v === 'N/A' || v === 'n/a' || v === 'NA') return null;
    return v;
}

/** The origin an ad states explicitly, or null when it says nothing. */
const ORIGIN_RULES = [
    ['IMPORT', /\b(?:import(?:e[e]?s?|ation|ing)?|d[ée]barqu[ée]e?s?|d[ée]barquement|europe|allemagne|belgique|ven(?:an|ie)nt d[ue]s?\s+(?:d[ée]s?\s+)?(?:europe|allemagne|belgique))\b/i],
    ['LOCAL', /\b(?:seconde[- ]main|second(?:e)?[- ]main|local(?:e)?s?|d[ée]j[àa]\s+immatricul[ée]e?s?|plaqu[ée]e?s?\s+(?:au\s+)?(?:cameroun|localement))\b/i],
];
function detectOrigin(text) {
    const normalized = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    for (const [origin, pattern] of ORIGIN_RULES) if (pattern.test(normalized)) return origin;
    return null;
}

/**
 * Persist extracted listings for one owner. One `cars` row per (owner,
 * content): the same vehicle seen by two accounts is listed for both.
 * `matchCb` receives each inserted row for alert / platform matching.
 */
async function saveFormulatedMessages(extractedCars, rawMessages, userId, matchCb = null) {
    if (!Array.isArray(extractedCars) || extractedCars.length === 0 || !userId) return [];
    const byIndex = new Map(rawMessages.map((m, i) => [String(i + 1), m]));
    const inserted = [];

    for (const raw of extractedCars) {
        const parsed = parseCarLine(raw);
        if (!parsed) continue;
        // The model cites messages as MSG_001; the batch is indexed from 1.
        const sources = parsed.sources.length ? parsed.sources.map((s) => String(parseInt(s, 10))) : [String(rawMessages[0]?.id)];
        const sourceRows = sources.map((s) => byIndex.get(s)).filter(Boolean);
        const contentHash = generateTextHash(`${parsed.type}|${parsed.model}|${parsed.year}|${parsed.price_text}|${parsed.city}`);
        const mediaIds = [...new Set(sourceRows.flatMap((m) => (Array.isArray(m.media_ids) ? m.media_ids : JSON.parse(m.media_ids || '[]'))))];
        const phone = parsed.phone.replace(/[^0-9+]/g, '') || sourceRows[0]?.sender || null;
        // The origin is written only when the source message states it; a
        // default origin would feed the market quotes with invented data.
        const origin = detectOrigin(sourceRows.map((m) => m.text_content).join('\n'));

        // Same content already listed for this owner: a repost of the same ad
        // (or the same message delivered twice) must not duplicate the row.
        const seen = await pool.query(
            `SELECT 1 FROM cars WHERE content_hash = $1 AND source_user_id = $2 LIMIT 1`,
            [contentHash, userId]
        );
        if (seen.rows.length > 0) continue;

        const result = await pool.query(
            `INSERT INTO cars
                (type, model, brand, year, price, price_text, city, characteristics, commission, condition,
                 user_id, source_user_id, sender_jid, phone, group_id, raw_message_ids, media_ids, content_hash, is_direct, is_sold, origin)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $12, $13, $14, $15, $16, $17, FALSE, FALSE, $18)
             RETURNING *`,
            [
                parsed.type, parsed.model, parsed.brand, parsed.year, parsePrice(parsed.price_text), parsed.price_text,
                parsed.city, parsed.characteristics, parsed.commission || null, origin === 'IMPORT' ? 'O.E' : origin === 'LOCAL' ? 'O.C' : null,
                userId, phone, parsed.phone,
                sourceRows[0]?.group_id || null,
                JSON.stringify(sourceRows.map((m) => m.id)),
                JSON.stringify(mediaIds),
                contentHash, origin,
            ]
        );
        if (result.rows[0]) inserted.push(result.rows[0]);
    }

    if (matchCb) for (const car of inserted) await matchCb(car);
    return inserted;
}

// ---------------------------------------------------------------------------
// Advisory locks: the extraction runs once at a time, across processes.
// ---------------------------------------------------------------------------
async function acquireLock(lockName) {
    const res = await pool.query(`SELECT pg_try_advisory_lock(hashtext($1)) AS ok`, [lockName]);
    return res.rows[0].ok === true;
}

async function releaseLock(lockName) {
    await pool.query(`SELECT pg_advisory_unlock(hashtext($1))`, [lockName]);
}

// Keep the historical behaviour: a database that cannot be initialised
// stops the process instead of letting every request fail later. Tests and
// pure helpers opt out with KARS_SKIP_DB_INIT=1.
if (process.env.KARS_SKIP_DB_INIT !== '1') initDatabase().catch((err) => {
    console.error('❌ [DB] Fatal initialization error:', err.message);
    process.exit(1);
});

module.exports = {
    pool,
    initDatabase,
    getReadyPool,
    placeholders,
    saveRawMessages,
    getUnprocessedMessages,
    nextUnprocessedBatch,
    countUnprocessedMessages,
    markMessagesAsProcessed,
    saveMediaAsset,
    saveFormulatedMessages,
    parseCarLine,
    parsePrice,
    cleanValue,
    detectOrigin,
    generateTextHash,
    normalizeIdentifier,
    normalizeJid,
    normalizePhone,
    acquireLock,
    releaseLock,
};
