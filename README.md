# LaundryMan

LaundryMan is a campus laundry booking and operations prototype. Students can view machine availability, reserve one-hour slots, follow booking status, and contact support. Administrators can manage machines, bookings, operating hours, and access through a separate console.

This repository contains a working web application and an experimental ESP32/PN532 controller. It is not a production-ready payment, identity, or physical access-control system.

## Current implementation

| Component | Implementation |
| --- | --- |
| Web client | HTML, CSS, and JavaScript; responsive student and admin views |
| API | Vercel Functions for authentication, bookings, support, NFC linking, and hardware synchronization |
| Persistence | Neon PostgreSQL for users, sessions, bookings, machines, support tickets, and audit events |
| Authentication | Registration-number/password and verified university Google sign-in; server-side sessions |
| Hardware prototype | ESP32, PN532 NFC reader, RTC, and MicroSD; BLE bridge through a supported browser |

The API and database—not browser storage—are intended to be authoritative for bookings and access decisions. The browser uses local storage for client-side state and preferences. Booking conflicts are protected by a database constraint. Hardware schedules use a signed protocol; controller installation and physical operation have not been validated in this repository.

## Product scope

- Students: machine status, slot booking, booking tickets and history, laundry progress display, in-app alerts, and support requests.
- Administrators: fleet and availability controls, booking oversight, operating policy, account visibility, and hardware-sync status.
- Controller prototype: NFC scans and event exchange through a nearby browser-admin bridge. Relay outputs are disabled by default pending commissioning.

Displayed laundry progress depends on backend and controller events. Browser alerts are not background push notifications. Charges shown in the booking flow are a prototype and do not process real payments.

## Development setup

1. Install a compatible Node.js runtime and the dependencies declared in `package.json`.
2. Copy `.env.example` to a local `.env` file and provide your own database, authentication, email, and hardware secrets. Never commit the populated file.
3. Provision a PostgreSQL database and configure the required environment variables in your deployment platform.
4. Serve the site and API together through the Vercel development environment. Opening `index.html` directly does not provide the API or database.

The required variables are documented in `.env.example`. Configure `ADMIN_EMAILS` with authorized university accounts for a new deployment; do not use example or personal addresses from source history as an access policy. Hardware firmware must be provisioned separately with matching secrets and tested on real equipment.

## Deployment and security status

This is a prototype. Do not use it for real student identity, paid transactions, or machine control until these controls are completed and independently tested:

- Verify university identity and registration ownership before account creation; remove any demo account and its sessions from deployed databases.
- Add durable login and email-verification rate limits, stronger password policy, account recovery, and abuse monitoring.
- Replace browser-supplied NFC UIDs with possession-proof card enrollment; authenticate BLE peers and controller-origin events.
- Commission wiring, isolation, relay interlocks, fail-safe behavior, and physical-device tests before enabling relay outputs.
- Add production monitoring, backups, accessibility and end-to-end tests, and real background notifications if required.

Keep deployment credentials in the hosting provider's secret store. Review administrator grants and database contents separately from this repository. Public source is inspectable by design; security must rely on verified identities, authorization, secret management, and tested server-side controls—not on hiding implementation details.

## Repository layout

```text
api/         Server-side endpoints and database access
firmware/    Experimental ESP32/PN532 controller
tests/       Automated checks
assets/      Shared visual assets
*.html       Student and administrator pages
app.js       Shared browser state and policy helpers
style.css    Application styles
vercel.json  Hosting routes
```

## Project status

LaundryMan is under active development. The web interface and API are implemented, but physical controller commissioning and several production security controls remain incomplete. The repository is provided for project review and collaboration; it should not be interpreted as evidence that the system has been certified or approved for production use.

An Android app is not part of the current release. It may be considered in the future after the web system is production-ready.

