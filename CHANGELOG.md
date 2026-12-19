# Changelog

## 0.1.2 — 2026-12-20

- Dev-Container (`Dockerfile`): das Aktualisieren der Systempakete ist wieder die erste Anweisung nach `FROM`; die
  `ARG`-Zeilen stehen danach (Prüfung der Systempakete aus my-claude-template, `pruefe-systempakete.sh`).

## 0.1.1 — 2026-12-19

- Repo öffentlich; die CI läuft jetzt auch beim Versions-Tag (`v*`), nicht nur von Hand. Einbinden im README per
  HTTPS statt SSH.

## 0.1.0 — 2026-12-19

Gerüst des Kits: TypeScript-Paket `node-service-kit` (ESM, strict, `dist/` entsteht beim Einbinden per `prepare`) mit
einem Export, `version`, einem Test, der das Paket importiert, Quality Gate im Dev-Container und CI von Hand.
