# node-service-kit

TypeScript-Paket `node-service-kit` mit den Bausteinen der Node-Services aus den Microservice-Projekten von
`my-claude-template` — das Node-Gegenstück zu `go-service-kit`, `php-service-kit` und `python-service-kit`. Lizenz: MIT
(`LICENSE`). Jeder Baustein hat einen eigenen Einstieg; Messaging folgt mit dem ersten Node-Service, der es braucht.

Node ≥ 26, ESM, TypeScript strict.

## Einbinden

Das Paket liegt nicht auf npm; ein Service holt das fertige Archiv vom GitHub-Release, in einer Version `vX.Y.Z`:

```sh
npm install --ignore-scripts https://github.com/ingogascher/node-service-kit/releases/download/v0.5.0/node-service-kit-0.5.0.tgz
```

`package-lock.json` hält seine Prüfsumme fest; nichts wird beim Einbinden gebaut, der Service installiert ohne fremde Skripte. Der Weg
über das Git-Tag (`git+https://…#v0.5.0`) baut mit dem Skript `prepare` und scheitert deshalb mit `--ignore-scripts`.

## Bausteine

Die Pakete, auf denen ein Baustein aufbaut, sind `peerDependencies`: Der Service nimmt nur die seiner Bausteine auf.

| Einstieg                         | Was                                      | Pakete des Service                                                                                              |
| -------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `node-service-kit/fetching`      | Dateien von wenigen fremden Hosts holen  | —                                                                                                               |
| `node-service-kit/images`        | Bild auf ein Format zuschneiden          | `sharp`                                                                                                         |
| `node-service-kit/queue`         | höchstens einige Aufgaben zugleich       | —                                                                                                               |
| `node-service-kit/storage`       | Dateien bis zu einer Obergrenze aufheben | —                                                                                                               |
| `node-service-kit/observability` | Logs nach `log-entry.v1`, Traces         | `pino`, `@opentelemetry/api`, `@opentelemetry/sdk-node`, `@opentelemetry/instrumentation-http`, `@fastify/otel` |

Jede Grenze ist Pflicht; ohne sie entsteht der Baustein nicht.

### Holen

```ts
import { AddressRefused, FetchFailed, Fetcher } from 'node-service-kit/fetching';

const fetcher = new Fetcher({
  hosts: ['images.example.org'],
  userAgent: 'example/1.0 (https://example.org)',
  maxBytes: 15_000_000,
  timeoutMs: 10_000,
  maxRedirects: 3,
  maxConcurrent: 2,
});
const bytes = await fetcher.fetch('https://images.example.org/a.jpg');
```

- Nur `https` auf Port 443, nur die genannten Hosts, keine Zugangsdaten in der Adresse; jede Umleitung wird genauso geprüft.
- Nie ins eigene Netz: Zeigt der Name auch nur auf eine nicht öffentliche Adresse, gibt es keine Verbindung. Verbunden wird mit genau
  der geprüften Adresse, der Name wird kein zweites Mal aufgelöst.
- Höchstens `maxConcurrent` Abrufe zugleich, die übrigen der Reihe nach. `timeoutMs` zählt ab dem Verlassen der Schlange, für den ganzen
  Abruf samt Umleitungen.
- Antwortet die Quelle mit 429, ruht der ganze `Fetcher`, solange `Retry-After` es sagt (ohne Angabe 60 Sekunden). Was wartet oder neu
  kommt, scheitert sofort. Länger als einen Tag ruht er nie.
- `userAgent` ist freiwillig; ohne ihn erfährt die Quelle nicht, wer fragt.
- `fetcher.allows(adresse)` sagt vorab, ob eine Adresse die Regeln erfüllt.

`AddressRefused` heißt: Die Adresse verstößt gegen die Regeln. `FetchFailed` nennt den Grund in `reason` (Liste: `FetchFailure`), dazu
`status` und bei `throttled` und `paused` den Rest der Pause in `retryAfterSeconds`.

### Zuschneiden

```ts
import { cropToWebp, UnusableImage } from 'node-service-kit/images';

const webp = await cropToWebp(bytes, { width: 1280, height: 960, maxPixels: 50_000_000 });
```

Ein großes Bild braucht dabei mehrere hundert MB. Wer Bilder von außen annimmt, schneidet deshalb nur wenige zugleich zu:
`new Queue(1).run(() => cropToWebp(…))` aus `node-service-kit/queue`.

Der Ausschnitt hat das Verhältnis von `width` zu `height` und zeigt, was im Bild am meisten auffällt. Er wird nie vergrößert: Gibt das
Original weniger her, ist er kleiner. JPEG, PNG, WebP und GIF (erstes Bild), am Inhalt erkannt; alles andere, Beschädigtes und
Bilder über `maxPixels` sind `UnusableImage`.

Soll das ganze Bild bleiben, verkleinert `shrinkToWebp(bytes, { width: 960, maxPixels: 50_000_000 })` es auf höchstens diese Breite. Die
Höhe folgt dem Seitenverhältnis, und durchsichtige Stellen bleiben durchsichtig. Sonst gilt dasselbe wie beim Zuschneiden.

### Aufheben

```ts
import { FileCache } from 'node-service-kit/storage';

const cache = new FileCache('/var/cache/images', 5_000_000_000);
await cache.put(key, webp);
const found = await cache.get(key); // undefined, wenn nicht da
```

Ist kein Platz mehr, geht zuerst, was am längsten nicht gelesen wurde, auch nach einem Neustart. Nur ein Prozess
benutzt das Verzeichnis zugleich; fremde Dateien darin bleiben unberührt.

### Logs und Traces

```ts
import { createLogger, startTelemetry } from 'node-service-kit/observability';

const telemetry = startTelemetry(); // vor dem Bau der App; beim Beenden: await telemetry.shutdown()
const app = fastify({
  loggerInstance: createLogger(process.env),
});
```

Name, Version, Umgebung und Collector kommen aus den Variablen `OTEL_*`; fehlt eine der ersten drei, startet der Service nicht.
Eigene Felder stehen unter `attributes`, die des Vertrags (etwa `event.name`, `user.id`) oben; das gilt auch für Logger aus
`child`. Was der Vertrag nicht erlaubt, fällt weg und wird gezählt
(`log.dropped_attributes`), zu Langes wird gekürzt (`log.truncated`). Query-Strings eingehender Anfragen stehen weder im Log noch im
Trace, Adresse und Browserkennung der Person nicht im Trace. Das SDK sendet auch Messwerte; `OTEL_METRICS_EXPORTER=none` schaltet das
ab. Fastifys eigene Antwort auf eine unbekannte Adresse nennt sie in der Meldung samt Query-String: der Service setzt einen eigenen
`setNotFoundHandler`.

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
| `make package`    | Archiv für das GitHub-Release: `dist/node-service-kit-<version>.tgz`                    |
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
