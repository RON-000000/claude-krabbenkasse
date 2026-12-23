# Krabbenkasse

![Eine Krabbe fragt nach, bevor die Nachricht hinausgeht](docs/krabbenkasse.svg)
![Warm, bald kalt und eingefroren](docs/krabbenkasse-zustand.svg)

Claude Code merkt sich deinen Chat für kurze Zeit in einem Cache. Ist der abgelaufen, muss Claude bei der nächsten Nachricht alles neu einlesen, und das kostet in einem grossen Chat spürbar mehr. Bevor das passiert, fragt eine Krabbe an der Kasse nach.

- **Trotzdem senden:** Genau diese Nachricht geht raus, mit Bildern und Dateien.
- **Zurück ins Eingabefeld:** Nichts wird gesendet, dein Text steht wieder da. Was du inzwischen getippt hast, bleibt erhalten.
- **Erst verkleinern, dann senden:** Der Chat wird zusammengefasst, danach geht deine Nachricht raus. Das Verkleinern liest den Chat selbst einmal ganz, dafür ist nachher jede Nachricht günstiger. Bei Bildern und bei `@Dateien` fehlt diese Wahl, weil sie beim erneuten Senden verloren gingen.

Eine leise Zeile über dem Eingabefeld zeigt, wie lange der Cache noch warm ist: Die Krabbe trinkt Kaffee, döst gegen Ende ein und friert ein, wenn er kalt ist. Hat eine andere Krabben-Mod über dem Eingabefeld etwas Wichtigeres zu sagen, macht die Zeile Platz. Die Nachfrage bleibt immer stehen.

`/kasse` zeigt den Stand. `/kasse test` zeigt die Nachfrage zur Probe, ohne etwas zu senden.

## Wann sie sich meldet

Nur bei Chats ab 50 000 Tokens, einstellbar in den Plugin-Einstellungen. Nachfrage und Anzeige lassen sich einzeln ausschalten. Slash-Befehle, Nachrichten in eine laufende Antwort, geplante Aufgaben, andere Mods und Läufe ohne Bildschirm (`claude -p`) hält sie nie auf. Weiss sie nicht sicher, wie es um den Cache steht, fragt sie nicht.

Auch ein Wechsel des Modells zählt als kalt, weil der Cache zu einem Modell gehört.

## Zum Betrag

Tokens und Ablaufzeit kommen von Claude Code selbst. Der Betrag ist geschätzt, nach der [Preisliste von Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) vom Dezember 2026: Listenpreis fürs Schreiben in den Cache, ohne deine Nachricht und die Antwort. Der Fast-Modus kostet mehr und ist nicht eingerechnet. Im Abo ist der Betrag nur ein Vergleichswert, dort zählt der Verbrauch gegen dein Limit. Bei Modellen ohne bekannten Preis stehen nur die Tokens da.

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

## Herkunft

Eigene Umsetzung. Die Idee, vor einem kalten Chat nachzufragen, stammt von [Cache Tax](https://github.com/karanb192/cache-tax) von Karan Bansal, das mehr kann: Es hält den Cache auf Wunsch warm und führt Buch. Die Figur ist selbst gezeichnet und eng an das Maskottchen von Claude Code angelehnt, das Anthropic gehört. Das Projekt steht in keiner Verbindung zu Anthropic. Lizenz des Codes: MIT
