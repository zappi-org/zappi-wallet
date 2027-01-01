---
"zappi-wallet": patch
---

fix(payout): a scanned or pasted bitcoin address in the uppercase form wallets print into QR codes (`BITCOIN:BC1Q...?AMOUNT=...`) now fills the payout form as the canonical lowercase address and keeps its amount; BIP21 parameter names are matched case-insensitively
