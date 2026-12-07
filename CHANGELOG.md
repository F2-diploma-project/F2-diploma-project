# Changelog

All notable changes to this project, newest first. Entries are grouped by UTC date.

## 2026-12-07

### Fix dead ends and lost work when leaving screens — 13:23 UTC

**Summary:** The app no longer leaves you stuck on a loading or failed lot screen, and it asks before throwing away unsaved work.
**Details:** The lot screen always shows a Back button and a "Try again" button if it fails to open. Closing "Found in photo" with unchecked items, or leaving a lot or menu item with unsaved edits, now asks for confirmation. After saving or publishing, the Back gesture no longer returns to an old results screen. The camera shows a progress message while the photo is sent.
**Technical details:** Mobile app only: no API, schema or deployment changes. New reusable confirmation dialog; navigation after save/publish now returns to the existing Lots tab instead of stacking a second copy.

## 2026-12-05

### Add staff login and roles to the backend — 17:13 UTC

**Summary:** Cashiers and admins can now sign in to the server, and each role only sees what it is allowed to.
**Details:** Adds sign-in and session renewal for venue staff, with lockout after five wrong passwords and request limits. Admins can list, create, rename, deactivate and anonymize cashier accounts; every employee can read their own profile and today's summary (counters stay at zero until lots and orders exist). A command creates the first admin of a venue, and a demo seed matches the mobile app's test logins.
**Technical details:** New public endpoints for login and token refresh, and role-gated `/v1/venue/me*` and `/v1/venue/staff*` endpoints, following docs/api/openapi.yaml. Database change: the first migration creates the `b2b` schema with venues, staff accounts and refresh tokens. New environment variables for the RS256 signing keys. CI now runs the backend tests against real PostgreSQL and Redis.
