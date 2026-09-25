# LaundryMan

### A clearer way to share campus laundry.

LaundryMan is a student-focused laundry platform for hostels and campuses. It brings machine availability, reservations, laundry progress, and day-to-day operations into one experience—so students spend less time guessing and operators have a clearer view of their machines.

## Why we built it

Shared laundry rooms often run on guesswork: students arrive to find machines occupied, wait without knowing when a cycle will end, or lose track of a booking. LaundryMan explores a more predictable experience, from choosing a time slot to following the cycle and knowing when to collect clothes.

## The experience

| For students | For operators |
| --- | --- |
| See machine availability and reserve a one-hour slot | Manage the machine fleet and availability |
| Follow a booking ticket and laundry-status timeline | Review bookings and operating policy |
| Receive timely in-app updates and contact support | See account, support, and controller status |

The web experience works across desktop and mobile screens. Behind it, an API and database keep bookings and machine information consistent across users. A connected-machine prototype explores how an ESP32 and NFC reader could bridge physical laundry equipment with the digital experience.

## Where the project stands

LaundryMan has a working web application with student and administrator views, server-backed bookings, account sessions, support tickets, and an experimental hardware integration. The physical controller has **not** been commissioned for live machine operation; its relay outputs remain disabled. Payment screens are illustrative and do not process transactions. Alerts currently appear in the app or browser, not as background push notifications.

The project is still a prototype. Identity verification, secure card enrollment, hardware safety validation, and broader production testing remain before a real campus rollout.

## Looking ahead

The aim is a dependable laundry experience that can scale from a small shared room to multiple buildings, with better visibility for students and useful operational insight for administrators. An Android app is not part of the current release, but may be considered after the web system is production-ready.

