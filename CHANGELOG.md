# Changelog

## 0.5.0 — 2027-01-01

- `node-service-kit/fetching`: `userAgent` ist freiwillig; ohne ihn geht keiner hinaus.

## 0.4.0 — 2026-12-28

- `node-service-kit/images`: `shrinkToWebp` verkleinert ein Bild auf eine höchste Breite, ohne etwas abzuschneiden.

## 0.3.1 — 2026-12-27

- `node-service-kit/queue`: `Queue` lässt höchstens einige Aufgaben zugleich laufen, etwa das Zuschneiden großer Bilder.
- `FileCache`: Eine von außen gekürzte Datei gilt als nicht vorhanden.

## 0.3.0 — 2026-12-27

- `node-service-kit/fetching`: Dateien von freigegebenen Hosts holen, nie ins eigene Netz, mit Grenzen für Größe, Zeit, Umleitungen und
  gleichzeitige Abrufe und einer Pause nach 429.
- `node-service-kit/images`: Zuschneiden auf ein Format nach dem, was im Bild auffällt, als WebP.
- `node-service-kit/storage`: Dateien bis zu einer Obergrenze aufheben; zuerst geht, was am längsten nicht gelesen wurde.
- `node-service-kit/observability`: Logs nach `log-entry.v1` mit pino, Traces für `node:http` und Fastify.
- Das fertige Paket hängt als Archiv am GitHub-Release (`make package`); so installiert ein Service ohne fremde Skripte.

## 0.2.2 — 2026-12-26

- `make secrets` prüft auch in einem Submodul die ganze Historie: Der Dev-Container bekommt das Git-Verzeichnis des Clones nur
  lesend. Bisher fand gitleaks dort null Commits und war trotzdem grün. Ohne lesbare Historie ist der Schritt jetzt rot.
- Abhängigkeiten aktualisiert: `typescript-eslint` 8.76.0, `jscpd` 5.4.4, `knip` 6.56.2, `prettier` 3.10.3.

## 0.2.1 — 2026-12-20

- `package.json` und `package-lock.json` tragen die Version des Tags (bis 0.2.0 stand dort noch 0.1.1).

## 0.2.0 — 2026-12-20

- Dev-Container, Image und Builder tragen die Kennung des Clones im Namen
  (`node-service-kit-<kennung>-…`, Kennung: 8 Zeichen sha256 über den Pfad des Clones; `make test-namen`). Zwei Clones auf
  einem Host teilen nichts mehr (Vorhaben 044 der Workbench). Werte von der Befehlszeile gehen weiter vor.

### Umstieg

Einmalig die Reste unter den alten festen Namen entfernen (fehlt einer, überspringen):

```sh
docker rm -f node-service-kit-dev
docker rmi node-service-kit-build
docker buildx rm bau-node-service-kit
```

Wird ein Clone verschoben, ändert sich seine Kennung; die alten Reste findet `docker ps -a --filter name=node-service-kit-`.

## 0.1.2 — 2026-12-20

- Dev-Container (`Dockerfile`): das Aktualisieren der Systempakete ist wieder die erste Anweisung nach `FROM`; die
  `ARG`-Zeilen stehen danach (Prüfung der Systempakete aus my-claude-template, `pruefe-systempakete.sh`).

## 0.1.1 — 2026-12-19

- Repo öffentlich; die CI läuft jetzt auch beim Versions-Tag (`v*`), nicht nur von Hand. Einbinden im README per
  HTTPS statt SSH.

## 0.1.0 — 2026-12-19

Gerüst des Kits: TypeScript-Paket `node-service-kit` (ESM, strict, `dist/` entsteht beim Einbinden per `prepare`) mit
einem Export, `version`, einem Test, der das Paket importiert, Quality Gate im Dev-Container und CI von Hand.
