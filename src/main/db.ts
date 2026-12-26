import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'

// Electron ships SQLite inside Node itself, so there is no native module to
// compile, on this PC or in the cloud build.

const MIGRATIONS: string[] = [
  /* 1 */ `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE tracks (
    id             INTEGER PRIMARY KEY,
    path           TEXT NOT NULL UNIQUE COLLATE NOCASE,
    mtime          REAL NOT NULL,
    title          TEXT NOT NULL,
    artist         TEXT NOT NULL,
    album          TEXT NOT NULL DEFAULT '',
    duration       REAL NOT NULL DEFAULT 0,
    art            TEXT,
    youtube_id     TEXT,
    liked          INTEGER NOT NULL DEFAULT 0,
    play_count     INTEGER NOT NULL DEFAULT 0,
    last_played_at INTEGER,
    added_at       INTEGER NOT NULL
  );
  CREATE INDEX tracks_youtube ON tracks(youtube_id);
  CREATE INDEX tracks_last_played ON tracks(last_played_at);

  CREATE TABLE playlists (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    source_url TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE playlist_tracks (
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id    INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    position    REAL NOT NULL,
    PRIMARY KEY (playlist_id, track_id)
  );

  CREATE TABLE downloads (
    id          INTEGER PRIMARY KEY,
    youtube_id  TEXT NOT NULL,
    title       TEXT NOT NULL,
    channel     TEXT NOT NULL,
    kind        TEXT NOT NULL DEFAULT 'song' CHECK (kind IN ('song', 'video')),
    thumbnail   TEXT NOT NULL DEFAULT '',
    playlist_id INTEGER REFERENCES playlists(id) ON DELETE SET NULL,
    position    REAL,
    status      TEXT NOT NULL DEFAULT 'queued',
    error       TEXT,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX downloads_status ON downloads(status);

  CREATE TABLE titles (
    id         INTEGER PRIMARY KEY,
    kind       TEXT NOT NULL CHECK (kind IN ('movie', 'show', 'clip')),
    match_key  TEXT NOT NULL,
    name       TEXT NOT NULL,
    year       INTEGER,
    tmdb_id    INTEGER,
    overview   TEXT NOT NULL DEFAULT '',
    poster     TEXT,
    backdrop   TEXT,
    rating     REAL,
    runtime    INTEGER,
    genres     TEXT NOT NULL DEFAULT '[]',
    fetched_at INTEGER,
    added_at   INTEGER NOT NULL,
    UNIQUE (kind, match_key)
  );

  CREATE TABLE videos (
    id              INTEGER PRIMARY KEY,
    title_id        INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    path            TEXT NOT NULL UNIQUE COLLATE NOCASE,
    season          INTEGER,
    episode         INTEGER,
    name            TEXT NOT NULL DEFAULT '',
    overview        TEXT NOT NULL DEFAULT '',
    still           TEXT,
    duration        REAL NOT NULL DEFAULT 0,
    position        REAL NOT NULL DEFAULT 0,
    watched         INTEGER NOT NULL DEFAULT 0,
    last_watched_at INTEGER,
    added_at        INTEGER NOT NULL
  );
  CREATE INDEX videos_title ON videos(title_id, season, episode);
  CREATE INDEX videos_last_watched ON videos(last_watched_at);

  CREATE TABLE podcasts (
    id           INTEGER PRIMARY KEY,
    feed_url     TEXT NOT NULL UNIQUE,
    title        TEXT NOT NULL,
    author       TEXT NOT NULL DEFAULT '',
    description  TEXT NOT NULL DEFAULT '',
    art          TEXT,
    refreshed_at INTEGER NOT NULL DEFAULT 0,
    added_at     INTEGER NOT NULL
  );

  CREATE TABLE episodes (
    id             INTEGER PRIMARY KEY,
    podcast_id     INTEGER NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE,
    guid           TEXT NOT NULL,
    title          TEXT NOT NULL,
    description    TEXT NOT NULL DEFAULT '',
    audio_url      TEXT NOT NULL,
    published_at   INTEGER NOT NULL DEFAULT 0,
    duration       REAL NOT NULL DEFAULT 0,
    position       REAL NOT NULL DEFAULT 0,
    finished       INTEGER NOT NULL DEFAULT 0,
    last_played_at INTEGER,
    file           TEXT,
    UNIQUE (podcast_id, guid)
  );
  CREATE INDEX episodes_recent ON episodes(podcast_id, published_at DESC);

  CREATE TABLE books (
    id             INTEGER PRIMARY KEY,
    path           TEXT NOT NULL UNIQUE COLLATE NOCASE,
    title          TEXT NOT NULL,
    author         TEXT NOT NULL DEFAULT '',
    art            TEXT,
    file_id        INTEGER,
    position       REAL NOT NULL DEFAULT 0,
    finished       INTEGER NOT NULL DEFAULT 0,
    last_played_at INTEGER,
    added_at       INTEGER NOT NULL
  );

  CREATE TABLE book_files (
    id       INTEGER PRIMARY KEY,
    book_id  INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    path     TEXT NOT NULL UNIQUE COLLATE NOCASE,
    sort     INTEGER NOT NULL,
    title    TEXT NOT NULL,
    duration REAL NOT NULL DEFAULT 0
  );

  CREATE TABLE reads (
    id           INTEGER PRIMARY KEY,
    path         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    format       TEXT NOT NULL,
    title        TEXT NOT NULL,
    author       TEXT NOT NULL DEFAULT '',
    cover        TEXT,
    place        TEXT NOT NULL DEFAULT '',
    progress     REAL NOT NULL DEFAULT 0,
    last_read_at INTEGER,
    added_at     INTEGER NOT NULL
  );

  CREATE TABLE photos (
    id       INTEGER PRIMARY KEY,
    path     TEXT NOT NULL UNIQUE COLLATE NOCASE,
    mtime    REAL NOT NULL,
    taken_at INTEGER NOT NULL,
    liked    INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX photos_taken ON photos(taken_at DESC);

  CREATE TABLE notes (
    id         INTEGER PRIMARY KEY,
    body       TEXT NOT NULL DEFAULT '',
    pinned     INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE documents (
    id         INTEGER PRIMARY KEY,
    title      TEXT NOT NULL DEFAULT '',
    html       TEXT NOT NULL DEFAULT '',
    preview    TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE designs (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    content    TEXT NOT NULL,
    thumb      TEXT,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE sheets (
    id         INTEGER PRIMARY KEY,
    title      TEXT NOT NULL DEFAULT '',
    content    TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE tasks (
    id       INTEGER PRIMARY KEY,
    title    TEXT NOT NULL,
    due      TEXT,
    time     TEXT,
    repeat   TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'day', 'week', 'month', 'year')),
    done_at  INTEGER,
    reminded INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE subscriptions (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    price       REAL NOT NULL,
    cycle       TEXT NOT NULL CHECK (cycle IN ('month', 'year')),
    renews_on   TEXT,
    canceled_at INTEGER
  );

  CREATE TABLE stations (
    uuid     TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    url      TEXT NOT NULL,
    icon     TEXT NOT NULL DEFAULT '',
    detail   TEXT NOT NULL DEFAULT '',
    added_at INTEGER NOT NULL
  );
  `,
  /* 2: video editor */ `
  CREATE TABLE films (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    content    TEXT NOT NULL,
    thumb      TEXT,
    duration   REAL NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE film_media (
    id        TEXT PRIMARY KEY,
    path      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    play_path TEXT,
    name      TEXT NOT NULL,
    kind      TEXT NOT NULL CHECK (kind IN ('video', 'audio', 'image')),
    duration  REAL NOT NULL DEFAULT 0,
    width     INTEGER NOT NULL DEFAULT 0,
    height    INTEGER NOT NULL DEFAULT 0,
    has_audio INTEGER NOT NULL DEFAULT 0,
    hd_color  INTEGER NOT NULL DEFAULT 0,
    strip     TEXT,
    strip_n   INTEGER NOT NULL DEFAULT 0,
    peaks     BLOB
  );
  `,
  /* 3: songs from the music catalog, books from Nightstand's sites */ `
  ALTER TABLE tracks ADD COLUMN catalog_id TEXT;
  ALTER TABLE downloads ADD COLUMN song TEXT;
  ALTER TABLE reads ADD COLUMN source TEXT;
  CREATE INDEX tracks_catalog ON tracks(catalog_id);
  `,
  /* 4: version 3 */ `
  CREATE TABLE secrets (name TEXT PRIMARY KEY, value BLOB NOT NULL);

  CREATE TABLE lyrics (
    track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
    text     TEXT NOT NULL,
    source   TEXT NOT NULL,
    offset   REAL NOT NULL DEFAULT 0
  );

  CREATE TABLE decks (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE cards (
    id       INTEGER PRIMARY KEY,
    deck_id  INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    front    TEXT NOT NULL,
    back     TEXT NOT NULL,
    due_at   INTEGER NOT NULL DEFAULT 0,
    interval REAL NOT NULL DEFAULT 0,
    ease     REAL NOT NULL DEFAULT 2.5,
    reps     INTEGER NOT NULL DEFAULT 0,
    lapses   INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX cards_deck ON cards(deck_id);

  CREATE TABLE money_accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL, opening REAL NOT NULL DEFAULT 0);
  CREATE TABLE money_categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, budget REAL, income INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE money_rules (pattern TEXT PRIMARY KEY COLLATE NOCASE, category_id INTEGER NOT NULL REFERENCES money_categories(id) ON DELETE CASCADE);
  CREATE TABLE money_entries (
    id          INTEGER PRIMARY KEY,
    account_id  INTEGER NOT NULL REFERENCES money_accounts(id) ON DELETE CASCADE,
    date        TEXT NOT NULL,
    payee       TEXT NOT NULL,
    amount      REAL NOT NULL,
    category_id INTEGER REFERENCES money_categories(id) ON DELETE SET NULL,
    note        TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX money_entries_date ON money_entries(date);

  CREATE TABLE decks_of_slides (id INTEGER PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL, updated_at INTEGER NOT NULL);

  CREATE TABLE vault (id INTEGER PRIMARY KEY CHECK (id = 1), salt BLOB NOT NULL, data BLOB NOT NULL);

  CREATE TABLE mail_accounts (
    id        INTEGER PRIMARY KEY,
    email     TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name      TEXT NOT NULL,
    imap_host TEXT NOT NULL,
    imap_port INTEGER NOT NULL,
    smtp_host TEXT NOT NULL,
    smtp_port INTEGER NOT NULL
  );
  `
]

export type Row = Record<string, any>

let db: DatabaseSync
const statements = new Map<string, StatementSync>()

export function openDatabase(file: string): void {
  db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;')
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  for (let i = version; i < MIGRATIONS.length; i++) {
    tx(() => {
      db.exec(MIGRATIONS[i])
      db.exec(`PRAGMA user_version = ${i + 1}`)
    })
  }
}

export function closeDatabase(): void {
  statements.clear()
  db?.close()
}

function prepare(sql: string): StatementSync {
  let statement = statements.get(sql)
  if (!statement) statements.set(sql, (statement = db.prepare(sql)))
  return statement
}

export const all = (sql: string, ...params: SQLInputValue[]): Row[] => prepare(sql).all(...params) as Row[]
export const get = (sql: string, ...params: SQLInputValue[]): Row | undefined =>
  prepare(sql).get(...params) as Row | undefined
export const run = (sql: string, ...params: SQLInputValue[]): { id: number; changes: number } => {
  const result = prepare(sql).run(...params)
  return { id: Number(result.lastInsertRowid), changes: Number(result.changes) }
}

/** Runs `work` in a transaction. It must be synchronous and not nested. */
export function tx<T>(work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
