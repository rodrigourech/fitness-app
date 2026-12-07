# **Food-Connector**

Stand 6. Dezember 2026. Claude erfasst Mahlzeiten über einen eigenen kleinen MCP-Server (Neon Function `foodmcp`, Code in `functions/foodmcp.ts`). Er darf nur die Tabellen `food_item` und `food_entry` sowie seit Migration 0052 `recipe`, `fridge_item`, `inventory_item` und `inventory_move` lesen und schreiben. Seit Migration 0062 liest er zusätzlich Training, Vorlagen, Übungen, Körpergewicht und einige Einstellungen, ohne Schreibrecht (Abschnitt «Training lesen»). Seit Migration 0065 (Version 1.5.0) darf er Vorlagen und Übungen ändern, immer mit Vorschau und Bestätigung; Trainings, Sätze, Körpergewicht und Einstellungen bleiben schreibgeschützt (Abschnitt «Plan ändern»).

## **Ablauf in Claude**

1. Fehlendes erfragen, immer in derselben Reihenfolge: Kategorie und Zeit, Zutaten mit Mengen, Portionen gekocht (bei Meal Prep für jede Portion Tag und Mahlzeit), bei unbekannten Produkten Packungsgrösse oder Foto der Nährwerttabelle
2. `list_staples`; Standardlebensmittel rechnet der Server selbst, Claude schätzt nur den Rest (Quelle «Schätzung» oder «Etikett»)
3. `preview_meal` liefert die Vorschau im festen Format und ein signiertes Token; Claude zeigt die Vorschau unverändert
4. Erst nach «ja» speichert `confirm_meal` genau diese Vorschau (Quelle «Claude» in der App). Ohne Vorschau und Bestätigung ist kein Eintrag möglich

Weitere Werkzeuge: `add_staple` (neues Produkt, z.B. aus einem Etikettfoto), `get_day`, `delete_entry`.

## **Einrichtung (einmalig, durch Rodrigo)**

1. Migrationen 0030 und 0031 im Neon SQL Editor ausführen, danach Data API «Refresh schema cache»
2. Im SQL Editor ein Passwort für die Rolle setzen (nicht ins Repo schreiben):
   ```
   alter role food_connector with login password '<zufällig, mindestens 32 Zeichen>';
   ```
3. In `.env.local` ergänzen:
   ```
   FOOD_MCP_KEY=<zufällig, mindestens 32 Zeichen, z.B. openssl rand -hex 24>
   FOOD_DATABASE_URL=postgresql://food_connector:<passwort>@<pooled host aus DATABASE_URL>/neondb?sslmode=require
   ```
4. `neon deploy` (lädt die Function `foodmcp` mit diesen Werten hoch)
5. In claude.ai unter Einstellungen › Connectors einen eigenen Connector hinzufügen. URL: `<Basis-URL der Function foodmcp>/mcp/<FOOD_MCP_KEY>`, ohne Anmeldung (der Schlüssel steckt in der URL)
6. Claude-Projekt «Food» anlegen und den Text unten als Projekt-Anweisung einfügen; dort den Connector aktivieren

Schlüssel austauschen: neuen `FOOD_MCP_KEY` in `.env.local`, `neon deploy`, Connector-URL in claude.ai anpassen.

## **Projekt-Anweisung für «Food»**

```
Du erfasst meine Mahlzeiten über den Food-Connector. Antworte auf Deutsch (Schweizer Rechtschreibung), Sie-Form, kurz.
Ablauf immer gleich:
1. Frage nur nach, was fehlt, in dieser Reihenfolge: Kategorie und Zeit, Zutaten mit Mengen, Portionen gekocht (bei Meal Prep für jede Portion Tag und Mahlzeit), bei unbekannten Produkten Packungsgrösse oder Foto der Nährwerttabelle.
2. Rufe list_staples auf. Verwende Standardlebensmittel immer über ihre staple_id. Schätze nur, was nicht in der Liste steht.
3. Ein neues Produkt aus einem Foto zuerst mit add_staple speichern.
4. Rufe preview_meal auf und zeige die Vorschau unverändert.
5. Speichere erst nach meiner Bestätigung mit confirm_meal. Bei Änderungswünschen eine neue Vorschau.
Cheat Meals (McDonald's, Döner usw.) als Kategorie cheat mit geschätzten Werten.
Korrektur eines gespeicherten Eintrags: preview_meal mit replaces_entry_id, nie löschen und neu anlegen.
Rezepte: anlegen oder ändern mit preview_recipe, Vorschau unverändert zeigen, erst nach «ja» confirm_recipe. Ein Rezept essen mit log_recipe (Portionen, bei Bedarf Skalierung), dann confirm_meal nach «ja». Rezeptinhalte deutsch.
Nur kcal und Protein. Keine Ernährungsratschläge, ausser ich frage danach.
```

## **Geführte Eingabe**

Die Maske (Artifact mit Connector-Zugriff) folgt, sobald der Connector läuft, damit sie gegen die echten Werkzeuge getestet werden kann.

## **Meal Prep, Dessert und Drinks (1. November 2026, Abend)**

- preview_meal nimmt `portions` [{eaten_at, category}], ein Element pro gekochter Portion; confirm_meal legt pro Portion einen Eintrag an. Ohne Angabe fragt Claude nach, Vorgabe erste Portion jetzt, weitere am Folgetag zum Mittagessen
- Kategorien zusätzlich dessert und drinks (Migration 0032 muss vorher laufen)
- Nach Änderungen an functions/foodmcp.ts `neon deploy` ausführen; die URL bleibt gleich

## **Rezepte, Kühlschrank und Vorrat (20. November 2026, Version 1.2.0)**

- Rezepte: `list_recipes` (Filter Kategorie, Proteinart), `get_recipe`, `delete_recipe` nur nach Bestätigung; Speichern seit Version 1.3.0 mit Vorschau (siehe unten)
- Kochen: `log_recipe` mit `portions_cooked` und pro Portion `{eaten_at, category}` oder `category: "fridge"`; Vorschau wie bei Mahlzeiten, gespeichert mit `confirm_meal`. Geplante Portionen werden Einträge an ihrem Tag, die übrigen landen im Kühlschrank (zählen erst beim Essen, essen bis Kochtag plus `keeps_days`)
- Kühlschrank: `list_fridge`, `eat_from_fridge` (Vorschau, dann `confirm_meal`, Portion −1, kein Vorratsabzug), `discard_fridge_item` nur nach Bestätigung
- Vorrat: `preview_stock_add` und `confirm_stock_add` (Kassenzettel, Foto oder Text; Packungen über `package_g` des Standardlebensmittels; Öl, Gewürze, Saucen mit `tracked: false`; ohne Datum Standardfrist für Frisches), `list_stock` (Filter Ort, bald fällig), `adjust_stock` (Korrektur, Used up, Discard)
- `confirm_meal` zieht die Standardlebensmittel vom Vorrat ab (ältester Bestand zuerst, nie unter null, fehlt der Artikel kein Abzug) und meldet den Rest; ein Rezept einmal für alle gekochten Portionen
- Nach dieser Änderung `neon deploy` ausführen; die URL bleibt gleich

## **Rezept-Werkzeuge (22. November 2026, Version 1.3.0)**

Auftrag Rodrigo vom 22. November 2026. Version 1.2.0 hatte die Rezept-Werkzeuge schon, war aber nie deployt; 1.3.0 ersetzt `save_recipe` durch Vorschau und Bestätigung und ergänzt den Rest.

| Werkzeug | Zweck |
|---|---|
| `list_recipes` | Rezepte mit id, Titel, Kategorie, Proteinart, Portionen, kcal und Protein pro Portion |
| `get_recipe` | Ein Rezept mit Zutaten (Menge, Mengenhinweis, Standardlebensmittel oder Schätzung) und Schritten |
| `preview_recipe` | Neues oder (mit `id`) geändertes Rezept berechnen, fester Text mit Werten pro Portion, nichts gespeichert, gibt `preview_token` |
| `confirm_recipe` | Rezept nach «ja» speichern (neu oder Änderung); zweimal bestätigt wird einmal gespeichert |
| `delete_recipe` | Rezept in den Papierkorb (nur nach Bestätigung) |
| `log_recipe` | Rezept als Mahlzeit vorschauen: `portions_eaten` (Standard 1), optional `scale` (1.2 = 20 % mehr von allem), `category`, `eaten_at`; für mehrere gekochte Portionen weiterhin `portions_cooked` und `schedule`. Gespeichert mit `confirm_meal` |
| `delete_staple` | Standardlebensmittel entfernen (nur nach Bestätigung); abgelehnt, solange ein Rezept es verwendet, mit Namen der Rezepte |

- Zutaten wie bei `preview_meal`: Standardlebensmittel über `staple_id` (Werte rechnet der Server), sonst Name mit kcal und Protein für die ganze Menge und Quelle `estimate` oder `label`; `unit_hint` als Text («2 EL», «1 Becher», «3 Scheiben»), `to_taste` für Salz und Gewürze
- Schritte mit Platzhaltern `{i1}`, `{i2}` in der Reihenfolge der Zutaten; ein Platzhalter ohne Zutat wird abgelehnt
- Rezeptinhalte deutsch, App-Oberfläche englisch
- `preview_meal` mit `replaces_entry_id` (id aus `get_day`): «Heute danach» rechnet ohne den alten Eintrag; `confirm_meal` legt den neuen Eintrag an und verschiebt den alten in derselben SQL-Anweisung in den Papierkorb, der Vorratsabzug des alten Eintrags wird zurückgebucht
- Vorratsabzüge des Connectors tragen jetzt die id des Eintrags (`inventory_move.food_entry_id`), wie die der App
- Rezept-Token und Mahlzeit-Token sind getrennt: `confirm_meal` nimmt keinen Rezept-Token an und umgekehrt
- Migration 0054: Seed-Rezepte 11 «Crispy Chicken Bowl (Airfryer)» (692 kcal, 77 g) und 12 «Rührei mit Cottage Cheese und Knäckebrot» (552 kcal, 45 g); die gleichnamigen Standardlebensmittel sind entfernt. Am 22. November auf production ausgeführt
- 14 Funktionstests in functions/foodmcp.test.ts (vorher 10)

**Für Rodrigo**: im Ordner der App `neon deploy` ausführen (die URL bleibt gleich), danach in claude.ai einen neuen Chat «Food Tracking» starten, damit Claude die neuen Werkzeuge sieht.


## **Training lesen (23. November 2026, Version 1.4.0)**

Auftrag Rodrigo vom 23. November 2026. Im Coaching-Chat liest Claude Trainings, Fortschritt und Körpergewicht direkt aus der App, um Progression, Volumen pro Muskel, Stagnation und den Gewichtstrend zu analysieren. Code in `functions/training.ts`, Tests in `functions/training.test.ts`.

| Werkzeug | Inhalt |
|---|---|
| `list_workouts` | Trainings im Zeitraum (Standard 28 Tage): Datum, Vorlage, Dauer, Volumen, Arbeitssätze, Warm-up-Sätze, Gym-Auslastung, id |
| `get_workout` | Ein Training (id oder Datum, Standard das letzte): Übungen in Reihenfolge, Sätze mit kg, Wdh, Dauer, Satztyp W, Top, Back-off, übersprungene Übungen, Alternative statt Original, Notizen |
| `exercise_history` | Verlauf einer Übung (id oder Name) mit Varianten und Alternativen: jedes Training, bestes Top Set, bestes e1RM (Epley), Progressionsstatus, empfohlenes Gewicht für Top Set, Back-off und Warm-up, fehlende Wiederholungen bis zur Erhöhung |
| `list_templates` | Aktive Vorlagen mit Übungen, Arbeitssätzen, Bereich, Warm-up, Top Set, Pause, Zielgewicht, Alternative, Kommentar, Standort; archivierte mit Namen, Details mit `include_archived` |
| `list_exercises` | Übungskatalog mit Muskeln, Gerät, Gewichtsstufe, Standort, Bereich, Top Set, Warm-up, Alternative, Einstellung und Hinweis; Varianten unter der Hauptübung; Filter `query`, `in_plan` |
| `weekly_volume` | Arbeitssätze pro Muskelgruppe und Woche (primär 1, sekundär 0.5) und Volumen in kg, Standard 8 Wochen |
| `body_weight` | Einträge im Zeitraum (Standard 90 Tage) mit 7-Tage-Schnitt, Trend pro Woche, Trendwert heute mit 80-%-Band und Prognose zum Zielgewicht |
| `get_targets` | Zielgewicht, Bedarf, Defizit, Tagesziel, Proteinminimum, Kreatin, automatische Einträge, Warm-up- und Back-off-Anteil, Wochenziel |

- Nur lesen: Die Rolle `food_connector` hat auf `exercise`, `template`, `template_exercise`, `template_set`, `workout`, `workout_exercise`, `workout_set` und `body_weight` nur SELECT; jede Policy erlaubt nur Zeilen des App-Owners ohne `deleted_at`. In `user_setting` sind die Schlüssel `nutrition_targets`, `goal_weight`, `training_shares` und `weekly_goal` lesbar. Ein Schreibversuch scheitert mit «permission denied» (lokal auf Postgres 16 geprüft). Fotos bleiben ausser Reichweite
- Gleiche Rechnung wie in der App: Die reinen Funktionen liegen seit diesem Auftrag in `src/lib/core/` (Progression, Top Set, Sätze pro Muskel, Volumen, 7-Tage-Schnitt, Einstellungen, Zeilentypen) ohne Dexie; App und Connector importieren dieselben Module. Die bisherigen Module exportieren sie unverändert weiter. esbuild bündelt sie bei `neon deploy` mit (geprüft, ohne Dexie, 111 kB)
- Progressionsstatus wie «Ready to increase» in Home: die zwei letzten Trainings genau dieser Übung oder Variante in irgendeinem Workout, Bereich aus dem Snapshot des letzten Trainings, sonst aus der Vorlage; geplante Arbeitssätze aus der Vorlage des letzten Trainings, sonst aus dem aktiven Plan. Empfehlung wie im Report (eine Stufe hoch oder runter, ohne Stufe «schwerer»), Back-off und Warm-up mit den Anteilen aus den Training settings
- Zeit: Datum und Wochen (Montag bis Sonntag) in Zürcher Zeit, unabhängig von der Zeitzone der Function; Gewicht in kg wie in der App
- Sätze pro Muskelgruppe nach der Definition in docs/00_handover.md (Abschnitt Analytics-Definitionen); die App zeigt diese Zählung derzeit nicht als eigene Ansicht
- Kreatin steht seit 23. November in `nutrition_targets` (Feld creatine), deshalb keine eigene Einstellung

Migration 0062 und die Projekt-Anweisung in claude.ai sind am 23. November nachgeführt. **Für Rodrigo**: im Ordner der App `neon deploy` (die URL bleibt gleich), danach einen neuen Coaching-Chat starten, damit Claude die neuen Werkzeuge sieht.

## **Plan ändern (27. November 2026, Version 1.5.0)**

Änderungsauftrag Rodrigo vom 27. November 2026. Plananpassungen aus dem Coaching-Chat gehen direkt über den Connector, nach demselben Muster wie Mahlzeiten und Rezepte: Vorschau, «ja», Bestätigung. Code in `functions/plan.ts`, Tests in `functions/plan.test.ts`.

| Werkzeug | Zweck |
|---|---|
| `preview_template` | Neue Vorlage (nur `name`) oder Änderung (`template_id` oder `template` mit exaktem Namen): Name, Notiz, `exercises` als vollständige Liste in Reihenfolge mit Sätzen, `reps_min`/`reps_max` oder `duration_s`, Pause, Kommentar; dazu pro Übung Warm-up, Top Set, Alternative, Ort, Gewichtsschritt |
| `confirm_template` | Speichert die Vorschau nach «ja» |
| `preview_archive_template` | Archivieren (aus der Liste, bleibt unter Archive) oder mit `restore` wiederherstellen |
| `confirm_archive_template` | Speichert nach «ja» |
| `preview_exercise` | Neue Übung (mit `parent` als Variante) oder Änderung: Name, Erfassung, einseitig, Muskeln, Equipment, Gewichtsschritt, Standardpause, Wiederholungsbereich, Ort, Warm-up, Top Set, Alternative, Einstellung, Hinweis, Ausführung, Videos (`videos_add` mit optionalem Titel, `videos_remove`) |
| `confirm_exercise` | Speichert nach «ja» |

Regeln

- Vorschau als Vorher/Nachher auf Deutsch, zum Beispiel «Geändert: 1. Chest Press (Machine) · Sätze 3 × 8–12 → 4 × 6–10», «Neu: …», «Entfernt: …», darunter die Übungseinstellungen mit Hinweis, wenn sie in mehreren Vorlagen oder für alle Varianten gelten
- Eine Übung, die schon in der Vorlage steht, behält ihren Platz, ihre Sätze und ihren Verlauf; eine andere Variante derselben Hauptübung übernimmt den Platz mit den Sätzen (wie «Variant» in der App); neue Sätze kopieren den letzten
- Felder wie in der App verteilt: Equipment, Ort, Erfassung, einseitig und Muskeln an der Hauptübung (gilt für alle Varianten), alles andere an der Übung selbst
- Nichts wird gelöscht: entfernte Übungen, Sätze und Videos erhalten deleted_at, Vorlagen werden archiviert. Jede Änderung setzt updated_at mindestens 1 ms neuer, die App übernimmt sie beim nächsten Sync
- Alle Schreibvorgänge einer Bestätigung laufen in einer SQL-Anweisung (Data-modifying CTEs), also ganz oder gar nicht
- Das Token enthält die Anfrage und einen Fingerabdruck (updated_at) der betroffenen Zeilen. Wurde inzwischen in der App geändert, lehnt die Bestätigung ab und verlangt eine neue Vorschau; zweimal bestätigt speichert einmal («Bereits gespeichert»)
- Laufende Trainings bleiben unberührt (Kopie der Vorlage beim Start). Übungseinstellungen wie Top Set, Alternative und Gewichtsschritt liest die App live; läuft ein Training, sagt die Vorschau das

Rechte (Migration 0065): food_connector hat auf template, template_exercise, template_set, exercise und exercise_link SELECT, INSERT und UPDATE, nur für Zeilen des Owners, kein DELETE und kein TRUNCATE. Die Lese-Policy dieser fünf Tabellen filtert deleted_at nicht mehr, weil Postgres bei einem UPDATE auch die neue Zeile gegen die Lese-Policy prüft; der Connector filtert gelöschte Zeilen selbst. workout, workout_exercise, workout_set, body_weight und user_setting bleiben reine Leserechte. Der Sync-Guard hält user_id fest. Lokal geprüft als food_connector: Schreiben in workout, body_weight, workout_set, user_setting und jedes delete werden mit «permission denied» abgelehnt, ein Insert für einen fremden Benutzer an der Policy.

Ablauf beim Ausrollen: Migration 0065 auf production (29. November 2026 durch Claude, geprüft), danach `git pull` und `neon deploy` im App-Ordner; erscheinen die Werkzeuge in claude.ai nicht, den Connector einmal trennen und neu verbinden.

## **Quelle, Vorrat und Messwerte (5. Dezember 2026, Version 1.6.0)**

Auftrag Rodrigo vom 5. Dezember 2026 (Projekt-Doc claude/auftrag-rezepte.md) und Weekly Check-in. Migration 0067.

- Rezepte: `preview_recipe`, `confirm_recipe`, `get_recipe` und `list_recipes` kennen `source` (instagram, own, web, other) und `source_ref` (Konto oder Link); `list_recipes` filtert nach Quelle. Ohne Angabe behält eine Änderung die bisherige Quelle
- Vorrat: Mengen werden in die Einheit des Vorratsartikels umgerechnet (g und ml 1:1, Stück über piece_g oder package_g); ein Standardlebensmittel ohne Menge zählt als eine Packung bzw. ein Stück. `preview_meal` mit `cooked_earlier` (oder Titel Meal Prep, Reste, leftover) zieht nichts ab. Geschätzte Zutaten, die einem Vorratsartikel gleichen, bekommen einen Hinweis in der Vorschau. `adjust_stock` mit action `move` ändert den Lagerort
- Neues Lese-Werkzeug `body_measurements` (Taille, Körperfett, Zeitraum wie body_weight); food_connector hat auf body_measurement nur SELECT

Ablauf beim Ausrollen: Migration 0067 auf production (5. Dezember 2026 durch Claude, geprüft), danach `git pull` und `neon deploy` im App-Ordner; die neuen Werkzeuge erscheinen in neuen Chats.

## **Rezeptordner (6. Dezember 2026)**

- preview_recipe und confirm_recipe kennen folder (ein Ordner pro Rezept, bis 40 Zeichen); ohne Angabe behält eine Änderung den bisherigen Ordner
- list_recipes zeigt den Ordner je Rezept, filtert mit folder und listet am Ende alle Ordner; get_recipe und die Vorschau zeigen «Ordner»
- Instruktion: beim Speichern einen passenden bestehenden Ordner setzen, einen neuen nur auf Wunsch
- Migration 0069; wirkt nach `neon deploy`


## **Verletzungen (7. Dezember 2026, Version 1.7.0)**

- list_injuries (lesen): aktive und abgeschlossene Verletzungen mit Notiz, betroffenen Übungen, Übungen mit Hinweis, Reha-Übungen, Tageswerten mit Anstieg zum Vortag und Reha-Empfehlung pro betroffener Übung (gleiche Rechnung wie die App, src/lib/core/injury.ts)
- preview_injury und confirm_injury: Verletzung anlegen, ändern, abschliessen (resolve, resolved_on) oder wieder öffnen (reopen); Übungen per id oder Name
- preview_injury_log und confirm_injury_log: Tageswert 0 bis 10 (Standard heute, Zürich), ein Wert pro Tag, ein zweiter ersetzt den ersten
- Schreiben nur nach unveränderter Vorschau und «ja»; Token wie bei den Plan-Werkzeugen, Fingerabdruck über updated_at
- get_workout markiert Reha-Übungen und übersprungene wegen Verletzung, Sätze mit «Schmerz x/10»; exercise_history listet Reha getrennt («Reha (zählt nicht)»)
- Rechte: food_connector darf injury und injury_log lesen, einfügen und ändern, nie löschen; Trainings bleiben schreibgeschützt (Migration 0070)

## **Vorrat vereinfacht (7. Dezember 2026, Version 1.7.0)**

- preview_stock_add ohne Ort und Datum; Menge nur bei Fleisch, alles andere wird als vorhanden eingebucht
- list_stock als eine Liste, Fleisch zuerst mit Restmenge
- adjust_stock: used_up (sofort, wenn Rodrigo sagt, es sei aufgebraucht), discard (nach Bestätigung), correction (nur Fleisch); move entfällt
- Essen und Kochen ziehen nur noch Fleisch ab

## **Rezepte angepasst (7. Dezember 2026)**

- get_recipe zeigt nach dem Original die angepasste Version: Verwendung (Argument usage, sonst gespeicherte Vorliebe, sonst aus der Art), Ziel in kcal, Faktor, gerundete Mengen, kcal und Protein pro Portion; optional kcal, portions und sides
- log_recipe mit usage oder kcal (nicht zusammen mit scale) und sides [{staple_id, amount}]; das Rezept wird so skaliert, dass Rezept und Beilagen das Ziel treffen, die Beilagen erscheinen als Zutaten «(Beilage)»
- preview_recipe speichert optional usage, usage_kcal und usage_portions (weggelassen bei Änderung = unverändert)
