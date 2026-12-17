# QuickFare Product Backlog

## Trello backlog (10 stories, 50 story points)

Board: https://trello.com/b/axTPqcPW/quickfare

| ID | User Story | Priority | Story Points | Sprint | Status |
|---|---|---|---|---|---|
| P-01 | As a passenger, I want to register with my phone number and an OTP so that I get my own QuickFare card. | Must | 5 | 1 | Done |
| P-02 | As a passenger, I want a QR code that refreshes so that a screenshot of my card cannot be used by someone else. | Must | 5 | 1 | Done |
| P-03 | As a passenger, I want to recharge online with eSewa or Khalti so that I do not need cash. | Must | 8 | 1 | Done |
| P-05 | As a passenger, I want to link a physical card so that a family member without a phone can travel. | Should | 3 | 1 | Done |
| P-04 | As a passenger, I want to see my trip history so that I can check what I paid. | Must | 3 | 2 | Done |
| C-01 | As a conductor, I want a Next Stop button so that the system knows where the bus is without GPS. | Must | 3 | 2 | Done |
| C-07 | As a conductor, I want one scan to record tap-in or tap-out so that boarding is quick. | Must | 8 | 2 | Done |
| A-01 | As an admin, I want to manage routes and stops with distances so that fares can be calculated. | Must | 5 | 2 | Done |
| A-02 | As an admin, I want to set fare rules so that fares follow the official rate. | Must | 5 | 2 | Done |
| E-01 | As the system, I want to close forgotten tap-outs with a penalty so that journeys do not stay open. | Must | 5 | 2 | Done |

## Detailed story list (59 stories)

Priority: M = Must Have, S = Should Have, C = Could Have.

| Epic | Purpose | Stories |
|---|---|---|
| E1 Accounts and Access | Let passengers and staff register, log in and use the site in Nepali or English. | P-01, P-02, P-14, C-01 |
| E2 Cards and Card Applications | Issue, apply for, link, block and replace digital and printed QuickFare cards. | P-03, P-08, P-09, P-10, P-11, P-16, A-04, A-06 |
| E3 Wallet and Payments | Keep an exact balance, accept online and cash recharges, and record every transaction. | P-04, P-05, P-07, P-12, A-07, A-08, E-03, E-05 |
| E4 Journeys (Tap-In and Tap-Out) | Run the conductor's validator and record each journey from boarding to exit. | P-06, C-02 to C-11, E-01, E-02, E-04 |
| E5 Fares, Discounts and Free Rides | Calculate fares by distance and apply student, senior and free-ride rules fairly. | A-02, C-12, F-01 to F-03, F-07 to F-11 |
| E6 Bus Tracking | Show live bus positions, arrival estimates and crowding on a map. | P-15, C-13, A-14 |
| E7 Administration and Reports | Manage routes, vehicles and staff, resolve disputes, and report on revenue. | P-13, A-01, A-03, A-05, A-09 to A-13 |
| E8 Multi-Operator Settlement | Split collected fares between bus companies and give each company its own view. | F-04, F-05, F-06 |
