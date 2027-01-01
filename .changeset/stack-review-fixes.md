---
"zappi-wallet": patch
---

Fixes found by reviewing the inbox, request and chip work: a token the user keeps stays kept when it is replayed, and a waiting-limit cleanup no longer lets go of one being kept; a backup file is never dated before an answer it holds; the chip no longer stalls after the item behind its card goes away, the app-open look counts from when the chip first appears, and a request card's time is fresh and its Send is off once the request has expired; the request sheet blocks a second action while one is running, waits for the balance before calling it short, and leaves an expired request expired when cleared; a friend's token from a new mint reads as theirs; the request screen keeps focus and Esc. Unused code and text left behind by these features is removed.
