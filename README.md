# Krikbuzz Live — full-stack starter

A mobile-first live cricket centre implementing the brief's core contract with React, Express, MongoDB and Socket.IO.

## Implemented
- `GET /api/health` → `{ "status": "ok" }`
- Fan signup/login, JWT bearer auth, server-enforced `fan` / `admin` roles.
- Match list/detail and ordered ball history using monotonically increasing `seq` values.
- Socket.IO room per match; clients join with their last `seq`, receive replay first, then live ball events. Ball/score events are emitted before the AI commentary request completes.
- Demo simulator persists a delivery every 3 seconds and runs continuously. Admins can restart the demo match; restart clears that match’s balls, predictions, leaderboard points and chat before starting a fresh innings.
- Legal-ball over calculation, score, wickets and run rate.
- Named fictional demo batting and bowling line-ups: striker, non-striker and bowler are shown in the live scoreboard.
- Every saved delivery records the batter, non-striker, bowler, outcome (DOT/1/2/3/FOUR/SIX/WIDE/WICKET), and dismissal type when applicable.
- Batter scorecard tracks runs, balls faced and dismissal state; a new demo batter enters after a wicket, strike rotates on odd runs and at over end, and the bowling name changes each over.
- Ask the Match can answer common scorecard questions from stored match data even when no external AI key is configured; optional Gemini can handle other grounded questions.
- One prediction per user per over, locked at the start of the over; scoring is 10 points for exact bucket and 3 for adjacent bucket.
- Per-match chat, 5 messages per 10 seconds, moderation rejection with HTTP 422.
- AI commentary and grounded match Q&A through optional Gemini integration. The model receives only stored match facts; the live feed does not wait for the model.
- Mobile responsive interface, leaderboard, chat and prediction UI.

## Requirements
- Node.js 20+
- MongoDB 6+

## Run locally

1. Start MongoDB.
2. In `server/`, copy `.env.example` to `.env`, change `JWT_SECRET` and `ADMIN_PASSWORD`, then:

   ```bash
   npm install
   npm run dev
   ```

3. In another terminal:

   ```bash
   cd client
   npm install
   npm run dev
   ```

4. Open `http://localhost:5173`. API defaults to `http://localhost:4000`.
5. Sign in with the admin email/password from `server/.env` to see the simulator control. Or use the fan signup.

Optional AI: set `AI_PROVIDER=gemini`, `GEMINI_API_KEY=...` and optionally `GEMINI_MODEL=gemini-2.0-flash` in `server/.env`, then restart the server. Without a key, deterministic named-player commentary and data-backed answers for common questions (score, top scorer, current batters, current bowler, run rate and wickets) still work. Other questions return a clear unavailable-data response.

## API contract

- `GET /api/health`
- `POST /api/auth/signup` `{email,password,name}`
- `POST /api/auth/login` `{email,password}`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` → `{balls:[...]}`
- `POST /api/matches/:id/predictions` `{innings,over,bucket}` (Bearer token)
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` `{text}` (Bearer token)
- `POST /api/matches/:id/ask` `{question}`
- `POST /api/matches/:id/simulate` (admin Bearer token)
- `POST /api/matches/:id/restart` (admin Bearer token; resets match score and clears match balls, predictions and chat)
- Socket.IO `/` event `join-match` `{matchId,since}`; server sends `replay` then `ball`, `score`, `commentary`, and `chat` events.

## Important engineering notes / remaining production work

1. **Concurrency:** the demo simulator is a single-process interval. For multiple simulator workers, use a Mongo transaction/atomic sequence allocator and a distributed lock so two workers cannot issue the same `seq`.
2. **Socket scale:** this local build runs one Socket.IO process. For two or more instances, add `@socket.io/redis-adapter` and Redis pub/sub, sticky sessions, and a shared event/replay strategy. The brief's 50-client / 1-second test should be run against the deployed environment.
3. **100,000 fans:** use a managed WebSocket gateway or horizontally scaled Socket.IO nodes, Redis adapter, load balancer, connection limits, backpressure, metrics and load tests. Do not claim 100k capacity from a local run.
4. **Moderation:** the included moderation is a minimal demo blocklist, not production AI safety moderation. Replace/augment it with a moderation provider, multilingual abuse handling, audit records and human escalation. Keep the 422 response contract.
5. **AI:** prompts constrain the model to stored facts, but production should validate output against allowed entities/numbers and return a safe fallback on uncertainty. Commentary is asynchronous so a slow LLM does not hold up scoring.
6. **Prediction timing:** this demo allows the prediction only at the exact start boundary for the selected over. Add a scheduled lock window and idempotent settlement worker for a production match feed.
7. **Security:** add schema validation on every endpoint, email verification, password reset, CSRF strategy if moving to cookies, audit logs, secrets management, stricter CORS, and integration tests before public deployment.

## Deployment
- Deploy `server` to Render/Railway/Fly with a managed MongoDB URL; set all `.env` variables in the provider dashboard.
- Deploy `client` to Vercel; set `VITE_API_URL` to the public API origin.
- Set `CLIENT_ORIGIN` on the server to the deployed frontend URL.
- Keep the server running continuously for the simulator. A serverless function is not suitable for the always-on simulator or WebSocket server.

## Suggested tests before submission
- Create a fan; verify fan cannot call `/simulate` (403).
- Login as admin; start the simulator.
- Open two browsers on the same match and verify every `seq` arrives in order.
- Disconnect one browser for 15 seconds, reconnect with its last `seq`, and verify replay fills the gap before new balls.
- Submit duplicate prediction for the same user/over (second request must return 409).
- Try 6 chat messages in 10 seconds (rate limiter should reject the excess); blocked text should return 422.
- Ask a question whose answer is absent from the stored match data; the assistant must refuse to guess.
