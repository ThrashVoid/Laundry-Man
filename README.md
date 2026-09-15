# 🧺 SLWS — Smart Laundry Working System

> A campus laundry experience that makes machine availability, time-slot booking, and laundry operations simple, visible, and ready to grow into a connected hardware system.

![Status](https://img.shields.io/badge/status-prototype-1684ff?style=flat-square)
![Platform](https://img.shields.io/badge/platform-web%20%E2%86%92%20Android-0a6cff?style=flat-square)
![Storage](https://img.shields.io/badge/storage-localStorage-e7f4ff?style=flat-square)
![Hardware](https://img.shields.io/badge/hardware-ESP32%20%2B%20PN532-f6c453?style=flat-square)

## ✨ What is SLWS?

SLWS is a student-focused laundry booking system for campus or hostel environments. Students can see machine availability, choose an available slot, and manage their booking. Administrators can manage users, machines, bookings, and operating rules from a dedicated console.

The current build is a polished, local-first prototype. It is deliberately structured so the UI can later connect to a real backend, ESP32 controller, and PN532 NFC reader without rebuilding the product experience.

## 🚀 Current capabilities

### Student experience

- Animated **SLWS opening screen**: *Smart Laundry Working System*
- Registration-number and Wi-Fi-password login
- Student registration with email capture
- Responsive dashboard for phones, tablets, and desktop
- Live local machine-status display
- One-hour booking slots from **8:00 AM to 6:00 PM**
- Booking conflict and duplicate-booking protection
- Sunday maintenance policy with booking blocked on Sundays
- Active booking token and recent booking summary
- Live five-step laundry tracking from booking through collection
- Action alerts for NFC deadlines, slot readiness, active cycles, completion, and no-shows
- Booking tickets with machine, date, time, weight, charges, and copyable support token
- Account actions: **Switch user** and **Logout**
- Built-in **Support** page for booking, machine, account, and NFC complaints
- Prefilled support-email handoff, including the student’s registration number and reply-to email

### NFC and hardware boundary

- Student ID card linking is required before booking for real student accounts.
- The supplied `student` / `student` demo account is intentionally NFC-exempt for UI testing.
- Until the ESP32 + PN532 bridge is installed, the app reports a reader connection failure and does **not** fake a successful card link.

### Admin console

- Machine status and maintenance control
- Machine add/remove controls and availability notes
- Student account visibility and management
- Booking visibility, cancellation, and cancelled-booking cleanup
- Configurable opening/closing hours
- Configurable Sunday maintenance policy

## 🧩 Technology today

| Area | Current implementation |
| --- | --- |
| Frontend | HTML, CSS, and vanilla JavaScript |
| Motion | CSS animations + lightweight `requestAnimationFrame` / Web Animations API helpers |
| State | Browser `localStorage` |
| Authentication | Local demo authentication |
| Booking data | Local browser data |
| Student support | Secure Vercel Function + Resend delivery |
| Hardware | Planned ESP32 + PN532 integration |

## 🗂️ Project structure

```text
├── index.html       # SLWS opening screen and student login
├── signup.html      # Student registration and card-linking entry point
├── dashboard.html   # Student dashboard and machine overview
├── booking.html     # Date and slot selection / booking confirmation
├── support.html     # Student complaint and support-email handoff
├── admin.html       # Local administrator console
├── assets/
│   └── slws-logo.svg # Reusable SLWS washer logo / mailbox profile image
├── app.js           # Shared local data, policies, and session helpers
├── script.js        # Login behavior
├── motion.js        # Lightweight UI motion system
└── style.css        # Responsive liquid-glass design system
```

## ▶️ Run locally

No package installation is required.

1. Clone or download this repository.
2. Open `index.html` in a modern browser, or serve the folder through any simple static web server.
3. Use the app in a fresh browser profile when testing first-run or local-storage behavior.

> **Note:** `localStorage` is per browser/device. Clearing browser site data resets locally created accounts, bookings, machine settings, and sessions.

## 📨 Student support

Students can select **Need help? Contact support** from the dashboard or booking page. The Support page collects their reply-to email, topic, and issue details, then sends the request directly to the support inbox through a server-side Vercel Function.

The support inbox address is not displayed in the app UI. The student email is set as the email’s Reply-To address, so administrators can reply directly from the received message.

To enable delivery, connect the Resend Vercel Marketplace integration and make sure `RESEND_API_KEY` is available to the project. The sender address is `support@slws.app`; its domain must be verified in Resend before real support emails can be delivered.

`assets/slws-logo.svg` is the reusable SLWS logo for the support mailbox or other project profiles.

## 🧪 Demo access

| Role | Registration number | Password | Notes |
| --- | --- | --- | --- |
| Student | `student` | `student` | NFC-exempt demo account |
| Administrator | `1234` | `1234` | Local demo administrator |

These credentials exist only for prototype testing. They must be removed in favor of server-side authentication before production use.

## 🔐 Important prototype limitations

This version intentionally has **no production backend**. Browser data can be changed by someone with access to the same browser profile, so it must not be used as the authority for real booking, identity, or access-control decisions.

Before a campus deployment, move authentication, booking validation, administrator permissions, and card-UID verification to a backend service.

## 🛣️ Product roadmap

### Phase 1 — Finish the web prototype

- [x] Student registration and login
- [x] Admin management console
- [x] One-hour booking rules and Sunday maintenance
- [x] Mobile-friendly responsive UI
- [x] SLWS opening experience and account switching
- [x] Student support form with secure, direct email delivery
- [ ] Booking-history view and cancellation flow for students
- [ ] Clear loading, empty, error, and offline states across every page
- [ ] Accessibility audit: keyboard navigation, contrast, screen-reader labels
- [x] Light professional visual theme and responsive tracking ticket
- [x] In-app and opt-in browser alerts derived from authoritative booking status

### Phase 2 — Real data and security

- [ ] API service and PostgreSQL database
- [ ] Server-side registration, login, password hashing, and sessions
- [ ] Role-based access control for students and administrators
- [ ] Transaction-safe booking conflict checks
- [ ] Audit log for machine, policy, and booking changes
- [ ] Email verification, password reset, and account recovery
- [ ] Support-request rate limiting and support-ticket tracking
- [ ] Centralized maintenance calendar and announcements

### Phase 3 — ESP32 + PN532 integration

- [ ] Connect ESP32 controller to the network securely
- [ ] Read student-card UIDs using PN532
- [ ] Register and verify card-to-student links through the backend
- [ ] Replace the current reader-failure placeholder with a verified bridge call
- [ ] Display real machine telemetry and availability
- [ ] Record machine cycles, faults, maintenance state, and usage history
- [x] Protocol-2 signed schedule transport and explicit protocol-1 upgrade warning

### Phase 4 — Android app

- [ ] Package the web experience with **Capacitor**
- [ ] Build and sign the Android application in Android Studio
- [ ] Add native Bluetooth/Wi-Fi support where required for ESP32 communication
- [ ] Add push notifications for booking reminders and maintenance updates
- [ ] Add secure mobile session storage and offline-friendly views
- [ ] Publish an Android App Bundle when production readiness is complete

### Phase 5 — Operations and scale

- [ ] Deploy a secure API and managed database
- [ ] Add monitoring, error reporting, backups, and rate limits
- [ ] Support multiple hostels, buildings, machine groups, and campuses
- [ ] Add machine utilization analytics and maintenance forecasting
- [ ] Add payment or credit workflows if the institution requires them

## 🧠 Intended architecture

```text
Student Web / Android App
          │
          ▼
Secure API + Authentication + Booking Service
          │
          ├──────────► PostgreSQL database
          │
          └──────────► ESP32 bridge ──► PN532 NFC reader / machine telemetry
```

The backend—not the browser—will be the source of truth for identity, card verification, booking conflicts, machine state, and admin permissions.

## 🤝 Contributing

1. Create a feature branch.
2. Keep UI changes responsive from small Android screens through desktop.
3. Do not replace real integrations with hardcoded demo responses.
4. Preserve the booking policy and existing data contracts unless the change deliberately migrates them.
5. Test login, registration, Sunday blocking, booking conflicts, admin access, and account switching before opening a pull request.

---

Built for a smoother campus laundry routine. 💙

## Secure booking + hardware deployment

Bookings are backed by Neon Postgres and protected by one active reservation per machine, date, and start time. Configure `DATABASE_URL`, `SESSION_SECRET`, `NFC_HMAC_SECRET`, `HARDWARE_SYNC_SECRET`, `GOOGLE_CLIENT_ID`, `RESEND_API_KEY`, and `OTP_SECRET` in Vercel before deployment.

Google-authenticated administrators are allowlisted through `ADMIN_EMAILS`; the legacy `1234 / 1234` administrator login has been removed. The production BLE controller target is [firmware/slws_secure_controller/slws_secure_controller.ino](firmware/slws_secure_controller/slws_secure_controller.ino). It requires an ESP32, PN532, MicroSD card, DS3231 RTC, and correctly rated isolated relay modules. The SD card caches signed schedules and relay/no-show events; Neon remains the booking authority.
