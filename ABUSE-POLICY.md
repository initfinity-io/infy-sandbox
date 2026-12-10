# Abuse policy for packs and registries

This policy covers the official pack registry. Third-party registries set their own.

## What is not allowed

- Malware, credential theft, data exfiltration or any pack that does more than its declaration says.
- Packs that impersonate another author, an official pack or a company (typosquatting, deceptive names or descriptions).
- Spam, scams, illegal content and infringement of others' rights.
- Attempts to evade review, for example publishing a benign version and changing behavior later, or adding capabilities in a patch or minor release.
- Abuse of the registry itself: credential stuffing, scraping that degrades service, unreasonable load.

## Reporting

Use the report form on any pack page, or email abuse@initfinity.io. Include the pack name and version, what you saw and how to reproduce it. Do not include other people's personal data. Security vulnerabilities in our own software go through `SECURITY.md`.

The report form collects: pack and version, category (malware, impersonation, spam, rights, other), description, evidence (links or files), and an optional contact address.

## What we do

Times are targets, not guarantees.

| Situation | Action | Target time |
|---|---|---|
| Confirmed malware or credential theft | Ban the version (and the author if intentional); hosts see `banned: true` | Target 72 hours from the report, sooner when active harm is clear |
| Impersonation or deceptive naming | Remove or rename the pack | 5 business days |
| Policy violation, not harmful | Warn the author and give a fix window; remove if not fixed | 14 days |
| Rights claim | Process under our takedown procedure | As the law requires |

We may ban first and investigate afterwards when users are at risk. Bans are never silent: the pack page shows that a version was banned and the reason category.

## Appeals

An author may appeal once, by replying to the notice within 30 days. A reviewer who was not involved in the first decision answers within 14 days. The result is final for that incident.

## Decision log

We publish a log of bans, removals and appeals with the date, pack, category and outcome. Personal data and details that would help an attacker are left out. Each log entry has a stable id.

## Good faith

Reporters acting in good faith are protected as described in `SECURITY.md`. Reporting the same issue falsely or repeatedly to harass an author is itself abuse.
