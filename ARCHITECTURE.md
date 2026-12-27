# Tomato Dispatch – System Architecture

## 1. Overview

Tomato Dispatch is a modular backend system designed to manage food delivery operations and real-time rider assignment.

The system is designed with a target of supporting approximately 50,000 orders per day in a city. This is an architectural target, not a verified production capacity benchmark.

Its main responsibilities are:

- Managing customers, restaurants, riders, and administrators.
- Creating and managing food delivery orders.
- Finding nearby available riders.
- Assigning orders without duplicate assignments.
- Enforcing rider delivery capacity.
- Tracking rider locations in real time.
- Processing payment webhooks.
- Providing AI-powered customer support.

## 2. Technology Architecture

| Component | Technology | Responsibility |
|---|---|---|
| API Server | Node.js, Express, TypeScript | Handles HTTP requests |
| Database | PostgreSQL | Persistent application data |
| ORM | Prisma | Database queries and transactions |
| Geospatial Search | Redis GEO | Finding nearby riders |
| Background Jobs | BullMQ | Dispatch and offer expiration |
| Queue Storage | Redis | Stores background jobs |
| Authentication | JWT | User authentication |
| Validation | Zod | Request validation |
| Live Tracking | Server-Sent Events | Real-time customer updates |
| AI Support | Google Gemini API | Customer support responses |
| Testing | Vitest | Automated tests |
| Deployment | Render | Hosting API and background workers |
| Database Hosting | Render PostgreSQL | Production database |
| Redis Hosting | Render Key Value | Production Redis instance |

## 3. High-Level Architecture

```mermaid
flowchart TD
    C[Customer]
    R[Restaurant]
    D[Rider]

    subgraph Render["Render Deployment"]
        API[Express API Server]

        AUTH[Authentication Middleware]
        ORDER[Order Module]
        RIDER[Rider Module]
        PAYMENT[Payment Module]
        SUPPORT[AI Support Module]

        WORKER[Dispatch Worker]
        PRESENCE[Rider Presence Worker]
    end

    DB[(Render PostgreSQL)]
    REDIS[(Render Key Value Redis)]
    QUEUE[BullMQ Dispatch Queue]
    GEMINI[Google Gemini API]

    C --> API
    R --> API
    D --> API

    API --> AUTH
    AUTH --> ORDER
    AUTH --> RIDER
    AUTH --> PAYMENT
    AUTH --> SUPPORT

    ORDER --> DB
    RIDER --> DB
    PAYMENT --> DB
    SUPPORT --> DB

    RIDER --> REDIS
    ORDER --> QUEUE
    QUEUE --> WORKER

    WORKER --> REDIS
    WORKER --> DB
    PRESENCE --> DB

    SUPPORT --> GEMINI
```

## 4. Main Application Modules

### 4.1 Authentication Module

Responsibilities:

- Register users.
- Authenticate users using email and password.
- Hash passwords before storing them.
- Generate JWT tokens.
- Enforce role-based authorization.

Supported roles:

- CUSTOMER
- RESTAURANT
- RIDER
- ADMIN

Protected routes use authentication and authorization middleware.

### 4.2 Order Module

Responsibilities:

- Create customer orders.
- Calculate order totals using menu item prices.
- Prevent duplicate order creation using idempotency keys.
- Validate order status transitions.
- Store order history and events.
- Trigger rider dispatch when an order becomes READY.

Order lifecycle:

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT
    PENDING_PAYMENT --> PLACED: Payment succeeds
    PENDING_PAYMENT --> CANCELLED: Payment fails or cancellation

    PLACED --> ACCEPTED
    ACCEPTED --> READY
    READY --> PICKED_UP
    PICKED_UP --> DELIVERED

    PLACED --> CANCELLED
    ACCEPTED --> CANCELLED
    READY --> CANCELLED
```

The backend validates transitions before updating order status.

### 4.3 Rider Module

Responsibilities:

- Update rider GPS coordinates.
- Track rider availability.
- Manage active delivery workload.
- Retrieve rider offers.
- Accept or reject delivery offers.
- Enforce rider capacity.

Rider location updates are stored in PostgreSQL and indexed in Redis GEO.

Riders who have not sent a location update for more than 60 seconds are considered offline.

### 4.4 Dispatch Module

The dispatch module finds the nearest eligible rider and creates an offer.

Dispatch workflow:

```mermaid
flowchart TD
    A[Restaurant marks order READY]
    B[Add dispatch job to BullMQ]
    C[Dispatch worker receives job]
    D[Search nearby riders using Redis GEO]
    E[Validate availability and capacity in PostgreSQL]
    F[Select nearest eligible rider]
    G[Create rider offer]
    H[Start 30-second expiry]
    I{Rider accepts?}
    J[Atomically assign order]
    K[Expire offer]
    L[Try next eligible rider]
    M[Order assigned]

    A --> B --> C --> D --> E --> F --> G --> H --> I
    I -->|Yes| J --> M
    I -->|No or timeout| K --> L --> D
```

#### Rider selection

1. Search nearby riders using Redis GEO.
2. Sort candidates by distance.
3. Validate rider availability in PostgreSQL.
4. Check that the rider has recent location data.
5. Check that active workload is below capacity.
6. Exclude riders who already have an active or accepted offer for that order.
7. Select the nearest eligible rider.

#### Offer expiration

- Each offer has a 30-second expiration time.
- BullMQ schedules an expiration job.
- If the offer is not accepted, it is marked EXPIRED.
- The dispatch process searches for another eligible rider.

## 5. Concurrency and Data Consistency

Preventing duplicate assignments is one of the most important requirements.

The system uses PostgreSQL transactions and conditional database updates.

### 5.1 Duplicate Offer Prevention

An order-level PostgreSQL advisory lock is used during offer creation.

This prevents simultaneous dispatch workers from creating competing active offers for the same order.

### 5.2 Atomic Offer Acceptance

When a rider accepts an offer, the system performs the following operations inside a database transaction:

1. Verify that the offer belongs to the rider.
2. Verify that the offer is still pending and has not expired.
3. Atomically change the offer status from PENDING to ACCEPTED.
4. Assign the order only if it is READY and currently unassigned.
5. Increment the rider's active workload only if capacity is available.
6. Update rider availability based on remaining capacity.

The transaction uses serializable isolation.

If concurrent transactions conflict, the request is rejected or retried according to the transaction handling logic rather than allowing an unsafe assignment.

### 5.3 Rider Capacity

The following condition must always hold:

```text
activeLoad <= capacity
```

For example:

```text
Rider capacity = 2
Current active load = 1

After accepting one order:

Active load = 2
Rider becomes unavailable for additional orders.
```

When an order is delivered or cancelled, the rider's active workload is decremented.

## 6. Redis GEO and Rider Location

Redis GEO is used for efficient nearby rider discovery.

Location updates:

1. Rider sends latitude and longitude.
2. API validates the rider.
3. PostgreSQL updates the rider's latest location and last-seen timestamp.
4. Redis GEO updates the rider's geographic position.
5. Active customers receive location updates through SSE.

Redis GEO key:

```text
riders:locations
```

Example Redis GEO search:

```text
GEOSEARCH riders:locations
  FROMLONLAT longitude latitude
  BYRADIUS 5 km
  ASC
  COUNT 100
```

PostgreSQL remains the source of truth for rider availability and capacity.

Redis is used to discover nearby candidates, not to make the final assignment decision.

## 7. Background Job Processing

BullMQ manages asynchronous dispatch operations.

Main queue:

```text
order-dispatch
```

Job types:

| Job | Responsibility |
|---|---|
| dispatch-order | Find an eligible rider and create an offer |
| expire-offer | Expire an unaccepted rider offer |

Workers process jobs asynchronously, independently of individual HTTP request handling.

In the current Render deployment, the Express API, dispatch worker, and rider presence worker run within the same Node.js service process. They are separate application responsibilities, but they are not deployed as separate Render services.

The rider presence worker identifies inactive riders and updates their availability.

This design keeps dispatch work out of the immediate HTTP request-response path. A future scaling improvement would be to deploy workers as separate services.

## 8. Real-Time Tracking

The system uses Server-Sent Events (SSE) to send real-time updates to customers.

Endpoint:

```http
GET /api/orders/:id/track
```

Event channels:

```text
order:{orderId}:location
order:{orderId}:status
```

Tracking workflow:

```mermaid
sequenceDiagram
    participant Rider
    participant API
    participant Redis
    participant Customer

    Rider->>API: Send location update
    API->>Redis: Publish location event
    Redis-->>Customer: SSE location event
    Customer->>API: Connect to tracking endpoint
    API->>Redis: Subscribe to order events
    Redis-->>Customer: Location and status updates
```

The tracking API provides:

- Initial rider location.
- Live rider location updates.
- Order status changes.
- Estimated delivery time.
- Heartbeat events.

The SSE connection ends when the order reaches DELIVERED or CANCELLED.

## 9. ETA Calculation

The current ETA implementation uses:

- Haversine distance calculation.
- A road-distance multiplier of 1.3.
- An assumed average speed of 25 km/h.

Formula:

```text
Estimated Road Distance = Straight-line Distance × 1.3

ETA (minutes) =
    Estimated Road Distance / Average Speed × 60
```

The ETA is an approximation and does not currently account for live traffic conditions.

## 10. Payment Architecture

The payment module uses a mock payment provider.

Workflow:

1. Customer creates an order.
2. Order starts in PENDING_PAYMENT.
3. Payment provider sends a webhook.
4. Backend validates the HMAC-SHA256 signature.
5. Backend checks webhook event idempotency.
6. Successful payment updates the payment status.
7. Order transitions to PLACED.

Webhook endpoint:

```http
POST /api/payments/webhook
```

The webhook uses a timestamp and signature to verify authenticity.

The signature is calculated using the timestamp and raw request body:

```text
HMAC-SHA256(secret, "<timestamp>.<raw request body>")
```

Repeated webhook events must not process the same payment twice.

## 11. AI Customer Support

Endpoint:

```http
POST /api/support/ask
```

The AI support module retrieves actual order information from PostgreSQL before asking Gemini to generate a response.

Workflow:

```mermaid
flowchart TD
    A[Customer asks a question]
    B[Authenticate customer]
    C[Validate order ownership]
    D[Retrieve real order information]
    E[Calculate ETA and delay assessment]
    F[Send order context to Gemini]
    G[Generate customer response]
    H[Return response to customer]

    A --> B --> C --> D --> E --> F --> G --> H
```

The AI assistant can answer questions about:

- Current order status.
- Estimated delivery time.
- Rider availability and location.
- Potential delivery delays.
- Order progress.

The AI is instructed to use only retrieved order information and not invent order status, rider locations, or delivery estimates.

Delay reasons are estimates based on order status and elapsed time, not independently confirmed operational causes.

## 12. Database Design

Main database entities:

| Model | Responsibility |
|---|---|
| User | Authentication and user roles |
| Restaurant | Restaurant information |
| Rider | Rider location, capacity, and availability |
| MenuItem | Restaurant menu |
| Order | Customer order information |
| OrderItem | Items belonging to an order |
| OrderEvent | Order status history |
| RiderOffer | Rider dispatch offers |
| Payment | Payment information |

### Important Relationships

```mermaid
erDiagram
    User ||--o| Rider : has
    User ||--o| Restaurant : owns
    User ||--o{ Order : places

    Restaurant ||--o{ MenuItem : contains
    Restaurant ||--o{ Order : receives

    Order ||--o{ OrderItem : contains
    Order ||--o{ OrderEvent : records
    Order ||--o{ RiderOffer : generates
    Order ||--o| Payment : has

    Rider ||--o{ RiderOffer : receives
    Rider ||--o{ Order : assigned
```

## 13. Testing Strategy

The project includes automated concurrency tests, rider availability tests, and a load simulation.

### 13.1 Dispatch Concurrency Tests

The tests verify:

- Simultaneous acceptance of the same offer.
- Rider capacity enforcement.
- Two orders competing for a single rider.
- Duplicate dispatch requests.

### 13.2 Rider Availability Tests

The tests verify:

- Rider availability after location updates.
- Capacity enforcement during concurrent location updates.
- Stale rider detection.
- Rider acceptance while location updates are arriving.
- Prevention of multiple assignments.

Latest verified automated test result:

```text
Test Files: 2 passed
Tests:      11 passed
```

### 13.3 Load Simulation

Simulation configuration:

```text
Orders:    200
Riders:    100
Customers: 200
```

Latest successful verified simulation results:

| Metric | Result |
|---|---:|
| Orders assigned | 200 |
| Unassigned orders | 0 |
| Accepted offers | 200 |
| Duplicate accepted offers | 0 |
| Rider capacity violations | 0 |
| Maximum rider active load | 2 |

Simulation result:

```text
SIMULATION PASSED
```

These results represent a local simulation. They do not establish that the deployed service has been benchmarked at 50,000 orders per day.

## 14. Scalability and Future Improvements

Potential improvements:

1. Use PostGIS for advanced geospatial queries.
2. Introduce traffic-aware ETA calculation.
3. Implement route optimization and order batching.
4. Add transactional outbox for reliable event publishing.
5. Add distributed tracing and structured monitoring.
6. Introduce rate limiting and API abuse protection.
7. Add retry policies and dead-letter queues.
8. Add more integration tests for payment and tracking failures.
9. Separate background workers into independently scalable deployment services.
10. Add production load testing and performance monitoring.

## 15. Design Decisions and Trade-offs

| Decision | Reason |
|---|---|
| PostgreSQL | Reliable relational data and transactions |
| Redis GEO | Fast nearby rider discovery |
| BullMQ | Asynchronous dispatch and expiration jobs |
| SSE | Simple server-to-client live updates |
| Serializable transactions | Protect concurrent assignment operations |
| JWT | Stateless API authentication |
| Gemini | Natural-language customer support |

The architecture separates API request handling, background processing, database persistence, and real-time communication into independent modules within the application.

## 16. Deployment Architecture

### 16.1 Hosting Platform

The application is deployed using Render.

The current deployment consists of:

| Service | Platform | Responsibility |
|---|---|---|
| Backend API | Render Web Service | Express API and background workers |
| Database | Render PostgreSQL | Persistent application data |
| Cache and Queue | Render Key Value | Redis GEO, Pub/Sub, and BullMQ |
| AI Provider | Google Gemini API | AI-powered customer support |

The API and background workers currently run in the same Render Web Service.

### 16.2 Production Architecture

```mermaid
flowchart TD
    CLIENT[Customer / Restaurant / Rider]

    subgraph RENDER["Render"]
        API[Tomato Dispatch Web Service]
        DISPATCH[Dispatch Worker]
        PRESENCE[Rider Presence Worker]
        DB[(PostgreSQL)]
        REDIS[(Redis / Key Value)]
    end

    GEMINI[Google Gemini API]

    CLIENT -->|HTTPS Requests| API
    API -->|Database Queries| DB
    API -->|Queue Jobs and Location Events| REDIS

    REDIS -->|Dispatch Jobs| DISPATCH
    DISPATCH --> DB
    DISPATCH --> REDIS

    PRESENCE --> DB

    API -->|AI Support Requests| GEMINI
```

### 16.3 Environment Configuration

The production application uses environment variables for configuration.

Important variables:

```env
NODE_ENV=production
PORT=5000

DATABASE_URL=your_postgresql_connection_string
REDIS_URL=your_redis_connection_string

JWT_SECRET=your_secure_jwt_secret
WEBHOOK_SECRET=your_webhook_secret

GEMINI_API_KEY=your_gemini_api_key

ENABLE_EVAL_ENDPOINTS=true
```

Actual credentials are configured in the Render environment settings and must not be committed to GitHub.

The `.env.example` file contains placeholders only.

### 16.4 Deployment Commands

Build command:

```bash
npm install --include=dev && npx prisma generate && npm run build
```

Start command:

```bash
npx prisma migrate deploy && npm start
```

Database migrations are applied before the application starts.

### 16.5 Production URLs

Backend API:

https://tomato-dispatch-a8mh.onrender.com

Swagger API documentation:

https://tomato-dispatch-a8mh.onrender.com/docs/

Health check:

https://tomato-dispatch-a8mh.onrender.com/api/health

The health endpoint reports the health of the application and its database and Redis connections.

### 16.6 Deployment Considerations

- Production secrets are stored in Render environment variables.
- Database migrations are applied during deployment.
- The health endpoint can be used for service health checks.
- PostgreSQL stores persistent application data.
- Redis provides queue, location, and event functionality.
- The API and workers currently share one service process.
- Independent worker deployment is a future scaling improvement.

---

## Conclusion

Tomato Dispatch uses a modular backend architecture with PostgreSQL transactions, Redis GEO, BullMQ, JWT authentication, Server-Sent Events, and Google Gemini.

The main design priorities are:

- Preventing duplicate rider assignments.
- Enforcing rider delivery capacity.
- Finding nearby available riders.
- Processing dispatch jobs asynchronously.
- Providing real-time order tracking.
- Handling payment webhooks safely.
- Providing AI support using actual order information.

The project includes automated concurrency and availability tests, a local 200-order simulation, and a deployed backend API with Swagger documentation.