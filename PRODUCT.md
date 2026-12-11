# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

RoomMate serves people sharing a flat who coordinate chores, groceries, and shared bills. Household members use it to see their responsibilities, share work, shop for the flat, and settle what they owe. Household administrators set up the flat, invite roommates, and manage shared rules and recurring work.

## Product Purpose

Give a flat one place to see what needs doing, who is responsible, and what needs to be paid. A roommate should be able to identify their next chore or payment and follow it through to completion. The household should be able to see how work and costs were shared.

## Positioning

RoomMate connects work and spending where they happen together. A recorded grocery trip can update the shopping list, create a linked expense, and submit the grocery chore for verification. Chore points track approved work in a separate record from money owed.

## Operating Context

RoomMate runs in the browser and can be installed as a web app on supported devices. Household data requires an internet connection. Schedules, due dates, and quiet hours use the flat's time zone. Roommates join through a household invitation.

## Capabilities and Constraints

- Each account can belong to one active household. A household supports up to six active roommates and keeps at least one active administrator.
- Chores can recur, rotate, be swapped, or be reassigned when a roommate is unavailable. A household can choose its review policy. Chore points are awarded after approval.
- Members share grocery lists, log shopping trips, split expenses, and record payments in INR. UPI opens the member's payment app with payment details. When a payer reports a payment, the recipient confirms receipt before it changes the shared balance.
- The inbox and optional device notifications carry relevant updates. Personal expenses stay private to their owner. Access to household records follows membership and role.
- Administrators can switch to Member view while continuing to see their own chores. The switch applies in the current browser and preserves their administrator role.
- Administrators choose whether Groceries, Expenses, Notice board, Contributions, and Availability are available for their own flat. Turning a feature off hides it and its records. Turning it back on restores access to those records.

## Brand Commitments

Use the name **RoomMate** and the product terms **household**, **roommate**, **member**, and **administrator**. The public copy refers to the shared home as a **flat** and describes chores and payments using everyday language.

## Evidence on Hand

- The [readme](README.md) describes current household, notification, and expense workflows.
- The [implementation plan](IMPLEMENTATION_PLAN.md) records functional constraints and verification.
- The [landing page source](src/app/page.tsx) uses Maple House as sample content. The [app icons](public/icons) are existing RoomMate assets.

## Product Principles

- Show who owns a chore, when it is due, and what action is available when plans change.
- Tie chore credit to verified work and show payments at the stage they have actually reached.
- Connect shopping, spending, and chore records when they come from the same trip.
- Keep household settings with the flat and personal records with the person they belong to.
