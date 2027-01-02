---
"zappi-wallet": patch
---

Let a friend whose relays do not overlap mine find where to send. My relay lists (10002 and 10050) now also go to the discovery relay (purplepag.es), and only those two kinds. They are sent on the first start and whenever the set of relays changes (a reorder sends nothing), after the new relays are connected. This replaces the republish that ran before the new relays were connected.
