# Changelog

All notable changes to this project, newest first. Entries are grouped by UTC date.

## 2026-12-05

### Add staff login and roles to the backend — 17:13 UTC

**Summary:** Cashiers and admins can now sign in to the server, and each role only sees what it is allowed to.
**Details:** Adds sign-in and session renewal for venue staff, with lockout after five wrong passwords and request limits. Admins can list, create, rename, deactivate and anonymize cashier accounts; every employee can read their own profile and today's summary (counters stay at zero until lots and orders exist). A command creates the first admin of a venue, and a demo seed matches the mobile app's test logins.
**Technical details:** New public endpoints for login and token refresh, and role-gated `/v1/venue/me*` and `/v1/venue/staff*` endpoints, following docs/api/openapi.yaml. Database change: the first migration creates the `b2b` schema with venues, staff accounts and refresh tokens. New environment variables for the RS256 signing keys. CI now runs the backend tests against real PostgreSQL and Redis.
