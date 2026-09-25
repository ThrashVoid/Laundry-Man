# LaundryMan

### Campus laundry, without the guesswork.

LaundryMan brings the shared laundry room into one connected experience. Students can see which machines are available, reserve a convenient time, follow their laundry, and get help when something goes wrong. Operators get a clearer picture of bookings, machines, and the day-to-day running of the space.

[![LaundryMan dashboard preview — watch the website demo](LaundryMan-dashboard.jpg)](https://github.com/Thrash-PRX/Laundry-Man/raw/refs/heads/replace-with-fixed-rich-motion-build/LaundryMan-demo.mp4)

**[Watch or download the website demo](https://github.com/Thrash-PRX/Laundry-Man/raw/refs/heads/replace-with-fixed-rich-motion-build/LaundryMan-demo.mp4)** · A guided look through the LaundryMan web experience. Repository access is required while the project is private.

## The problem we are solving

In a busy hostel, doing laundry can mean walking to the laundry room just to discover every machine is occupied. Even after finding one, students may have no reliable way to reserve a slot, know when a cycle should finish, or report a problem. Administrators face a different version of the same issue: limited visibility into availability, bookings, and machine condition.

LaundryMan is our attempt to make that shared space easier to use and easier to manage. It connects the student journey—from planning to collection—with the operational view needed to keep the room running.

## One journey, from booking to collection

1. **Plan around real availability.** Students see the machine fleet and choose an open one-hour slot instead of relying on a trip to the laundry room.
2. **Keep the booking in one place.** A booking ticket brings together the machine, reserved time, and current status, with history available for reference.
3. **Stay informed as the cycle progresses.** Status indicators, time information, and in-app alerts help students understand what needs attention and when to return.
4. **Get support without losing context.** Students can raise an issue, while the administrative view helps the team see bookings and machine availability together.

![LaundryMan booking interface](LaundryMan-booking.jpg)

## Built for both sides of the laundry room

| Student experience | Operations experience |
| --- | --- |
| Check machine availability before visiting | View and update the machine fleet |
| Reserve a slot and review booking history | See bookings and operating hours |
| Follow a booking ticket and laundry-status timeline | Monitor availability and controller connection |
| Receive in-app updates and contact support | Review accounts and support requests |

The web interface is designed for desktop and mobile use. Rather than treating the dashboard as the whole product, LaundryMan follows the complete flow: account access, machine discovery, reservation, status, support, and administration.

## The connected-machine idea

The software is paired with an experimental physical-device track. An ESP32 controller and NFC reader are being explored as the bridge between a reservation and a real machine. The aim is to let the system identify the right user and machine at the right time, then reflect physical activity back in the application.

That hardware connection is still a prototype. The controller is **not commissioned for live machine operation**, and relay outputs remain disabled pending firmware, electrical-safety, and on-device validation. We do not present a simulated screen as proof that a physical machine is safe to run.

## What works today

The current prototype includes student and administrator web views, server-backed bookings and account sessions, a machine fleet view, booking tickets and history, in-app alerts, and support flows. It also includes an experimental controller connection for development and testing. Together, these pieces demonstrate the intended end-to-end experience while leaving room for the physical system to mature.

Some boundaries are deliberate and important:

- Payment is a labelled prototype; it does **not** process real bank or UPI transactions.
- Alerts appear in the app or browser; background push delivery is not yet implemented.
- NFC security, hardware interlocks, relay commissioning, and full physical-device testing remain unfinished.
- The system is not ready to serve as the authority for real-world machine access or campus-wide deployment.

## Where we are heading

Our next milestone is to make the complete journey reliable beyond the demo: secure card verification, robust device communication, production-grade notifications, deeper booking controls, and validated hardware safety. Longer term, LaundryMan could support multiple hostels, machine-fault reporting, and operational insight that helps administrators improve availability rather than merely react to complaints.

LaundryMan is currently a **web-first prototype**. An Android app is not part of this release; it may be considered after the core web and connected-machine experience are ready for real deployment.

