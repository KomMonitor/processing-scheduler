# Scheduler build and configuration

```sh
docker build --target verification -t processing-scheduler-test .
docker build --target runtime -t processing-scheduler .
```

## Verbindliche Operatorbindung vor der echten Probe

Der Operator bindet den tatsächlichen technischen Principal und seine begrenzten Organisations-, Ressourcen-, Ebenen- und Zielschreibrechte. Ein globales Administratorkonto ist kein Ersatz. Die vorhandenen Variablennamen für Benutzer und Dienstrolle ändern diese Pflicht nicht.

- KEYCLOAK_ENABLED muss true sein. KEYCLOAK_AUTH_SERVER_URL, KEYCLOAK_REALM und KEYCLOAK_RESOURCE bestimmen den vorhandenen Passwortgrant. Die Auth-Server-URL benötigt den vom gepinnten Helper erwarteten abschließenden Schrägstrich.
- KEYCLOAK_ADMIN_RIGHTS_USER_NAME, KEYCLOAK_ADMIN_RIGHTS_USER_PASSWORD und gegebenenfalls KEYCLOAK_CLIENT_SECRET werden nur zur Laufzeit über die bestehende sichere Umgebung eingespeist. Keine Werte in Anleitung, Image, Jobbody oder Logs übernehmen. Der Scheduler lädt keine .env-Datei.
- KOMMONITOR_ADMIN_ROLENAME bindet die vorhandene explizite Dienstzulassung. Der Operator prüft, dass diese Rolle zusammen mit dem gewählten Konto die erforderliche fachliche Begrenzung tatsächlich trägt.
- PS_TECHNICAL_SUBJECT ist genau das introspektierte sub des zugelassenen technischen Kontos. PE_TECHNICAL_SUBJECTS muss dieses sub sowohl beim Scheduler als auch in der tatsächlichen PE-Konfiguration enthalten. Das bloße Setzen der Schedulervariable verändert den PE-Server nicht.
- KOMMONITOR_DATA_MANAGEMENT_URL und KOMMONITOR_PROCESSING_ENGINE_URL zeigen auf die dokumentierten gemeinsamen Dienste. Alle drei Metadatenabrufe verwenden denselben Bearer wie der Trigger. Es gibt keinen anonymen oder breiteren Ersatzabruf.
- PS_ALLOWED_JOBS enthält eine explizite JSON-Liste freigegebener Aufträge. Jeder Eintrag bindet scriptId, targetIndicatorId, baseIndicatorIds, georesourceIds, targetDates und overwriteDates. Auch leere Quellenlisten müssen ausdrücklich angegeben sein. Die Quellenlisten müssen den aktuellen sichtbaren Skriptmetadaten entsprechen. Datumsangaben verwenden YYYY-MM-DD. overwriteDates ist eine Teilmenge von targetDates.
- TRIGGER_COMPUTATION_OF_PAST_TIMESTAMPS_OVERWRITING_EXISTING_VALUES bleibt die bewusste globale Überschreiboption. NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES ist eine nichtnegative ganze Zahl. Bestehende Zieltermine werden nur innerhalb dieses Zeitfensters und bei zusätzlicher Freigabe in overwriteDates verarbeitet. Nicht vorhandene Termine werden weiterhin aus gemeinsamen Quelldaten beziehungsweise dem Georessourcenzeitraum ermittelt und auf targetDates begrenzt.
- SETTING_AGGREGATE_SPATIAL_UNITS und die vorhandenen Verschlüsselungsvariablen behalten ihre Bedeutung. DISABLE_LOGS=true unterdrückt die feste Startmeldung. Fehler werden ausschließlich als feste Zusammenfassung ausgegeben.

PS_ALLOWED_JOBS verwendet beispielsweise folgende Struktur mit ausdrücklich fiktiven IDs. Der Operator ersetzt alle IDs und Termine anhand der realen Probe.

```json
[
  {
    "scriptId": "OPERATOR_SCRIPT_ID",
    "targetIndicatorId": "OPERATOR_TARGET_ID",
    "baseIndicatorIds": ["OPERATOR_SOURCE_ID"],
    "georesourceIds": [],
    "targetDates": ["2026-11-19"],
    "overwriteDates": []
  }
]
```

Bei fehlender Bindung, falschem Principal, fehlender Dienstrolle, ungültiger Introspektion, Ablauf oder fehlenden Metadaten stoppt der Lauf. Vor jedem Trigger wird dasselbe Token erneut introspektiert. Skriptfelder und Bodyflags bestimmen keine Identität. Der Helperlogger bleibt wegen seiner ursprünglichen Axiosfehlerformatierung stumm. Der vorhandene synchrone Entschlüsselungshelper wird nur innerhalb einer synchronen unterdrückten Fehlerausgabe aufgerufen. Fehlerhafte Entschlüsselung endet als fehlgeschlagene Metadatenprüfung.

## Einzelprobe und Cron

Der Moduleintrag stellt runOnce und start bereit. Ein bloßer require('./index') startet keinen Cron. Eine autorisierte Einzelprobe verwendet runOnce und wartet dessen Promise ab. Der Hauptstart node index.js startet genau einen Cron im Prozess. CRON_PATTERN_FOR_SCHEDULING muss gültig sein. Wiederholtes start im gleichen Prozess liefert dieselbe Aufgabe. Während eines laufenden Checks werden weitere Ereignisse übersprungen. Fehler laufen durch die asynchrone Fehlergrenze und geben keine Axiosobjekte aus.

Die Überlappungssperre gilt innerhalb eines Prozesses. Der Operator gewährleistet genau eine Schedulerinstanz. Nach erfolgreicher Übergabe an PE endet der Check. Eine verteilte Sperre oder eine Deduplizierung über spätere Crontermine und externe Queuezustände wird damit nicht behauptet.
