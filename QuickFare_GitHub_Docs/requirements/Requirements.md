# QuickFare Requirements

Priority: High = Must Have, Medium = Should Have, Low = Could Have. Story IDs refer to the detailed story list in Product_Backlog.md.

## Functional requirements

| ID | Requirement | Priority | Stories |
|---|---|---|---|
| FR-01 | The system shall let a passenger register with name, phone number and password, verified by a one-time password (OTP). It shall refuse a phone number that is already registered and a wrong or expired OTP, and create a digital QuickFare card with a balance of Rs. 0. | High | P-01 |
| FR-02 | The system shall let users log in with phone number and password, show or hide the password while typing, stay logged in, log out, and reset a forgotten password through OTP. | High | P-02 |
| FR-03 | The system shall provide an online application form to request a physical QuickFare card for the applicant or a family member, let an admin approve or reject it with a reason, and link the issued card to the applicant's account. | High | P-16, A-04 |
| FR-04 | The system shall show the passenger a QR code that refreshes every 30 seconds with a countdown, and reject codes older than 45 seconds or already used. | High | P-03, E-02 |
| FR-05 | The system shall show card details and a live balance that matches the transaction ledger to the paisa. | High | P-04 |
| FR-06 | The system shall let a passenger add balance online through eSewa or Khalti, credit each successful payment only once, and leave the balance unchanged when a payment fails or is cancelled. | High | P-05, E-03 |
| FR-07 | The system shall let a cashier or admin find a card by number or phone, add a cash recharge up to the maximum balance of Rs. 5,000 and print a receipt. | High | A-07 |
| FR-08 | The system shall issue printed QR cards with a card number for passengers without smartphones, generated in batches with unguessable codes. | High | P-11, A-04 |
| FR-09 | The system shall let a passenger or admin block a lost card immediately, unblock it, and replace it with a new digital card, moving the balance with two TRANSFER entries; a linked family card can also be unlinked. | High | P-08, P-10, A-06 |
| FR-10 | The system shall let a user link a family member's physical card using its card number and activation code, view its balance and trips, and top it up remotely. | Medium | P-09 |
| FR-11 | The system shall let a conductor start a bus run by choosing vehicle, route and direction, allow only one active run per vehicle, and move through stops with Next Stop and Undo buttons. | High | C-01 to C-04 |
| FR-12 | The system shall scan a card QR code with the device camera, or accept a typed card number checked by its check digit, and decide automatically whether the scan is a tap-in or a tap-out; the conductor can also choose a scan mode (automatic, tap-in only or tap-out only). | High | C-05, C-07, C-09 |
| FR-13 | The system shall show a green or red result with sound after every scan, including the reason for any rejection. | High | C-06, C-12 |
| FR-14 | The system shall not charge twice when the same card is scanned again within 10 seconds or when a scan request is retried on a weak network. | High | C-08, E-04 |
| FR-15 | The system shall calculate the fare from the distance between the boarding and exit stops using the base fare, per-km rate, minimum and maximum fare and rounding rule in force on that date. | High | A-02 |
| FR-16 | The system shall deduct the fare at tap-out and record every recharge, fare, penalty, refund, adjustment and transfer with its running balance. | High | P-07 |
| FR-17 | The system shall refuse boarding when the balance is below Rs. 20, show the required amount with a recharge link, and allow an overdraft of up to Rs. 30 when the balance is slightly short at exit. | High | P-12, E-05 |
| FR-18 | The system shall close forgotten tap-outs with a Rs. 45 penalty when the trip ends, when the card boards another bus, or after 3 hours, and let the passenger correct the exit stop up to 2 times a month within 7 days; refunds above Rs. 30 need admin approval. | High | C-11, E-01, F-10, F-11 |
| FR-19 | The system shall let students and senior citizens apply for a discount by uploading an ID, let an admin approve or reject it, and apply the approved discount automatically. | Medium | F-07, F-08, F-09 |
| FR-20 | The system shall show trip history and let a passenger report a problem with a trip, which an admin can resolve or refund. | High | P-06, P-13, A-09 |
| FR-21 | The system shall show buses on a live map with route lines, estimated arrival times and crowding (green below 50 percent full, orange up to 85 percent, red above), using the conductor phone's location where shared and the last stop otherwise. | Medium | P-15, C-13, A-14 |
| FR-22 | The system shall let admins manage operators, routes, stops with cumulative distances, vehicles and conductors. | High | A-01, A-03 |
| FR-23 | The system shall give one free ride per day after a passenger's daily spending reaches a set amount. | Medium | F-01, F-02, F-03 |
| FR-24 | The system shall provide card lookup, a dashboard, filterable reports exported to CSV or PDF, and alerts for suspicious card use. | High | A-05, A-10, A-11, A-12 |
| FR-25 | The system shall record every admin action in an audit log that cannot be edited or deleted. | High | A-13 |
| FR-26 | The system shall record the operator of each journey, create a daily revenue settlement for each bus company, and give each operator a portal limited to its own data. | Low | F-04, F-05, F-06 |
| FR-27 | The system shall let users switch passenger screens between Nepali and English. | Medium | P-14 |
| FR-28 | The system shall provide a Help page that explains how to use the card, tap in and out, and recharge. | Low | - |

## Non-functional requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-01 | Usability | Buttons on passenger and conductor screens shall be at least 48 px tall, balances shall be shown in large numbers, and the validator shall use a high-contrast layout readable in sunlight. |
| NFR-02 | Performance | A scan result shall appear within about 1.5 seconds on a 4G connection, and a new balance shall appear on the passenger's screen within a few seconds. |
| NFR-03 | Reliability | All money shall be stored as whole paisa, every balance change shall go through one database transaction, and a card's balance shall always equal the last running balance in its ledger. |
| NFR-04 | Security | Access shall be limited by role (passenger, conductor, cashier, admin, operator manager) in the database itself; QR codes shall be signed and expire; printed card codes shall be stored only as hashes; all traffic shall use HTTPS. |
| NFR-05 | Responsiveness | Passenger and conductor pages shall work from small phone screens upwards, and admin pages shall work on laptops and desktops. |
| NFR-06 | Maintainability | Fare, discount and free-ride rules shall be stored as settings with effective dates instead of being written into the code, and database changes shall be kept as migration files in Git. |
| NFR-07 | Compatibility | The website shall work in Chrome on Android, Safari on iPhone and current desktop browsers. Camera scanning and location sharing shall be served over HTTPS, which browsers require for location access (Chrome for Developers, 2016). |
| NFR-08 | Cost | The system shall run on free hosting and database plans during development and the course demonstration. |

## Requirement gathering techniques

- **Document and system analysis:** London's Oyster and contactless payment, Hong Kong's Octopus, Japan's Suica and Singapore's distance-based fares.
- **Domain research:** news and policy reports on Kathmandu buses and the 45% student and 50% senior discounts.
- **Brainstorming:** team discussions (Mahboob Alym proposed the idea and first stories; Archit Tiwari added features).
- **User stories:** each need written as a story with an ID, priority and acceptance criteria, grouped into epics.
- **Modelling and prototyping:** UML diagrams and screen-by-screen review of the working website.
