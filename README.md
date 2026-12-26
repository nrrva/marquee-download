# Marquee

One Windows app for music, video, reading and everyday work. Everything is stored on your PC, with no account and no server.

## Open it

Run `Marquee-Setup.exe` once. It installs in a few seconds, opens Marquee and puts it on the desktop. After that Marquee keeps itself up to date: it downloads new versions in the background and switches to them when it's closed.

- Windows may say it protected your PC, because the app isn't signed by a paid publisher certificate. Choose **More info**, then **Run anyway**.
- The first launch downloads yt-dlp, FFmpeg and Deno (about 250 MB) into the app's own folder. Progress shows at the bottom of the sidebar.
- Your library data is in `%APPDATA%\Marquee`. Settings > Backup copies it to another drive every day.

## Build and publish

Every push to `main` builds the installer and starts the finished app on Windows to check it. To publish, raise `version` in `package.json` and push the same commit to the `release` branch. The build then installs an older copy, makes sure it updates itself to the new version, and withdraws the release if it can't.

## What's inside

| Section | What it does |
| --- | --- |
| Music | Your files, playlists and likes. Search any artist and download their songs (songs only, not videos). Lyrics in time with the song, equalizer, crossfade, sleep timer, mixes |
| Radio, Podcasts, Audiobooks | Live stations, followed shows with offline copies, M4B and MP3 books with resume |
| Movies & TV | Folder scanner, optional TMDB posters, resume, subtitles, audio tracks, MKV and AVI. Finds YouTube's own free movies and opens them on YouTube |
| Reading | EPUB, PDF and CBZ, read aloud by voices that run on the PC. Finds free books, searches inside every book and brings over a Nightstand library |
| Photos | Your pictures by month |
| Documents | Real page breaks, tracked changes, comments, mail merge, footnotes, contents list, templates, read aloud. Opens and saves Word, saves PDF |
| Spreadsheets | Sheet tabs, more than 120 functions, pivot tables, charts, filters, freeze, merge, color rules, drop-down lists. Opens and saves Excel, charts included |
| Presentations | Themes, layouts, presenter view with notes and a timer. Opens and saves PowerPoint, saves PDF |
| PDF tools | Join, split, reorder, sign, fill in, mark up, compress |
| Photo editor | Layers, masks, curves, levels, healing, pen tool, background removal, remove and fill, RAW photos, effects, filters, PSD |
| Video editor | Multi-track timeline, transitions, keyframes, titles, captions from speech, motion tracking, several cameras lined up by sound, green screen, stabilize, voiceover, screen recording |
| Convert files | Batch conversion for video, audio, pictures, documents, PDF, spreadsheets, books and subtitles |
| Email | Gmail, Yahoo, iCloud and other IMAP accounts, with an app password |
| Passwords | Encrypted vault with its own master password, generator and one-time codes |
| Study, Budget | Flashcards that come back when you're about to forget them; accounts, budgets and bank file import |
| Notes, Tasks, Subscriptions | Notes, reminders and calendar, what you pay each month |
| Phone | Browse, play and send files from a phone on the same Wi-Fi |

Download only what you have the right to keep.

## Code map

```
.github/workflows/build-windows.yml   cloud build and Windows self-test
electron-builder.yml                  installer settings
src/shared/      types.ts (every IPC call and data type), channels.ts
src/preload/     index.ts (the only bridge between the interface and Windows)
src/main/        index.ts      window, startup, self-test
                 db.ts         SQLite schema
                 updates.ts    finds, downloads and installs new versions
                 speech.ts cutout.ts   speech and photo engines, each in a process of its own
                 vault.ts mail.ts phone.ts backup.ts
                 server.ts     127.0.0.1 streaming with range requests
                 stream.ts     playback planning, FFmpeg remux and conversion, subtitles
                 helpers.ts    yt-dlp, FFmpeg and Deno installer with checksum checks
                 downloads.ts  song and playlist downloads, queue and tagging
                 catalog.ts    artist and song search
                 freeMovies.ts YouTube's own free movies
                 freeBooks.ts  book search, using the modules in nightstand/
                 film.ts filmExport.ts   video editor media and exports
                 convert.ts    file conversion
                 music.ts library.ts tmdb.ts podcasts.ts radio.ts books.ts
                 reads.ts photos.ts documents.ts designs.ts tools.ts tasks.ts personal.ts
src/renderer/    App.tsx, components/, views/, state/, documents/, sheets/, studio/, film/, convert/
tests/           unit tests for names, formulas, feeds, ranges and playback planning
```

SQLite comes from Electron itself (`node:sqlite`), so the build has no native modules to compile.
