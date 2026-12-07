# Changelog

All notable changes to this project, newest first. Entries are grouped by UTC date.

## 2026-12-07

### Add staff management and manual draft lots to the mobile app — 08:15 UTC

**Summary:** Admins can now add, switch off and anonymize cashiers in the app, and staff can add a lot by hand with a photo from the phone gallery.
**Details:** New «Персонал» section in admin settings: list of cashiers with status, a switch to turn sign-in on or off (with confirmation), «Додати касира» with name, login and a temporary password of at least 12 characters, and a cashier screen that anonymizes the person on request. «Нова чернетка» now takes a gallery photo, pickup time, regular and new price. Icons beside text are centred.
**Technical details:** Four new admin-only screens and one reworked draft screen in the mobile app. Data still comes from the built-in mock that mirrors the `/v1/venue/staff` API contract; no server, database or deployment changes.

## 2026-12-05

### Add staff login and roles to the backend — 17:13 UTC

**Summary:** Cashiers and admins can now sign in to the server, and each role only sees what it is allowed to.
**Details:** Adds sign-in and session renewal for venue staff, with lockout after five wrong passwords and request limits. Admins can list, create, rename, deactivate and anonymize cashier accounts; every employee can read their own profile and today's summary (counters stay at zero until lots and orders exist). A command creates the first admin of a venue, and a demo seed matches the mobile app's test logins.
**Technical details:** New public endpoints for login and token refresh, and role-gated `/v1/venue/me*` and `/v1/venue/staff*` endpoints, following docs/api/openapi.yaml. Database change: the first migration creates the `b2b` schema with venues, staff accounts and refresh tokens. New environment variables for the RS256 signing keys. CI now runs the backend tests against real PostgreSQL and Redis.
