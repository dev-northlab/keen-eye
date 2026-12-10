# Store listing texts

One folder per interface language (`src/i18n/<locale>.json`). Copy each file into the matching field.
`npm test` (`tests/store-listing.test.ts`) checks the limits and that the numbers of levels, languages and countries
in the texts match the game. When a level, mode or language is added, update every description.

| File | Google Play Console (Store presence → Main store listing) | App Store Connect (App Information / version page) | Limit |
|---|---|---|---:|
| `title.txt` | App name | Name | 30 |
| `short-description.txt` | Short description | — | 80 |
| `description.txt` | Full description | Description | 4000 |
| `ios-subtitle.txt` | — | Subtitle | 30 |
| `ios-keywords.txt` | — | Keywords (comma separated, no spaces) | 100 |
| `screenshots.txt` | captions of the screenshots, one line per shot (`npm run store-screenshots`) | same | 45 |

App Store Connect has no Armenian, Bulgarian or Filipino, so `hy`, `bg` and `fil` have only the Google Play files.

Screenshots are rendered, not stored: `npm run store-screenshots` writes `store-screenshots/` — `play-phone/` (Phone
screenshots), `ios-iphone-6.9/` (iPhone 6.9" display), `ios-ipad-13/` (iPad 13" display; also fine as Play
10-inch tablet screenshots) and `feature-graphic/` (Play feature graphic), one folder or file per language.
`npm run play-preview` then writes `store-screenshots/play-preview.html`: how the texts and pictures of every language
would look in the Play app (the game's page and the lists it shows up in).

## Sending to Google Play

`npm run play-listing` (`scripts/play-listing.ts`) sends the texts and pictures of every language to Play through the
Google Play Developer API in one edit; it prints what would change and sends nothing until run with `--commit`
(`--tablet` adds the iPad screenshots as 10-inch tablet screenshots; folder names limit it to those languages).
Pictures already in Play are not sent again. It signs in with a service account key kept outside the project,
`~/.keystores/keen-eye-play-api.json` (or `PLAY_SERVICE_ACCOUNT`): Google Cloud Console → enable "Google Play Android
Developer API" → a service account → a JSON key; then Play Console → Users and permissions → invite the account's
email with "Manage store presence" for Keen Eye. The Play languages per folder are `PLAY_LANGUAGES` in the script.

## Language codes

| Folder | Google Play | App Store Connect |
|---|---|---|
| `en` | en-US (also en-GB, en-AU, en-CA, en-IN) | English (U.S.), also (U.K.), (Australia), (Canada) |
| `ru` | ru-RU | Russian |
| `hy` | hy-AM | — |
| `de` | de-DE | German |
| `fr` | fr-FR (also fr-CA) | French, French (Canada) |
| `es` | es-ES, es-419, es-US | Spanish (Spain), Spanish (Mexico) |
| `it` | it-IT | Italian |
| `pt` | pt-BR (also pt-PT) | Portuguese (Brazil), Portuguese (Portugal) |
| `nl` | nl-NL | Dutch |
| `pl` | pl-PL | Polish |
| `cs` | cs-CZ | Czech |
| `sk` | sk | Slovak |
| `hr` | hr | Croatian |
| `sl` | sl | Slovenian |
| `ro` | ro | Romanian |
| `bg` | bg | — |
| `uk` | uk | Ukrainian |
| `el` | el-GR | Greek |
| `hu` | hu-HU | Hungarian |
| `sv` | sv-SE | Swedish |
| `da` | da-DK | Danish |
| `nb` | no-NO | Norwegian |
| `fi` | fi-FI | Finnish |
| `lt` | lt | — |
| `tr` | tr-TR | Turkish |
| `ka` | ka-GE | — |
| `kk` | kk | — |
| `he` | iw-IL | Hebrew |
| `ar` | ar | Arabic |
| `ur` | ur | Urdu |
| `hi` | hi-IN | Hindi |
| `bn` | bn-BD | Bangla |
| `id` | id | Indonesian |
| `ms` | ms (also ms-MY) | Malay |
| `fil` | fil | — |
| `vi` | vi | Vietnamese |
| `th` | th | Thai |
| `zh` | zh-CN | Chinese (Simplified) |
| `zh-Hant` | zh-TW (also zh-HK) | Chinese (Traditional) |
| `ja` | ja-JP | Japanese |
| `ko` | ko-KR | Korean |

`pt` is written in Brazilian Portuguese and `es` in neutral Spanish; they still read well in Portugal and Spain.

## Store rules kept here

- Titles name the game and what it is — no "free", "best", "#1", prices or emoji (Google Play metadata policy).
- Keywords don't repeat words of the name or subtitle (App Store indexes them already) and name no other apps.
- The description promises only what the game has; no reviews or rankings are quoted.
- Every description also names the genre in English once, in its first sentence after the local term
  ("головоломка «найди отличия» (spot the difference)"), for players who search the store in English; never in the
  title or short description, where it would read as keyword stuffing.
- No text addresses children or parents (family, kids, all ages) while the Google Play target audience is 13+; see
  CLAUDE.md.
