# node-service-kit

TypeScript-Paket `node-service-kit` mit den Bausteinen der Node-Services aus den Microservice-Projekten von
`my-claude-template` — das Node-Gegenstück zu `go-service-kit`, `php-service-kit` und `python-service-kit`. Geplant:
Messaging und Observability. Bisher steht nur das Gerüst: das Paket mit einem einzigen Export, `version`. Lizenz: MIT
(`LICENSE`).

Node ≥ 26, ESM, TypeScript strict.

## Einbinden

Das Paket liegt nicht auf npm; ein Service holt es direkt aus dem Git-Repo, in einer Version `vX.Y.Z`:

```sh
npm install git+https://github.com/ingogascher/node-service-kit.git#v0.1.1
```

Das schreibt in `package.json`:

```json
"dependencies": {
  "node-service-kit": "git+https://github.com/ingogascher/node-service-kit.git#v0.1.1"
}
```

Das Repo enthält kein `dist/`: beim Einbinden klont npm das Tag, installiert die Entwicklungsabhängigkeiten und führt
das Skript `prepare` aus, das mit `tsc` `dist/` baut (`index.js` mit `index.d.ts`). Der Verbraucher braucht dafür nichts
weiter; `exports` in `package.json` verweist auf dieses `dist/`.

```ts
import { version } from 'node-service-kit';
```

## Quality Gate

Alles läuft im Dev-Container (`make dev-up` baut ihn mit den Paketen aus `package-lock.json`, `make dev-down` entfernt
ihn), nie mit lokalem Node.

| Befehl            | Was                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------- |
| `make quality`    | komplettes Gate: cs → audit → tests — vor jedem Push und jedem Tag                      |
| `make quality-ci` | dasselbe Gate wie in der CI: veraltete Abhängigkeiten warnen nur                        |
| `make cs-fast`    | schnelle Prüfung ohne Typprüfung und Tests (lint, complexity, duplication)              |
| `make test-namen` | Namen je Clone: alles, was `make` anlegt, trägt die Kennung des Clones (ohne Container) |
| `make format`     | Lint-Befunde und Format korrigieren (eslint, prettier)                                  |
| `make build`      | `dist/` bauen (`tsc`), dasselbe wie `prepare`                                           |
| `make lock`       | `package-lock.json` nach einer Änderung an `package.json` nachziehen                    |
| `make help`       | alle Ziele                                                                              |

Die Schritte: `lint` (eslint recommended-type-checked, prettier, hadolint), `typecheck` (`tsc --noEmit`, strict),
`complexity` (eslint: Komplexität 10, Verschachtelung 3), `dead-code` (knip), `duplication` (jscpd, Schwelle 0 %),
`deps-audit` (`npm audit`, Laufzeit-Abhängigkeiten, ab high), `secrets` (gitleaks über die Historie), `outdated`
(`scripts/outdated.ts`: direkte Abhängigkeiten hinter der neuesten Version, die mindestens 7 Tage alt ist),
`test-unit` (vitest mit Abdeckung), `coverage` (Untergrenze in `scripts/coverage.ts`). `architecture`, `policy`,
`test-integration`, `test-contract` und `test-e2e` entfallen vorerst; `make` nennt je den Grund.

Ändert sich `package.json`, zieht `make lock` die Lock-Datei nach; danach baut das nächste `make quality` den
Dev-Container neu. `.npmrc` nimmt nur Versionen, die mindestens 7 Tage veröffentlicht sind.

Die CI (`.github/workflows/ci.yml`) fährt `make quality-ci` beim Versions-Tag (`v*`) und von Hand.
