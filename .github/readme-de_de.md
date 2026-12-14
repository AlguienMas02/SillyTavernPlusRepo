> [!IMPORTANT]  
> Die hier veröffentlichten Informationen sind möglicherweise veraltet oder unvollständig. Für aktuelle Informationen nutzen Sie bitte die englische Version.

<a name="readme-top"></a>

![][cover]

<div align="center">

[English](readme.md) | [Español](readme-es_es.md) | German | [中文](readme-zh_cn.md) | [繁體中文](readme-zh_tw.md) | [日本語](readme-ja_jp.md) | [Русский](readme-ru_ru.md) | [한국어](readme-ko_kr.md)

[![GitHub Stars](https://img.shields.io/github/stars/SillyTavern/SillyTavern.svg)](https://github.com/SillyTavern/SillyTavern/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/SillyTavern/SillyTavern.svg)](https://github.com/SillyTavern/SillyTavern/forks)
[![GitHub Issues](https://img.shields.io/github/issues/SillyTavern/SillyTavern.svg)](https://github.com/SillyTavern/SillyTavern/issues)
[![GitHub Pull Requests](https://img.shields.io/github/issues-pr/SillyTavern/SillyTavern.svg)](https://github.com/SillyTavern/SillyTavern/pulls)

</div>

---

SillyTavern bietet eine einheitliche Benutzeroberfläche für viele LLM-APIs (KoboldAI/CPP, Horde, NovelAI, Ooba, Tabby, OpenAI, OpenRouter, Claude, Mistral und mehr), ein mobilfreundliches Layout, einen Visual-Novel-Modus, die Integration von Automatic1111 & ComfyUI API zur Bilderzeugung, TTS, WorldInfo (Lorebooks), anpassbare UI, automatische Übersetzung, mehr Eingabeaufforderungsoptionen, als du jemals wolltest oder brauchst, und unendliches Wachstumspotenzial durch Drittanbietererweiterungen.

Wir haben eine [Dokumentationswebsite](https://docs.sillytavern.app/), um die meisten deiner Fragen zu beantworten und dir den Einstieg zu erleichtern.

## Neuerungen in diesem Fork (SillyTavernPlus)

Dieser Fork ergänzt ein Modul zur **Kontoverknüpfung und erweiterten Import-Integration** für **Chub.ai** und **BotBooru**:

### 1. Verknüpfung externer Konten (Chub.ai & BotBooru)
* Neuer Bereich **External Accounts** unter **User Settings → Account** (Anleitung: [EXTERNAL_ACCOUNTS.md](../EXTERNAL_ACCOUNTS.md)).
* **Zwei Anmeldearten:** Login mit Benutzername/E-Mail & Passwort (optional mit serverseitiger Speicherung für **1-Klick-Erneuerung** über **Renew Token**) sowie **Direct Token** (empfohlen für Google/GitHub/Apple-OAuth bei Chub.ai oder Bearer-JWT bei BotBooru, inklusive **1-Klick-Bookmarklet** und Konsolenbefehl).
* Statusverwaltung (`Connected`, `Session expired`, `Not linked`) mit **Verify**, **Renew Token**, **Edit** und **Unlink** über `/api/accounts/external/*` sowie automatische Token-Nutzung beim URL/UUID-Import.

### 2. Favoriten-Import & automatische Lorebooks
* Ansichten **Chub.ai Favorites** und **BotBooru Favorites** mit sicherem HTTPS-Thumbnail-Proxy, Suche, Paginierung (**Load more**) und **1-Klick-Kartenimport**.
* Unterstützung für **BotBooru-URL-Import** und automatischen Import eingebetteter `character_book`-Daten bzw. `related_lorebooks` in World Info.

### 3. Import von Chub.ai-Chats (Einzel- und Gruppenchats)
* Ansicht **Chub.ai Chats** mit Cursor-Paginierung, Filterung nach Titel oder Charakternamen sowie Bibliotheks-Abgleich.
* Konvertierung von Chub-v2-Chats nach SillyTavern-`.jsonl` inklusive **Swipes** und Metadaten; intelligenter Abgleich über `chub.id`, `full_path` oder Namen bzw. automatischer Kartendownload (inkl. Erhalt von `extensions.chub.id` und `full_path`).
* **Vollständiger Gruppenchat-Import:** erkennt Mehr-Charakter-Chats auf Chub, importiert **alle** beteiligten Charaktere, erstellt automatisch eine SillyTavern-Gruppe (`/api/groups/create` + `/api/chats/group/save`) und ordnet jede Bot-Nachricht dem passenden Charakter zu (`name`, `original_avatar`, `force_avatar`, `gen_id`).

### Konfiguration & wichtige Hinweise
* **Mehrbenutzer-Modus (`config.yaml`):** funktioniert sowohl im Einzelbenutzermodus (`enableUserAccounts: false`, `default-user`) als auch im Mehrbenutzermodus (`enableUserAccounts: true` – in `config.yaml` setzen und Server neu starten, um getrennte Benutzerkonten zu aktivieren).
* **Sicherheit & OAuth:** OAuth-Konten bei Chub.ai müssen **Direct Token** nutzen; Tokens und Zugangsdaten liegen ausschließlich in `secrets.json` auf dem Server (nicht über HTTP abrufbar), Status-Metadaten in `external-accounts.json`.
* **Gelöschte Charaktere & Tests:** nicht mehr auf Chub verfügbare Charaktere werden lokal abgeglichen oder behalten in Gruppenchats ihren Namen mit Standard-Avatar; Unit-Tests befinden sich in [tests/external-accounts.test.js](../tests/external-accounts.test.js) (`npm --prefix tests install`).

## Was ist SillyTavern?

SillyTavern (oder ST abgekürtz) ist eine lokal installierte Benutzeroberfläche, die es dir ermöglicht, mit Textgenerations-LLMs, Bildgenerierungsmaschinen und TTS-Sprachmodellen zu interagieren.

Angefangen im Februar 2023 als Fork von TavernAI 1.2.8 hat SillyTavern nun über 200 Mitwirkende und 2 Jahre unabhängiger Entwicklung hinter sich und dient weiterhin als führende Software für versierte KI-Hobbyisten.

## Unsere Vision

1. Wir möchten die Nutzer mit so viel Nutzen und Kontrolle über ihre LLM-Prompts wie möglich ausstatten. Die steile Lernkurve ist Teil des Spaßes!
2. Wir bieten weder Online- oder gehosteten Dienste an, noch verfolgen wir programmgesteuert Benutzerdaten.
3. SillyTavern ist ein Herzensprojekt, das von einer engagierten Community von LLM-Enthusiasten unterstützt wird, und wird immer kostenlos und Open Source sein.

## Brauche ich einen leistungsstarken PC, um SillyTavern auszuführen?

Die Hardwareanforderungen sind minimal: Es läuft auf allem, was NodeJS 20 oder höher ausführen kann. Wenn du LLM-Inferenz auf deinem lokalen Rechner durchführen möchtest, empfehlen wir eine NVIDIA-Grafikkarte der 3000er-Serie mit mindestens 6 GB VRAM, aber die tatsächlichen Anforderungen können je nach Modell und Backend, das du verwendest, variieren.

## Fragen oder Vorschläge?

### Discord-Server

| [![][discord-shield-badge]][discord-link] | [Tritt unserer Discord-Community bei!](https://discord.gg/sillytavern) Erhalte Unterstützung, teile deine Lieblingscharaktere und Prompts. |
| :---------------------------------------- | :----------------------------------------------------------------------------------------------------------------- |

Oder nimm direkt Kontakt mit den Entwicklern auf:

* Discord: cohee, rossascends, wolfsblvt
* Reddit: [/u/RossAscends](https://www.reddit.com/user/RossAscends/), [/u/sillylossy](https://www.reddit.com/user/sillylossy/), [u/Wolfsblvt](https://www.reddit.com/user/Wolfsblvt/)
* [Erstelle ein GitHub-Issue](https://github.com/SillyTavern/SillyTavern/issues)

### Ich mag dieses Projekt! Wie kann ich beitragen?

1. Sende Pull-Requests. Lerne, wie du beitragen kannst: [CONTRIBUTING.md](../CONTRIBUTING.md)
2. Sende Feature Requests und Issues unter Verwendung der bereitgestellten Vorlagen.
3. Lies diese gesamte README-Datei und überprüfe zuerst die Dokumentationswebsite, um doppelte Issues zu vermeiden.

## Screenshots

<img width="500" alt="image" src="https://github.com/user-attachments/assets/9b5f32f0-c3b3-4102-b3f5-0e9213c0f50f">
<img width="500" alt="image" src="https://github.com/user-attachments/assets/913fdbaa-7d33-42f1-ae2c-89dca41c53d1">

## Installation

Für detaillierte Installationsanweisungen besuche bitte unsere Dokumentation:

* **[Windows Installationsanleitung](https://docs.sillytavern.app/installation/windows/)**
* **[MacOS/Linux Installationsanleitung](https://docs.sillytavern.app/installation/linuxmacos/)**
* **[Android (Termux) Installationsanleitung](https://docs.sillytavern.app/installation/android-(termux)/)**
* **[Docker Installationsanleitung](https://docs.sillytavern.app/installation/docker/)**

## Lizenz und Danksagungen

**Dieses Programm wird in der Hoffnung verbreitet, dass es nützlich ist, aber OHNE JEGLICHE GARANTIE; nicht einmal die stillschweigende Garantie der MARKTFÄHIGKEIT oder EIGNUNG FÜR EINEN BESTIMMTEN ZWECK. Siehe die GNU Affero General Public License für weitere Details.**

* [TavernAI](https://github.com/TavernAI/TavernAI) 1.2.8 von Humi: MIT-Lizenz
* Teile von CncAnons TavernAITurbo-Mod werden mit Genehmigung verwendet
* Visual Novel-Modus inspiriert von der Arbeit von PepperTaco (<https://github.com/peppertaco/Tavern/>)
* Noto Sans-Schriftart von Google (OFL-Lizenz)
* Symboldesign von Font Awesome <https://fontawesome.com> (Symbole: CC BY 4.0, Schriftarten: SIL OFL 1.1, Code: MIT-Lizenz)
* Standardinhalt von @OtisAlejandro (Seraphina-Charakter und Lorebook) und @kallmeflocc (10.000 Discord-Benutzer-Feierhintergrund)
* Docker-Anleitung von [@mrguymiah](https://github.com/mrguymiah) und [@Bronya-Rand](https://github.com/Bronya-Rand)
* kokoro-js library by [@hexgrad](https://github.com/hexgrad) (Apache-2.0 License)

## Top Contributors

[![Contributors](https://contrib.rocks/image?repo=SillyTavern/SillyTavern)](https://github.com/SillyTavern/SillyTavern/graphs/contributors)

<!-- LINK GROUP -->
[cover]: https://github.com/user-attachments/assets/01a6ae9a-16aa-45f2-8bff-32b5dc587e44
[discord-link]: https://discord.gg/sillytavern
[discord-shield-badge]: https://img.shields.io/discord/1100685673633153084?color=5865F2&label=discord&labelColor=black&logo=discord&logoColor=white&style=for-the-badge
