# Dellivery NDR rescue pilot

## Users and current process

Ritu owns last-mile outcomes, Fatima leads the 40-person Gurugram NDR desk, and Karan owns TMS integration. Couriers need the latest instructions on their next run. D2C brands bear ₹150–₹200 per RTO. Customers need a quick, understandable way to correct delivery details or decline contact.

About 18% of COD orders fail on the first attempt. The desk calls from a spreadsheet and reaches about 35%, often after return processing has started. The TMS exposes a paginated feed and a lossy webhook. The pilot should contact customers within 30 minutes, collect a confirmed resolution, and write it to the TMS. Desk staff need a shared timeline and the ability to take over.

## Measures

| Measure | Definition | Pilot target |
| --- | --- | --- |
| RTO rate | Pilot-brand RTO shipments / eligible pilot shipments, using an agreed observation window | Below 24%, from 31% |
| Re-attempt success | Delivered re-attempts / completed re-attempts | Above 70% |
| Time to resolve | Median time from NDR to confirmed outcome recorded in TMS | Under 2 hours |
| Contact latency | Time from failed attempt to first outbound message | Within 30 minutes |
| Cost per rescued shipment | Attributable pilot operating cost / shipments delivered after intervention | Ops asks for a case if above ₹10 |

Track contacted, replied, resolved, scheduled, delivered, opted out and escalated separately. A scheduled attempt is not a delivered rescue. Confirm the baseline cohort, delivery observation window, cost allocation and attribution with Ops before reporting impact. Use a comparable control or historical cohort to estimate incremental RTO reduction.

## Scope and boundaries

In scope are English, Hindi, Hinglish and Tamil chat, a one-reminder policy, confirmed re-attempts, address correction with serviceability, prepaid requests, explicit RTO, opt-out, human takeover and TMS audit history. Re-attempt dates are today through three days ahead in IST, excluding Sundays. Slots are morning, afternoon and evening. The TMS sends the prepaid payment link.

The first release excludes voice, autonomous refunds or discounts, payment collection, unconfirmed changes, and production rollout across all brands. No customer phone numbers or addresses may enter third-party AI logs. STOP requires TMS opt-out and suppression of further messages. Brand-specific policies need owner review.

## Risks and mitigations

- Dropped webhooks and repeated events → polling with durable deduplication.
- Lost write responses and flaky TMS → stable idempotency keys, reconciliation and bounded retries.
- Incorrect addresses or dates → validate required fields, serviceability and IST calendar rules before writing.
- Ambiguous refusals, abusive messages or silence → clarify when appropriate, close politely, or hand to the desk after one reminder.
- Incorrect language or disclosure of personal data → detect language from customer turns, minimize prompt inputs and mask logs.
- Uncertain delivery attribution → distinguish action completion from eventual delivery and report the measurement window.
