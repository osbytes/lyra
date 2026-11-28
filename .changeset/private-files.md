---
'lyra': patch
---

On macOS and Linux, Lyra's own files (session audio and documents, saved voices, the search index and API keys, and notes in the default `~/.lyra` folder) are now readable only by your account, and folders from earlier versions are tightened at startup; on a shared computer other accounts could read them before. Saved voices and API keys are now written durably, so a power cut right after saving can't empty them. Settings now says the built-in summary model is for non-commercial use only, with a link to its licence, and the README says when Lyra goes online (model downloads and the update check).
