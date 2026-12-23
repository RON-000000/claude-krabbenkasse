# Krabbenkasse

![Eine Krabbe fragt nach, bevor die Nachricht hinausgeht](docs/krabbenkasse.svg)
![Warm, bald kalt und eingefroren](docs/krabbenkasse-zustand.svg)
![So viel haben der Chat und das Projekt gebraucht](docs/krabbenkasse-tokens.svg)

Claude Code merkt sich deinen Chat für kurze Zeit in einem Cache. Ist der abgelaufen, muss Claude bei der nächsten Nachricht alles neu einlesen, und das kostet in einem grossen Chat spürbar mehr. Bevor das passiert, fragt eine Krabbe an der Kasse nach. Und sie zählt mit, wie viele Tokens dieser Chat und das ganze Projekt schon gebraucht haben.

- **Trotzdem senden:** Genau diese Nachricht geht raus, mit Bildern und Dateien.
- **Zurück ins Eingabefeld:** Nichts wird gesendet, dein Text steht wieder da. Was du inzwischen getippt hast, bleibt erhalten.
- **Erst verkleinern, dann senden:** Der Chat wird zusammengefasst, danach geht deine Nachricht raus. Das Verkleinern liest den Chat selbst einmal ganz, dafür ist nachher jede Nachricht günstiger. Bei Bildern und bei `@Dateien` fehlt diese Wahl, weil sie beim erneuten Senden verloren gingen.

Eine leise Zeile über dem Eingabefeld zeigt, wie lange der Cache noch warm ist, und daneben den Verbrauch, etwa `Chat 1.2 Mio. · Projekt 48 Mio. Tokens`. Die Krabbe trinkt Kaffee, döst gegen Ende ein und friert ein, wenn er kalt ist. Hat eine andere Krabben-Mod über dem Eingabefeld etwas Wichtigeres zu sagen, macht die Zeile Platz. Die Nachfrage bleibt immer stehen.

`/kasse` oder der Knopf «Kasse» in der Zeile öffnet die Krabbenkasse mit allen Zahlen. Wo es keine Fenster gibt, kommt die Antwort als Text. `/kasse test` zeigt die Nachfrage zur Probe, ohne etwas zu senden.

## Token-Zähler

Die Krabbenkasse zeigt:

- **Dieser Chat:** alle Tokens, mit denen der Unteragenten. Ihr Anteil steht dabei.
- **Dieses Projekt:** das Total, heute und die letzten 7 Tage, und seit wann. Aufgeteilt in neu gelesen, in den Cache geschrieben, aus dem Cache gelesen und geschrieben.
- **Die grössten Chats** des Projekts und auf Knopfdruck die grössten von **allen Projekten**.
- **Den Wert zum Listenpreis** in Dollar. Im Abo ist er nur ein Vergleichswert.

Die Zahl wird schnell riesig, denn Claude liest bei jedem Schritt den ganzen Chat aus dem Cache. Meist sind das weit über 90 % aller Tokens. Sie kosten je nach Modell nur ein Zehntel bis ein Vierzigstel von neu gelesenen.

Gezählt wird aus den Protokollen, die Claude Code auf deinem Gerät ablegt. Das erste Mal läuft im Hintergrund, bei 8 GB Protokollen rund eine Minute. Danach liest die Krabbe nach jeder Antwort nur, was neu ist. Ein Projekt ist der Ordner, in dem du Chats startest. Worktrees unter `.claude/worktrees` zählen zu ihrem Repository.

Gut zu wissen:

- Claude Code löscht alte Protokolle nach einiger Zeit. Die Kasse führt deshalb ein eigenes Buch, und das Total schrumpft nicht. Was vor dem ersten Zählen gelöscht war, fehlt.
- Setzt du einen Chat als neuen fort oder zweigst ihn ab, zählt das Kopierte beim ursprünglichen Chat und nicht nochmals beim neuen.
- Aufrufe eines Advisors sind mitgezählt, auch wenn Claude Code sie getrennt ausweist.
- Chats auf anderen Geräten oder in der Cloud sieht sie nicht.
- Sie braucht Perl. Auf dem Mac und den meisten Linux-Systemen ist es da. Fehlt es, steht das in der Krabbenkasse, und alles andere läuft weiter.

Unter «Token-Zähler» in den Plugin-Einstellungen lässt sich das Zählen ausschalten. Dann liest und speichert sie davon nichts.

## Wann sie sich meldet

Nachfrage und Cache-Anzeige kommen nur bei Chats ab 50 000 Tokens, einstellbar in den Plugin-Einstellungen. Nachfrage und Anzeige lassen sich einzeln ausschalten. Slash-Befehle, Nachrichten in eine laufende Antwort, geplante Aufgaben, andere Mods und Läufe ohne Bildschirm (`claude -p`) hält sie nie auf. Weiss sie nicht sicher, wie es um den Cache steht, fragt sie nicht.

Auch ein Wechsel des Modells zählt als kalt, weil der Cache zu einem Modell gehört.

## Zum Betrag

Tokens und Ablaufzeit kommen von Claude Code selbst. Die Beträge sind geschätzt, nach der [Preisliste von Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) vom Dezember 2026. Bei der Nachfrage ist es der Listenpreis fürs Schreiben in den Cache, ohne deine Nachricht und die Antwort und ohne den Aufschlag im Fast-Modus. Der Token-Zähler rechnet alle vier Arten zum Preis des Modells, mit dem Aufschlag im Fast-Modus, aber ohne Gebühren wie die der Websuche. Im Abo ist der Betrag nur ein Vergleichswert, dort zählt der Verbrauch gegen dein Limit. Bei Modellen ohne bekannten Preis stehen nur die Tokens da, und die Krabbenkasse sagt, wie viele fehlen.

## Installieren

```bash
claude plugin marketplace add RON-000000/claude-krabbenkasse
```

```bash
claude plugin install krabbenkasse@claude-krabbenkasse
```

In der Desktop-App geht es auch über + neben dem Eingabefeld, dann Plugins, «Add marketplace» mit `RON-000000/claude-krabbenkasse` und «Add plugin».

Nicht zusammen mit Cache Tax installieren, sonst fragen beide.

## Lieblingskrabbe

Im [Krabben-Studio](https://claude.ai/artifact/U2SLPkFUeryKgRmyCkurtN) hat jede Krabbe einen Code. Eine gewählte Lieblingskrabbe gilt in allen Krabben-Mods: mit `/krabben <Code>` in Krabbenteam oder «Überall verwenden» im Konfigurator der Kulissen. Gespeichert wird sie in `~/.claude/krabbe.json`. Ohne Lieblingskrabbe steht eine mit Zylinder und Schnauz an der Kasse.

## Daten

Die Mod macht keine KI-Aufrufe und greift nicht aufs Netz zu. Nur das Verkleinern, wenn du es wählst, ist eine Anfrage von Claude Code. Für fortgesetzte Chats merkt sie sich pro Chat Grösse, Modell und Ablaufzeit des Cache, nie den Inhalt. Aufbewahrt werden die Angaben 30 Tage lang, für höchstens rund 500 Chats. Sind sie weg, fragt sie nur, wenn Claude Code selbst Angaben zum Cache hat.

Der Token-Zähler liest die Protokolle unter `~/.claude/projects` und schreibt nur in `~/.claude/krabben/kasse/`. Darin stehen Zahlen, Kennungen von Chats und Nachrichten, Modellnamen und Prüfsummen von Pfaden, nie Texte, Titel oder Ordnernamen. Titel und Namen liest die Krabbenkasse beim Öffnen frisch aus den Protokollen. Zum Neuanfangen den Ordner löschen, gelöschte Chats fehlen dann.

## Tests

```bash
claude plugin test .
node --experimental-strip-types --test tests/count.test.mts
```

Der zweite Befehl prüft den Zähler selbst, an erfundenen Protokollen.

## Herkunft

Eigene Umsetzung. Die Idee, vor einem kalten Chat nachzufragen, stammt von [Cache Tax](https://github.com/karanb192/cache-tax) von Karan Bansal, das mehr kann: Es hält den Cache auf Wunsch warm und führt Buch. Die Figur ist selbst gezeichnet und eng an das Maskottchen von Claude Code angelehnt, das Anthropic gehört. Das Projekt steht in keiner Verbindung zu Anthropic. Lizenz des Codes: MIT
