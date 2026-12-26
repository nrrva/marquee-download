# Marquee

One Windows app for music, video, reading and everyday work. Everything is stored on your PC, with no account and no server.

## Open it

Double-click `Marquee.exe`. There is nothing to install.

- Windows may say it protected your PC, because the app isn't signed by a paid publisher certificate. Choose **More info**, then **Run anyway**.
- The first launch downloads yt-dlp, FFmpeg and Deno (about 250 MB) into the app's own folder. Progress shows at the bottom of the sidebar.
- Your library data is in `%APPDATA%\Marquee`. Back up that folder to keep your documents, notes and playlists.

## Build it on GitHub

1. Create an empty repository and upload everything in this folder, including the hidden `.github` folder.
2. Open the **Actions** tab. The build starts by itself and also starts the finished app on Windows to check it.
3. Open the finished run, download **Marquee-Windows** and extract it.

## What's inside

| Section | What it does |
| --- | --- |
| Music | Your files, playlists and likes. Search any artist and download their songs (songs only, not videos) |
| Radio, Podcasts, Audiobooks | Live stations, followed shows with offline copies, M4B and MP3 books with resume |
| Movies & TV | Folder scanner, optional TMDB posters, resume, subtitles, audio tracks, MKV and AVI. Finds YouTube's own free movies and opens them on YouTube |
| Reading | EPUB, PDF and CBZ. Finds free books, searches inside every book and brings over a Nightstand library |
| Photos | Your pictures by month |
| Documents | Headers, footers, page numbers, footnotes, comments, contents list, templates. Opens and saves Word, saves PDF |
| Spreadsheets | Sheet tabs, more than 120 functions, charts, filters, freeze, merge, color rules, drop-down lists. Opens and saves Excel |
| Photo editor | Layers, masks, curves, levels, healing, gradients, effects, adjustment layers, filters, PSD |
| Video editor | Multi-track timeline, transitions, keyframes, titles, captions, green screen, stabilize, reverse, voiceover, screen recording |
| Convert files | Batch conversion for video, audio, pictures, documents, PDF, spreadsheets, books and subtitles |
| Notes, Tasks, Subscriptions | Notes, reminders and calendar, what you pay each month |

Download only what you have the right to keep.

## Code map

```
.github/workflows/build-windows.yml   cloud build and Windows self-test
electron-builder.yml                  portable .exe settings
src/shared/      types.ts (every IPC call and data type), channels.ts
src/preload/     index.ts (the only bridge between the interface and Windows)
src/main/        index.ts      window, startup, self-test
                 db.ts         SQLite schema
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
