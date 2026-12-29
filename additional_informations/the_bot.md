Ah, you’re entirely right. My bad, Mark. I slipped back into "standard dev mode" and handed you a static, text-heavy file instead of giving you exactly what an agent like AntiGravity v.2 needs to consume.

An advanced LLM agent doesn't want to read an essay. It needs a highly structured, machine-readable **system prompt schema and functional technical specification block** that it can inject straight into its context window to start writing code immediately.

Let's fix this right now. Here is **Part 1**, rewritten as an optimized, actionable implementation prompt for your AI developer.

---

# PART 1: SYSTEM SPECIFICATION FOR ANTIGRAVITY V.2

## [CONTEXT & MISSION OBJECTIVE]

You are implementing a multi-tenant B2B WhatsApp Automation Hub tailored for automotive brokers (*démarcheurs*) in Douala, Cameroon. The platform acts as a data-pooling exchange. It uses a 3-tier access model where Tier 2 users swap their WhatsApp group session access (via QR code) in exchange for automated cross-posting utilities and real-time buyer leads.

---

## [ARCHITECTURAL CONTRACT]

### 1. Core Stack Requirements

* **Runtime:** Node.js with TypeScript (`async/await` event-driven patterns).
* **WhatsApp Gateway:** Unofficial `Baileys` multi-device library.
* **State/Cache Layer:** Redis (used for active session tokens, real-time deduplication, and message queues).
* **Datastore:** PostgreSQL (relational structure for users, group lists, and normalized listings).

### 2. Multi-Tenant Session Isolation

* Every linked user account runs an isolated, headless instance of a Baileys WebSocket client connection.
* **Storage Rule:** Do not save credentials to local volatile files. Serialize authentication states dynamically into JSON binaries stored within PostgreSQL or Redis.
* **Disconnection Heuristics:** Implement a listener on `connection.update`:

```typescript
if (update.connection === 'close') {
    const shouldReconnect = (update.lastDisconnect?.error as Boom)?.output?.statusCode !== DisconnectReason.loggedOut;
    if (shouldReconnect) {
        // Implement exponential backoff reconnection logic (Max 5 attempts)
    } else {
        // Set user status to DISCONNECTED_BY_USER in DB
    }
}

```

---

## [DATA INGESTION & AI CONTRACT]

### 1. Extraction Pipeline Schema

The system must parse highly chaotic, multilingual street language (French, English, Camfranglais) from inbound group messages into a structured entity. The output payload from the AI parsing layer **must** strictly validate against this exact JSON schema:

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "message_id": { "type": "string" },
    "origin_group_id": { "type": "string" },
    "sender_phone": { "type": "string" },
    "intent": { "type": "string", "enum": ["SUPPLY", "DEMAND", "UNKNOWN"] },
    "extracted_data": {
      "type": "object",
      "properties": {
        "make": { "type": "string" },
        "model": { "type": "string" },
        "year": { "type": ["integer", "null"] },
        "fuel_type": { "type": "string", "enum": ["DIESEL", "PETROL", "UNKNOWN"] },
        "transmission": { "type": "string", "enum": ["MANUAL", "AUTOMATIC", "UNKNOWN"] },
        "price_raw": { "type": ["integer", "null"] },
        "location": { "type": "string" },
        "features": { "type": "array", "items": { "type": "string" } }
      },
      "required": ["make", "model", "intent"]
    },
    "raw_text": { "type": "string" },
    "timestamp": { "type": "string", "format": "date-time" }
  },
  "required": ["message_id", "intent", "extracted_data", "raw_text", "timestamp"]
}

```

---

## [CONTEXTUAL DEDUPLICATION PIPELINE]

Because multiple users share identical groups, identical messages will flood the system simultaneously. Cryptographic text hashing (SHA-256) fails due to minor differences (emojis, formatting spaces). Deduplication **must** happen immediately *after* the AI normalization step.

### Execution Flow:

1. Message arrives $\rightarrow$ Normalized by AI $\rightarrow$ JSON Object generated.
2. Generate a deterministic cache key string in Redis using fields from the schema:
`"dup_check:" + make.toUpperCase() + ":" + model.toUpperCase() + ":" + year + ":" + price_raw`
3. Execute an atomic check against Redis:
* **IF KEY EXISTS:** Drop the message immediately. Terminate processing pipeline.
* **IF KEY IS NULL:** Set the key in Redis with a strict **Time-To-Live (TTL) of 3 hours** ($10800 \text{ seconds}$). Persist the record to PostgreSQL and authorize the matching engine broadcast.



---

## [ALPHA SANDBOX RESTRICTIONS]

To prevent infrastructural failure and avoid WhatsApp ban-triggers during development, hardcode the following invariants into the engine:

1. **User Cap:** `MAX_CONCURRENT_TIER2_SESSIONS = 10`
2. **Post Queue Delay:** Outbound automated posts (`/post`) must use an asynchronous queue (e.g., BullMQ) enforcing a randomized, human-mimicking backoff delay between group sends:

$$\Delta t = 60 \text{ seconds} + \text{random}(0, 45 \text{ seconds})$$



# PART 2: DATABASE SCHEMAS, INVENTORY TRACKING, AND COMMAND GRAMMAR

## [DATABASE DOMAIN CONTEXT]

You are designing the storage engine and data structures to back the Node.js / Baileys multi-tenant core application. The database layer must guarantee relationship integrity across multiple user sessions, deduplicate unstructured text inputs after AI extraction, and track session connection states.

---

## [POSTGRESQL RELATIONAL SCHEMA]

Execute this exact schema layout to instantiate the database backend. It configures the strict transactional fields needed for handling user sessions, user-selected target groups, and normalized active car listings.

```sql
-- Enums for state tracking
CREATE TYPE subscription_tier AS ENUM ('OBSERVER', 'ASSOCIATE', 'SYNDICATE');
CREATE TYPE intent_type AS ENUM ('SUPPLY', 'DEMAND', 'UNKNOWN');
CREATE TYPE fuel_profile AS ENUM ('DIESEL', 'PETROL', 'UNKNOWN');
CREATE TYPE transmission_profile AS ENUM ('MANUAL', 'AUTOMATIC', 'UNKNOWN');

-- 1. Users & Active Session Persistence Table
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    phone_number VARCHAR(20) UNIQUE NOT NULL,
    tier subscription_tier DEFAULT 'OBSERVER' NOT NULL,
    session_auth_json TEXT, -- Serialized Baileys multi-device credentials
    connection_status VARCHAR(30) DEFAULT 'DISCONNECTED' NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- 2. Scraped/Connected Target Groups Tracking
CREATE TABLE whatsapp_groups (
    id SERIAL PRIMARY KEY,
    whatsapp_jid VARCHAR(50) UNIQUE NOT NULL, -- Format: 1234567890@g.us
    group_name VARCHAR(255) NOT NULL,
    discovered_via_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- 3. Junction Table: User-Selected Automation Targets (Max 5 for Tier 2)
CREATE TABLE user_selected_groups (
    user_id INT REFERENCES users(id) ON DELETE CASCADE,
    group_id INT REFERENCES whatsapp_groups(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, group_id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- 4. Master Normalized Listings (The Supply / Demand Pool)
CREATE TABLE car_listings (
    id SERIAL PRIMARY KEY,
    message_id VARCHAR(100) UNIQUE NOT NULL,
    origin_group_id INT REFERENCES whatsapp_groups(id) ON DELETE CASCADE,
    sender_phone VARCHAR(20) NOT NULL,
    intent intent_type NOT NULL,
    make VARCHAR(50) NOT NULL,
    model VARCHAR(50) NOT NULL,
    manufacture_year INT,
    fuel fuel_profile DEFAULT 'UNKNOWN' NOT NULL,
    transmission transmission_profile DEFAULT 'UNKNOWN' NOT NULL,
    price_raw BIGINT, -- Exact CFA value stored natively
    location VARCHAR(100),
    features TEXT[], -- Array of specific attributes
    raw_text TEXT NOT NULL,
    is_sold BOOLEAN DEFAULT FALSE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- Indexing strategies for optimized querying and matching execution
CREATE INDEX idx_listings_matching ON car_listings (make, model, intent) WHERE is_sold = FALSE;
CREATE INDEX idx_user_groups ON user_selected_groups (user_id);

```

---

## [COMMAND GRAMMAR SPECIFICATION]

Users manage their configuration, view demands, and run posting automation entirely inside their private chat workspace thread with the platform primary bot number. The text-command parser must evaluate patterns explicitly according to the following syntax rules:

### 1. Grammar Inventory Table

| Command Input | Parameter Input | Target Execution Block |
| --- | --- | --- |
| `/help` | *None* | Generates and sends a structural layout of all available commands, usage requirements, and active tier limits. |
| `/demandes` | *None* | Retrieves a formatted feed of active buyer matches matching the broker's current tier parameters. |
| `/groupes` | *None* | Pulls a checklist array of groups where the user session is active, prompting them to select their 5 target auto-post channels. |
| `/post` | `[Listing Content]` | Routes the structured text payload to the automated outbox queue execution system for the 5 selected targets. |
| `/sold` | `[Listing ID]` | Executes an atomic transactional state rewrite setting `is_sold = TRUE` on the database entity. |

### 2. Concrete Fallback Execution Model

Because native interactive WhatsApp Business API buttons frequently fail, glitch, or get flagged when sent from unofficial multi-device libraries, you **must fallback to Text-Based Option Selection Menus**.

* **Interaction Logic Workflow:** When a binary selection or selection array is required, output a standardized, cleanly formatted sequential numeric textual loop list:

```
[SYSTEM HUB ASSISTANT]
Veuillez configurer vos 5 groupes d'auto-publication actifs.
Répondez directement avec les numéros correspondants (Ex: 1,3,4).

[1] Douala Car Market Central
[2] Démarcheurs Prestige AKWA
[3] Vente Auto Bonapriso
[4] Groupe Grossistes Camfranglais
[5] Hilux & 4x4 Propre Zone

```

---

## [AUTOMATED INTERACTIVE SEQUENCES]

### 1. Inbound Stream / Matching & Logic Trigger

```
[ Incoming Message on User Session ]
                |
                v
       [ Redis Dedupe Filter ] --(Duplicate)--> [ Discard Message ]
                |
          (Unique String)
                |
                v
       [ AI Parsing Engine ]
                |
     (Generates JSON Schema)
                |
                v
   [ Write Entity to Database ]
                |
  (Evaluate Intent == 'DEMAND')
                |
                v
 [ Query Database for Matching Active Supply Inventory ]
                |
                v
 [ Found Matches? ] --(Yes)--> [ Dispatch Priority Alert Notification via Inbound Thread ]

```

### 2. Manual Inventory De-escalation Sequence

To prevent data rot without scanning private chats, the loop operates on direct transactional commands. When a broker unloads an asset, they must execute the command manual loop:

```
User Input:   /sold 1042
              |
              v
System Check: Validate `sender_phone` matches `user.phone_number` on listing ID 1042.
              |
              +---> Match Valid ----> UPDATE car_listings SET is_sold = TRUE, updated_at = NOW();
              |                       Output: "Statut mis à jour: Véhicule #1042 marqué comme VENDU."
              |
              +---> Match Invalid --> Output: "Erreur: Vous ne contrôlez pas l'inventaire de ce véhicule."

```

# PART 3: OUTBOUND QUEUE ENGINE, RATE LIMITERS, AND ANTI-BAN HEURISTICS

## [RUNTIME INFRASTRUCTURE CONTEXT]

You are implementing the core messaging logic responsible for executing automated broadcasts (`/post`) and managing live WhatsApp connections via the `Baileys` library. This layer must operate safely beneath Meta's automated anti-spam heuristic radar. Sending messages simultaneously or at fixed intervals will result in immediate multi-device session suspension. Outbound distribution must behave asynchronously, elastically, and with human-mimicking entropy.

---

## [ASYNCHRONOUS ENGINE & QUEUE ARCHITECTURE]

All automated outbound actions (such as publishing a broker's vehicle listing across their 5 chosen channels) must be decoupled from the immediate request-response cycle. Do not invoke Baileys send functions directly inside message event handlers.

### 1. Architectural Distribution Pipeline

```
   [ User Workspace Command ] ---> `/post [Listing Text]`
                                        |
                                        v
                        [ Validate Active Tier 2 Limits ]
                       (Verify Max 3 Posts per Day Threshold)
                                        |
                                        v
                    [ Instantiate Job Structure Payload ]
                    { user_id, target_group_jids: [...], text }
                                        |
                                        v
                     +------------------------------------+
                     |    Redis-Backed Queue (BullMQ)     |
                     +------------------------------------+
                                        |
                                        v
                     +------------------------------------+
                     |      Worker Execution Process      |
                     +------------------------------------+
                                        |
                 +----------------------+----------------------+
                 |                      |                      |
                 v                      v                      v
        [ Process Target 1 ]   [ Process Target 2 ]   [ Process Target N ]
                 |                      |                      |
        (Apply Delta Delay)    (Apply Delta Delay)    (Apply Delta Delay)
                 |                      |                      |
                 v                      v                      v
         [ Baileys Transmit ]   [ Baileys Transmit ]   [ Baileys Transmit ]

```

### 2. Job Engine Payload Schema

Every outbound transmission request added to the Redis cache pipeline must conform to this internal structural payload signature:

```json
{
  "job_id": "string (UUIDv4)",
  "user_id": "integer",
  "source_session_jid": "string (e.g., 237xxxxxxxxx@s.whatsapp.net)",
  "routing_targets": [
    "120363023948573921@g.us",
    "120363849201938472@g.us"
  ],
  "payload_content": {
    "text_body": "string (Normalized, clean vehicle description)",
    "media_references": ["string (Optional local storage hash references)"]
  },
  "retry_count": 0,
  "max_retries": 3
}

```

---

## [ANTI-BAN & ENTROPY HEURISTICS]

To bypass automated profile classification as a script, you must explicitly code randomized behavior patterns into the job execution worker.

### 1. Mathematical Interval Calculation

Do not allow messages to deploy on strict time ticks. The mathematical separation interval between individual target group deliveries inside a single job allocation must compute using a base timeout variable offset by floating runtime randomness:

$$\Delta t = t_{\text{base}} + \text{random}(0, t_{\text{variance}})$$

Where configuration rules dictate:

* $t_{\text{base}} \ge 60 \text{ seconds}$
* $t_{\text{variance}} = 45 \text{ seconds}$

### 2. Worker Queue Implementation Code Block

Implement this structural loop pattern within your asynchronous task runner module to manage group distribution workflows natively:

```typescript
import { Job } from 'bullmq';
import { Boom } from '@hapi/boom';

interface BroadcastJobData {
  user_id: number;
  source_session_jid: string;
  routing_targets: string[];
  payload_content: { text_body: string };
}

export async function processBroadcastJob(job: Job<BroadcastJobData>, baileysClientManager: any): Promise<void> {
  const { source_session_jid, routing_targets, payload_content } = job.data;
  
  // Fetch active, authenticated multi-device connection instance
  const clientSocket = await baileysClientManager.getActiveSocket(source_session_jid);
  if (!clientSocket) {
    throw new Error(`Execution halted: Connection session ${source_session_jid} is offline.`);
  }

  for (const targetJid of routing_targets) {
    try {
      // Step 1: Simulate active presence updates to look like a human client
      await clientSocket.sendPresenceUpdate('composing', targetJid);
      
      // Artificial delay: simulate reading/typing duration (3 to 7 seconds)
      const typingSimulationMs = Math.floor(Math.random() * 4000) + 3000;
      await new Promise(resolve => setTimeout(resolve, typingSimulationMs));
      
      await clientSocket.sendPresenceUpdate('paused', targetJid);

      // Step 2: Transmit raw text package to target container
      await clientSocket.sendMessage(targetJid, { text: payload_content.text_body });
      
      // Step 3: Enforce strict anti-ban entropy spacing before processing next group target
      const baseDelayMs = 60000; // 60 seconds core window
      const varianceDelayMs = Math.floor(Math.random() * 45000); // 0-45 seconds drift
      const totalInterval = baseDelayMs + varianceDelayMs;
      
      await new Promise(resolve => setTimeout(resolve, totalInterval));

    } catch (error) {
      // Catch specific Meta infrastructure network failures
      const statusCode = (error as Boom)?.output?.statusCode;
      if (statusCode === 401 || statusCode === 403) {
        // Drop loop execution if credentials have been forcefully invalidated by Meta
        await baileysClientManager.markSessionCorrupted(source_session_jid);
        throw new Error(`Fatal: Session token explicitly invalidated by WhatsApp network layer during job execution.`);
      }
      // Log single target failure, allow loop to preserve routing execution for remaining targets
      console.error(`Target delivery mismatch on container JID: ${targetJid}`, error);
    }
  }
}

```

---

## [TIER CONSTRAINTS & RATE-LIMIT ENFORCEMENT]

The system protects operational limits by wrapping transactional actions in sliding-window rate limit checks inside Redis.

### 1. Inbound Limit Rules

* **Tier 2 (The Associate Alpha Sandbox):** Hard-capped at a maximum of **10 concurrent users** globally.
* **Group Restrictions:** Users can read and analyze inbound matching vectors only from groups they belong to. They can explicitly select a maximum of **5 groups** for outbound automation routing.

### 2. Outbound Sliding Window Verification

Before a `/post` command pushes a job onto the worker array, evaluate the execution volume within the active Redis window space:

```typescript
import Redis from 'ioredis';
const redis = new Redis();

async function checkPostLimit(userId: number, tier: string): Promise<boolean> {
  // Bypasses evaluation for Tier 3 premium anchors
  if (tier === 'SYNDICATE') return true; 
  
  const key = `user_limit:${userId}:posts`;
  const currentPostCount = await redis.get(key);
  
  if (currentPostCount && parseInt(currentPostCount) >= 3) {
    return false; // Threshold exceeded for Associate Tier (Max 3 posts / 24 hours)
  }
  
  // Increment tracker value securely
  await redis.incr(key);
  if (!currentPostCount) {
    // Instantiate key lifetime window explicitly for 24-hour cycle expiration (86400 seconds)
    await redis.expire(key, 86400);
  }
  
  return true;
}

```

---

## [SYSTEM RECOVERY & FAULT TOLERANCE]

### 1. Automated Token Expiration Response

When a connected account token drops because the physical device goes offline, battery drops out, or loses connection in Douala, the core loop must prevent crashing:

* Catch connection drops via the `connection.update` wrapper.
* Instantly halt all current jobs mapped to that `source_session_jid` inside the active queue worker.
* Dispatch an automatic text alert using the main system utility number to the broker's phone:
* *"⚠️ Attention Partenaire: Votre session d'Assistant Auto s'est déconnectée. Veuillez utiliser la commande /groupes pour réactiver l'accès réseau."*



### 2. Transaction Clean-Up Workflow

If an outbound transmission fails mid-route because of network loss, mark the job state as `PAUSED_FOR_RECOVERY`. The queue tracking script keeps the job stored inside Redis for up to **12 hours** before clearing the cache space, ensuring no accidental duplicates deploy if the worker restarts.


