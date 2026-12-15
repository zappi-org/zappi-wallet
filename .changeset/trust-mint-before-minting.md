---
"zappi-wallet": patch
---

fix(cashu): trust the mint before minting a quoted deposit, so an npubcash deposit minted on a mint this wallet has never used is claimable instead of failing with UnknownMintError
