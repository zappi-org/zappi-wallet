---
"zappi-wallet": patch
---

A relay that could not be reached no longer counts as having taken a message, so a send to relays that are all down is reported as failed instead of delivered.
