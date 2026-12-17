# Security and privacy

Use the repository Security tab to report a vulnerability privately. If private reporting is unavailable, request a private contact channel in an issue without disclosing details. Redact logs and use invented data.

The static demo runs locally in the browser. The operational dashboard is intended for a trusted, single-user machine. Keep it on loopback. Never forward its ports to the internet. Review optional integrations before enabling network access.

Keep local history, user messages, geolocation, certificates, TV builds, host configuration, tokens and signing material out of Git. Inspect staged diffs and run Gitleaks before pushing. CI runs after upload. Rotate any exposed credentials immediately and treat published files as permanent.
