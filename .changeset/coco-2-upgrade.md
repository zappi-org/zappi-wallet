---
"zappi-wallet": minor
---

feat(cashu): upgrade `@cashu/coco-core` and `@cashu/coco-indexeddb` to 2.0.1 (cashu-ts 5.0.0-rc.4). The SDK's `Amount` is flattened to `number` at the `modules/cashu` boundary, mint/melt quotes and operations use the 2.0 `quotes.*`/`ops.*` API, and redeeming a mint quote now joins the SDK's auto-claim instead of racing it.

fix(storage): `@cashu/coco-indexeddb` 2.0.0 could not upgrade a 1.0.1 database (v28 changes the primary key of `coco_cashu_melt_quotes`, which Dexie rejects), so existing wallets would show a zero balance. 2.0.1 re-keys the table through a legacy copy, so no local patch is needed. This upgrade is one-way: do not roll back to a 1.0.1 build once users have upgraded.

feat(ui): if wallet storage still fails to open, show a blocking `WalletStorageError` (retry and contact support, no logout or wipe) instead of an empty wallet, and count it as `coco_db_upgrade_failed`.
