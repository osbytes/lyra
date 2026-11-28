---
'lyra': patch
---

When Lyra can't write a session's changes to disk (the disk is full, the folder isn't writable, or another app holds the file), it now says so in Activity with the reason and a Retry button, keeps the changes in memory and keeps trying until they're saved, instead of logging it and losing them when you switch away. And if your settings file can't be read, or holds a "Keep audio" value Lyra can't use, Lyra no longer falls back to 30 days and deletes older recordings at startup: it keeps every recording until you choose again, and tells you.
