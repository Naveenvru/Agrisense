# Phase 1 — Security hardening and deployment checklist

This checklist describes the security changes on `release/48h-stabilization`. It does not claim that a production deployment or a live database has already been remediated.

## Implemented in this branch

- Public registration accepts only `farmer` and `buyer`; the service independently enforces the same rule.
- The unused email/name-only Google token endpoint has been removed.
- Google OAuth continues through Passport, rejects profiles without a provider-verified email, and redirects with a random, single-use exchange code (60-second lifetime) rather than an application JWT. The frontend exchanges the code over HTTPS and removes it from the address bar before the request.
- OAuth callback responses are marked no-store and no-referrer.
- Backend startup fails closed when `JWT_SECRET` is missing, shorter than 32 characters, or an obvious placeholder. The JWT strategy has no fallback signing secret.
- Login, registration, and Google OAuth initiation have per-IP, per-route rate limits.
- The demo password compatibility bypass and frontend demo credential autofill have been removed.
- The demo seed script no longer creates an admin account, loads `backend/.env`, requires an explicit `SEED_DEMO_PASSWORD`, and reads database connection settings from environment variables.
- The password reset helper loads `backend/.env` and requires explicit target email(s), a new password, and database settings from environment variables.
- Shared RAG ingestion is administrator-only through NestJS. The FastAPI ingestion endpoint independently requires `X-AgriSense-Service-Token`; the same `AI_SERVICE_AUTH_TOKEN` must be configured in both services.

## Required local configuration

1. Set `JWT_SECRET` in `backend/.env` to a newly generated random value of at least 32 characters. For example:
   ```powershell
   [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
   ```
2. Generate a separate random `AI_SERVICE_AUTH_TOKEN` and put the exact same value in `backend/.env` and `ai-service/.env`.
3. Set `DB_PASSWORD` in `backend/.env` to the newly rotated PostgreSQL password.
4. Only when intentionally running the demo seed script, set `SEED_DEMO_PASSWORD` to a unique strong demo password. Do not reuse a production user's password.
5. Configure the real Google OAuth client ID, client secret, callback URL, and frontend URL in the backend environment. Do not rely on the placeholder values in examples.

## Required incident-response actions

A database password was previously committed in repository history. Removing it from the current branch does **not** erase historical commits or invalidate the credential. Treat it as exposed:

- Rotate the PostgreSQL password in PostgreSQL itself and update the local/deployed `DB_PASSWORD`.
- Review any other systems where that same password may have been reused and rotate those credentials too.
- If the seeded demo admin account already exists in a database, deactivate it and revoke its sessions. For the demo account created by the old seed script, an administrator can run:
  ```sql
  UPDATE users
  SET is_active = FALSE,
      token_version = COALESCE(token_version, 0) + 1
  WHERE email = 'admin@agrisense.io';
  ```
- Existing demo farmer/buyer accounts may still have their previous seeded password hash until the database is reseeded or their passwords are reset. Reset those accounts explicitly.
- Historical secret removal requires a coordinated Git history rewrite (for example, `git filter-repo`) and force-push across affected branches/remotes. This branch-only code change intentionally does not rewrite `main` or shared history. Rotate first; history rewriting alone is not a substitute for rotation.

## Operational limitations to understand

- The OAuth exchange-code store and authentication rate-limit counters are in process memory. They are appropriate only for a single backend instance / single-process demo. A multi-instance deployment must move both to a shared store such as Redis or a database-backed atomic store before scaling horizontally.
- The rate limiter is per client IP and route. Behind a reverse proxy, configure Express proxy trust only for the known proxy hops; do not blindly trust arbitrary forwarded-IP headers.
- The RAG service token protects ingestion, not every FastAPI endpoint. Keep the AI service on a private network and do not expose its port directly to the public internet.
- Existing sessions signed with the old JWT secret will become invalid when the new secret is configured. Users will need to sign in again.

## Verification commands

Run locally from the repository root:

```powershell
cd backend
npm test -- --runInBand
npm run build

cd ..\frontend
npm run build

cd ..\ai-service
python -m pytest tests/test_rag_ingestion_auth.py -q
```

Do not mark Phase 1 as runtime-verified until these commands pass and Google OAuth, login throttling, and admin-only RAG ingestion have been exercised against the configured local services.
