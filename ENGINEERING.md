# Engineering notes

How this server is built and checked, and why. Each choice names what it costs.

## TypeScript
Strict mode. Outside services are interfaces (`src/types.ts`), so tests pass fakes without casts.
Model and request data is typed as unknown or loose until `src/lib/trip.ts` has checked it:
types vanish at run time, so they never replace validation.
Cost: a build step (`npm run build`), and tests are still JavaScript.

## Logs and health
One JSON line per request (pino) with a request id, also returned as `X-Request-Id` and in 500
errors, so a user's report can be matched to a log line. Headers, bodies, query strings and share
tokens are left out.
`/api/health/live` says the process runs; `/api/health` also needs the database.

## API contract
`src/openapi.ts` is served at `/api/openapi.json` and `/api/docs`. `test/openapi.test.js`
compares it with the routes Express actually has, in both directions.
It checks paths, methods and login rules, not response bodies.

## Tests
| Kind | What | Run |
|---|---|---|
| API and unit | Real Express and MongoDB, fake AI | `npm test` |
| Coverage gate | Lines 90, branches 78, functions 85 | `npm run test:coverage` |
| Browser | In the client repo: built app, production security headers, this server | `npm run e2e` there |
| Load | Local server, fake AI | `npm run loadtest` |

## Load test
Apple M1 (8 cores), Node 23, 10 s per row, load tool on the same machine, local MongoDB, AI faked.

| Scenario | Connections | Requests/s | p50 | p99 |
|---|---|---|---|---|
| `GET /api/health/live` | 50 | 10170 | 4 ms | 13 ms |
| `GET /api/auth/me` | 50 | 2536 | 17 ms | 55 ms |
| `GET /api/trips` (10 trips) | 50 | 2346 | 20 ms | 36 ms |
| `POST /api/auth/login` | 8 | 14 | 571 ms | 593 ms |

These compare changes on one machine. They are not what the Vercel deployment can serve.

What they show:
- Every logged-in request reads the user from MongoDB. That is what makes sign-out-everywhere
  immediate, and it is why `/auth/me` is about four times slower than the bare process.
  A short cache (Redis) is the next step, trading a few seconds of delay in revocation.
- Login is limited by bcrypt (cost 12), which is slow on purpose and runs on Node's small thread
  pool (4 threads). Options: a larger `UV_THREADPOOL_SIZE`, or more instances. Lowering the cost
  would make stolen hashes easier to crack.
- With many logins in flight for one name the rate limit answers 429, because attempts still
  running count towards it.
