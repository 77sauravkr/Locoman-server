# LocoMan Server

API for [LocoMan](https://github.com/77sauravkr/locoMan-client), an AI travel guide with text, photo and voice chat, trip planning and group expenses.

TypeScript (strict), Node, Express, MongoDB (Mongoose), Google Gemini.

**Live app:** https://locoman-client.vercel.app · **Demo:** https://locoman-client.vercel.app/demo · **Android:** [download LocoMan.apk](https://github.com/77sauravkr/locoMan-client/releases/download/android/LocoMan.apk) · [how to install](https://github.com/77sauravkr/locoMan-client#android-app)

## Demo

![The app this API serves](https://raw.githubusercontent.com/77sauravkr/locoMan-client/main/docs/demo.gif)

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [How it works](#how-it-works)
- [Data model](#data-model)
- [API](#api)
- [Security and limits](#security-and-limits)
- [Run locally](#run-locally)
- [Testing](#testing)
- [Deploy](#deploy)
- [Troubleshooting](#troubleshooting)
- [Limitations](#limitations)

## Features

| Feature | What the server does |
|---|---|
| Accounts | Sign up, log in, recovery code, optional Google sign-in, change password, delete account |
| Chat | Stores history, streams replies as Server-Sent Events, accepts photos and voice, falls back to a second model |
| Trips | Itineraries with version checks, AI plans, AI edits, packing lists, destination ideas |
| Group | Invite links, members, votes, comments, shared expenses, public read-only page |
| Places | Weather, place lookup and exchange rates through public services |
| Operations | JSON logs with request ids, health checks, OpenAPI document at `/api/docs` |

## Architecture

```mermaid
flowchart TB
    C["React client /<br/>Android app"] -->|"HTTPS, /api rewrite"| APP
    subgraph APP["Express app"]
        direction TB
        MW["Request id and<br/>logs, security<br/>headers, body<br/>limits"]
        AUTH["Session check,<br/>rate limits,<br/>daily AI quota"]
        R["Routes: auth,<br/>chats, trips,<br/>places,<br/>public, docs"]
        S["Services: ai,<br/>places, google"]
        MW --> AUTH --> R --> S
    end
    R --> DB[(MongoDB Atlas)]
    S --> G[Google Gemini]
    S --> W["Open-Meteo,<br/>Nominatim,<br/>ExchangeRate<br/>API"]
```

The AI, places and Google services are passed into the app when it is created, so tests run the real routes with fakes.

### Files

| Path | Role |
|---|---|
| `index.ts` | Entry: wires config, services and the app |
| `src/app.ts` | Middleware and routes |
| `src/config.ts` | Environment validation; refuses to start if something required is missing |
| `src/db.ts` | Database connection that retries per request (serverless safe) |
| `src/routes/` | `auth`, `chats`, `trips`, `places`, `public`, `docs` |
| `src/middleware/` | Session, rate limits and daily quota, errors |
| `src/services/` | Gemini, weather and geocoding, Google token check |
| `src/lib/` | Cleaning of itineraries from users and AI; logger |
| `src/openapi.ts` | API contract |
| `models/` | `User`, `Chat`, `Trip`, `Usage` |
| `test/`, `load/` | API tests and load test |

Decisions and trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md). Testing and measured load numbers: [ENGINEERING.md](ENGINEERING.md).

## How it works

### Chat reply

```mermaid
sequenceDiagram
    participant C as Client
    participant S as API
    participant D as MongoDB
    participant G as Gemini
    C->>S: POST /api/chats/:id/messages
    S->>S: Session, size checks, rate limit, daily quota
    S->>D: Last 20 messages
    S->>G: Stream from the main model
    alt Busy, error or no output in time
        S->>G: Stream from the fallback model
    end
    G-->>S: Text pieces
    S-->>C: Server-Sent Events (delta)
    S->>D: Save question and answer
    S-->>C: done
```

### Editing a shared trip

```mermaid
flowchart LR
    A["Edit with the<br/>version it<br/>started from"] --> B{"Version still<br/>current?"}
    B -->|Yes| C["Save and raise<br/>the version"]
    B -->|No| D["409: reload,<br/>then edit<br/>again"]
    E["Expense, vote,<br/>comment"] --> F["Atomic update,<br/>no version<br/>needed"]
```

### Sessions

```mermaid
flowchart LR
    L[Log in] --> T["Signed token<br/>with<br/>tokenVersion,<br/>HTTP-only<br/>cookie, 7 days"]
    T --> Q["Each request<br/>loads the user"]
    Q --> V{"tokenVersion<br/>matches?"}
    V -->|Yes| OK[Allowed]
    V -->|No| NO["401: signed<br/>out everywhere"]
```

## Data model

```mermaid
erDiagram
    USER ||--o{ CHAT : has
    USER ||--o{ TRIP : owns
    USER }o--o{ TRIP : joins
    CHAT ||--|{ MESSAGE : contains
    TRIP ||--|{ DAY : contains
    DAY ||--o{ ITEM : contains
    TRIP ||--o{ EXPENSE : records
    TRIP ||--o{ PACKING_ITEM : lists
    USER {
        string username
        string password
        string recoveryHash
        string googleId
        int tokenVersion
    }
    CHAT {
        string user
        string chatId
        string title
    }
    TRIP {
        string owner
        string title
        string destination
        string startDate
        string inviteToken
        string publicToken
        int version
    }
    EXPENSE {
        int amountInPaise
        string paidBy
        array splitAmong
    }
```

Messages, days, items, expenses, votes, comments and packing are embedded in their parent document. A `Usage` collection holds the daily AI counters, which expire after two days.

## API

Full list with inputs and errors: `/api/docs` (page) or `/api/openapi.json` on a running server. A test fails if the document and the real routes disagree.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health/live`, `/api/health` | Process is up; database is connected |
| POST | `/api/auth/register`, `/login`, `/logout` | Session in an HTTP-only cookie |
| GET | `/api/auth/me` | Current user |
| POST | `/api/auth/reset`, `/google`, `/password`, `/recovery-code` | Recovery and account changes |
| DELETE | `/api/auth/account` | Delete the account and its data |
| GET, PATCH, DELETE | `/api/chats/:chatId` (list: `/api/chats`) | Read, rename, delete |
| POST | `/api/chats/:chatId/messages` | `{ text, image?, location? }`, streamed reply |
| POST | `/api/chats/:chatId/voice` | Multipart field `audio` |
| various | `/api/trips` | Itineraries, invites, members, expenses, votes, comments |
| POST | `/api/trips/generate`, `/recommend`, `/:id/revise`, `/:id/packing` | AI plan, ideas, changes, packing |
| GET | `/api/places/weather`, `/locate`, `/rates` | Weather, map lookup, exchange rates |
| GET | `/api/public/trips/:token` | Shared plan without private details |

## Security and limits

- Keys stay on the server. Photos, audio and location are used for one reply and not stored.
- Passwords hashed with bcrypt; every chat and trip query checks ownership or membership.
- Input is cleaned and size-limited, including text produced by the model.

| Limit | Value |
|---|---|
| Log in and recovery attempts | 10 per 15 minutes |
| Chat messages | 12 per minute per user |
| AI trip requests | 8 per minute per user |
| Daily AI use | 50 per user, 500 overall (configurable) |
| Message, photo, audio | 4000 characters, about 2 MB, 10 MB |
| Per account | 100 chats (200 messages each), 50 trips |
| Per trip | 20 members, 300 expenses, 500 comments |

## Run locally

Needs Node 20+, MongoDB and a Gemini API key (https://aistudio.google.com/apikey).

```bash
npm install
cp .env.example .env   # fill in JWT_SECRET and GEMINI_API_KEY
npm run dev            # http://localhost:10000
```

## Testing

```bash
npm run typecheck
npm test               # needs MongoDB; the AI is faked, no key or cost
npm run test:coverage
npm run loadtest       # localhost only
```

GitHub Actions runs type check, build, tests with a coverage gate and a dependency audit.

## Deploy

Vercel or Render. Health check path: `/api/health`.

| Variable | Required | Purpose |
|---|---|---|
| `MONGODB_URI` | Yes | Database |
| `JWT_SECRET` | Yes (32+ characters) | Signs sessions |
| `GEMINI_API_KEY` | Yes | AI features |
| `NODE_ENV=production` | Recommended | Secure cookies |
| `GOOGLE_CLIENT_ID` | No | Google sign-in |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` | No | Choose models |
| `USER_DAILY_LIMIT`, `GLOBAL_DAILY_LIMIT` | No | Daily AI caps |
| `CORS_ORIGIN` | No | Only for clients that do not use the same-origin rewrite |

## Troubleshooting

| Problem | What to try |
|---|---|
| "Missing environment variables" | Add the three required variables, then redeploy |
| `/api/health` answers 503 | Check `MONGODB_URI` and the database's network access list |
| 429 on chat | A per-minute or daily limit was reached |
| AI replies fail | Check the key and the model names; both models may be busy |

## Limitations

- Per-minute limits are kept in memory, so each serverless instance counts separately. The daily quota is stored in MongoDB.
- No email verification, admin panel or audit log.
- A lost password and recovery code cannot be recovered.
