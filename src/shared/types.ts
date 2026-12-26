export interface Track {
  id: number
  title: string
  artist: string
  album: string
  duration: number
  liked: boolean
  addedAt: number
  lastPlayedAt: number | null
  plays: number
  youtubeId: string | null
  catalogId: string | null
  url: string
  art: string | null
}

export interface Lyrics { text: string; source: string; /** Seconds to show lines later (or earlier, when negative). */ offset: number }

export interface Playlist {
  id: number
  name: string
  count: number
  duration: number
  art: string | null
}

export interface YtResult {
  id: string
  title: string
  channel: string
  duration: number
  thumbnail: string
}

export interface CatalogArtist {
  id: string
  name: string
  genre: string
  art: string | null
}

export interface CatalogSong {
  id: string
  title: string
  artist: string
  artistId: string
  album: string
  albumId: string
  kind: 'album' | 'ep' | 'single'
  year: number | null
  /** Order on its album. */
  number: number
  duration: number
  art: string | null
  /** The censored version. */
  clean: boolean
}

export interface CatalogResults { artists: CatalogArtist[]; songs: CatalogSong[] }

export type DownloadStatus = 'queued' | 'downloading' | 'processing' | 'done' | 'failed' | 'canceled'

export interface Download {
  id: number
  youtubeId: string
  title: string
  channel: string
  thumbnail: string
  playlistName: string | null
  status: DownloadStatus
  /** 0..1 */
  progress: number
  /** bytes per second */
  speed: number
  eta: number
  error: string | null
}

/** A clip is a video saved from YouTube. */
export type TitleKind = 'movie' | 'show' | 'clip'


export interface Title {
  id: number
  kind: TitleKind
  name: string
  year: number | null
  overview: string
  poster: string | null
  backdrop: string | null
  rating: number | null
  runtime: number | null
  genres: string[]
  addedAt: number
  videoCount: number
  watchedCount: number
}

export interface Video {
  id: number
  titleId: number
  season: number | null
  episode: number | null
  name: string
  overview: string
  still: string | null
  duration: number
  position: number
  watched: boolean
  fileName: string
}

export interface TitleDetail extends Title {
  videos: Video[]
  /** What the big button should play. */
  nextUp: number | null
}

export interface ContinueItem {
  video: Video
  title: Title
}

export interface MediaTrack {
  index: number
  label: string
}

export interface SubtitleTrack {
  /** "file:<name>" for a file beside the video, "stream:<n>" for an embedded one */
  ref: string
  label: string
}

export interface Cue {
  start: number
  end: number
  text: string
}

export interface Word { text: string; start: number; end: number }

export type SpeechPackName = 'voice' | 'voice-plus' | 'captions' | 'captions-plus'
export interface SpeechPack { name: SpeechPackName; label: string; mb: number; installed: boolean; /** 0..1 while downloading. */ progress: number | null }

export interface StreamInfo {
  mode: 'direct' | 'remux' | 'transcode'
  url: string
  /** Seconds of the film at which this stream's clock reads 0. */
  offset: number
  duration: number
  audio: MediaTrack[]
  subtitles: SubtitleTrack[]
}

export interface StreamOptions {
  start: number
  audio: number
  hevc: boolean
  forceTranscode: boolean
}

export interface TmdbCandidate {
  id: number
  name: string
  year: number | null
  overview: string
  poster: string | null
}

export interface PodcastResult {
  feedUrl: string
  title: string
  author: string
  art: string | null
}

export interface Podcast {
  id: number
  title: string
  author: string
  description: string
  art: string | null
  feedUrl: string
  latestAt: number
}

export interface Episode {
  id: number
  podcastId: number
  podcastTitle: string
  title: string
  description: string
  publishedAt: number
  duration: number
  position: number
  finished: boolean
  url: string
  art: string | null
  /** null: streams from the web. 0..1: downloading. 'saved': plays offline. */
  offline: number | 'saved' | null
}

export interface Book {
  id: number
  title: string
  author: string
  art: string | null
  duration: number
  /** Seconds listened across the whole book. */
  listened: number
  finished: boolean
  lastPlayedAt: number | null
}

export interface BookFile {
  id: number
  title: string
  duration: number
  url: string
}

export interface Chapter {
  title: string
  start: number
}

export interface BookDetail extends Book {
  files: BookFile[]
  /** Chapter marks inside a single-file book. */
  chapters: Chapter[]
  fileId: number
  position: number
}

export interface Read {
  id: number
  format: 'epub' | 'pdf' | 'cbz'
  title: string
  author: string
  cover: string | null
  progress: number
  lastReadAt: number | null
  /** Where a book found online came from. */
  source: string | null
}

export type BookSite = 'gutenberg' | 'standard' | 'archive' | 'textbooks' | 'smashwords'

export interface FreeBook {
  id: string
  title: string
  author: string
  year: number | null
  cover: string | null
  /** Set for sites that hand books out on their own page. */
  page: string | null
  rating: number | null
  ratings: number
}

export interface NewerList {
  ready: boolean
  problem: string
  working: { phase: 'downloading' | 'sorting'; done: number; total: number; seen: number } | null
}

export interface BookHits {
  id: number
  count: number
  /** True when these are near matches and not the exact words. */
  close: boolean
  hits: { section: number; before: string; match: string; after: string }[]
}

export interface ReadDetail extends Read {
  /** Where the reader stopped: section or page number, then how far down it. */
  section: number
  offset: number
  /** EPUB: chapter files in order. CBZ: page image addresses. PDF: the file address. */
  sections: string[]
  contents: { label: string; section: number; anchor: string }[]
}

export interface Photo {
  id: number
  takenAt: number
  liked: boolean
  name: string
  url: string
  thumb: string
}

export interface Note {
  id: number
  body: string
  pinned: boolean
  updatedAt: number
}

export interface DocumentInfo {
  id: number
  title: string
  preview: string
  updatedAt: number
}

export interface DocumentFile extends DocumentInfo {
  html: string
}

export interface DesignInfo {
  id: number
  name: string
  thumb: string | null
  updatedAt: number
}

/** A photo editor project. Each layer's pixels are a PNG named by `image`. */
export interface DesignContent {
  width: number
  height: number
  layers: { image: string; [setting: string]: unknown }[]
}

export interface SheetInfo {
  id: number
  title: string
  updatedAt: number
}

export interface Task {
  id: number
  title: string
  /** yyyy-mm-dd */
  due: string | null
  /** hh:mm, 24 hour */
  time: string | null
  repeat: 'none' | 'day' | 'week' | 'month' | 'year'
  doneAt: number | null
}

export interface MediaFile {
  id: string
  name: string
  url: string
  duration: number
  width: number
  height: number
  hasAudio: boolean
}

/** A file used in video projects. */
export interface FilmMedia {
  id: string
  name: string
  kind: 'video' | 'audio' | 'image'
  duration: number
  width: number
  height: number
  hasAudio: boolean
  url: string
  /** 0..1 while an unusual format is being converted for editing. */
  preparing: number | null
  missing: boolean
  /** One wide picture holding `stripCount` evenly spaced frames. */
  strip: string | null
  stripCount: number
  /** Loudness, 50 values a second, 0..255. */
  peaks: Uint8Array | null
}

export interface FilmInfo {
  id: number
  name: string
  thumb: string | null
  duration: number
  updatedAt: number
}

/** A stretch of sound in the finished film. */
export interface SoundPiece {
  id: string
  mediaId: string
  /** Seconds into the file. */
  in: number
  start: number
  duration: number
  speed: number
  gain: number
  fadeIn: number
  fadeOut: number
}

export interface ExportSpec {
  name: string
  format: 'mp4' | 'webm' | 'gif' | 'mp3' | 'wav'
  width: number
  height: number
  fps: number
  duration: number
  quality: 'high' | 'medium' | 'small'
  sounds: SoundPiece[]
}

export type MediaProcess = 'reverse' | 'stabilize' | 'denoise' | 'loudness' | 'frame'

export type ConvertKind = 'video' | 'audio' | 'picture' | 'document' | 'pdf' | 'sheet' | 'book' | 'subtitle'
export interface ConvertFile { id: string; name: string; extension: string; kind: ConvertKind | null; bytes: number }
export interface ConvertOptions { quality: 'high' | 'medium' | 'small'; /** Tallest picture; 0 keeps the original. */ height: number }

/** A movie YouTube itself offers free with ads. */
export interface FreeMovie { id: string; title: string; year: number | null; genre: string; length: string; about: string; cast: string; art: string | null }

export interface ToolJob {
  fileId: string
  start: number
  end: number
  format: 'mp4' | 'webm' | 'gif' | 'mp3' | 'wav'
  /** Tallest side of the picture; 0 keeps the original. */
  height: number
  quality: 'high' | 'medium' | 'small'
  shape: 'original' | 'vertical' | 'square'
  speed: number
  mute: boolean
}

export interface Subscription {
  id: number
  name: string
  price: number
  cycle: 'month' | 'year'
  /** yyyy-mm-dd */
  renewsOn: string | null
  canceledAt: number | null
}

export interface Station {
  uuid: string
  name: string
  url: string
  icon: string
  detail: string
  saved: boolean
}

export interface Settings {
  musicFolder: string
  extraMusicFolders: string[]
  movieFolders: string[]
  tvFolders: string[]
  audiobookFolders: string[]
  readingFolders: string[]
  bookFolder: string
  photoFolders: string[]
  clipFolder: string
  tmdbKey: string
  audioFormat: 'm4a' | 'mp3'
  autoUpdate: boolean
  /** Null until a backup folder is chosen. */
  backupFolder: string | null
  /** Copy music, books and photos too, not only what's made in Marquee. */
  backupFiles: boolean
  phoneAccess: boolean
}

export interface StorageItem {
  id: string
  label: string
  note: string
  bytes: number
  count: number | null
  /** What clearing it does, when it can be cleared. */
  clear: string | null
}
export interface StorageReport { free: number; total: number; items: StorageItem[]; averageSong: number }

export interface BackupStatus {
  copies: { name: string; at: number; bytes: number }[]
  running: boolean
  message: string | null
  error: boolean
}

export type VaultKind = 'login' | 'card' | 'note'
export interface VaultItem {
  id: string
  kind: VaultKind
  title: string
  username: string
  password: string
  url: string
  /** The secret behind six-digit sign-in codes. */
  totp: string
  notes: string
  favorite: boolean
  card: { number: string; holder: string; expiry: string; code: string } | null
  history: { password: string; at: number }[]
  updatedAt: number
}

export interface PhoneStatus { on: boolean; url: string | null; qr: string | null; pin: string; phones: number; error: string | null }
export interface NowPlaying { title: string; artist: string; art: string | null; playing: boolean; volume: number }
export type RemoteAction = { do: 'toggle' | 'next' | 'previous' } | { do: 'volume'; value: number } | { do: 'play'; trackId: number }

export interface MailAccount { id: number; email: string; name: string; imapHost: string; imapPort: number; smtpHost: string; smtpPort: number }
export interface MailFolder { path: string; name: string; use: 'inbox' | 'sent' | 'drafts' | 'archive' | 'junk' | 'trash' | null; unread: number }
export interface MailAddress { name: string; email: string }
export interface MailSummary { uid: number; from: MailAddress; to: MailAddress[]; subject: string; date: number; seen: boolean; flagged: boolean; attachment: boolean }
export interface MailMessage extends MailSummary {
  cc: MailAddress[]
  html: string | null
  text: string
  messageId: string
  references: string[]
  attachments: { index: number; name: string; bytes: number }[]
}
export interface MailDraft {
  to: string
  cc: string
  bcc: string
  subject: string
  html: string
  text: string
  inReplyTo: string | null
  references: string[]
  attachments: PickedFile[]
}

/** How a RAW photo is turned into a picture. */
export interface RawLook { bright: number; whiteBalance: 'camera' | 'auto' | 'daylight'; highlights: boolean; denoise: number }
/** Red, green and blue for every pixel. */
export interface RawPhoto { width: number; height: number; data: Uint8Array; camera: string }
export interface PickedFile { name: string; data: Uint8Array }

export interface ShowInfo { id: number; title: string; updatedAt: number; first: string | null }

export interface Look {
  theme: string
  /** Replaces the theme's own accent color. */
  accent: string | null
  backdrop: string
  /** 0..100: how much of the theme's color covers the background. */
  dim: number
  blur: number
  motion: boolean
}

export interface UpdateStatus {
  state: 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'error' | 'unsupported'
  version: string
  /** The version being fetched or waiting to install. */
  next: string | null
  /** 0..1 */
  progress: number
  error: string | null
  checkedAt: number | null
  /** Whether a GitHub key has been entered. */
  hasKey: boolean
  /** The place updates come from is private, so a key is required. */
  needsKey: boolean
}

export type HelperName = 'yt-dlp' | 'ffmpeg' | 'deno'

export interface HelperStatus {
  name: HelperName
  purpose: string
  version: string | null
  state: 'missing' | 'downloading' | 'installing' | 'ready' | 'error'
  /** 0..1 while downloading */
  progress: number
  error: string | null
}

export type ScanScope = 'music' | 'video' | 'books' | 'reads' | 'photos'

export interface ScanStatus {
  scope: ScanScope
  running: boolean
  done: number
  total: number
  message: string
}

export interface Deck { id: number; name: string; count: number; fresh: number; due: number; known: number }
export interface Card { id: number; front: string; back: string; dueAt: number; /** Days until the next look. */ interval: number; ease: number; reps: number; lapses: number }

export interface MoneyAccount { id: number; name: string; opening: number; balance: number; count: number }
export interface MoneyCategory { id: number; name: string; /** Per month. */ budget: number | null; income: boolean }
export interface MoneyEntry { id: number; accountId: number; /** yyyy-mm-dd */ date: string; payee: string; /** Money out is negative. */ amount: number; categoryId: number | null; note: string }

/** Every call the interface can make to the main process. */
export interface Api {
  getTracks(): Track[]
  setLiked(trackId: number, liked: boolean): void
  markPlayed(trackId: number): void
  updateTrack(trackId: number, patch: { title: string; artist: string; album: string }): void
  deleteTrack(trackId: number): void
  showTrack(trackId: number): void

  /** Null when none were found. `search` ignores what's saved and looks online again. */
  getLyrics(trackId: number, search: boolean): Lyrics | null
  saveLyrics(trackId: number, text: string, offset: number): void
  /** Songs by the artists played most that aren't in the library. */
  getSuggestions(): CatalogSong[]

  getPlaylists(): Playlist[]
  getPlaylistTracks(playlistId: number): Track[]
  createPlaylist(name: string): number
  renamePlaylist(playlistId: number, name: string): void
  deletePlaylist(playlistId: number): void
  addToPlaylist(playlistId: number, trackIds: number[]): void
  removeFromPlaylist(playlistId: number, trackId: number): void
  reorderPlaylist(playlistId: number, trackIds: number[]): void

  searchCatalog(query: string): CatalogResults
  getArtistSongs(artistId: string): CatalogSong[]
  /** Adds songs to the queue, and to a playlist of that name when one is given. */
  downloadSongs(songs: CatalogSong[], playlistName: string | null): { queued: number; playlistId: number | null }
  deleteClip(titleId: number): void
  importPlaylist(url: string): { playlistId: number; name: string; total: number }
  getDownloads(): Download[]
  cancelDownload(id: number): void
  retryDownload(id: number): void
  cancelAllDownloads(): void
  retryFailedDownloads(): void
  clearFinishedDownloads(): void

  getTitles(): Title[]
  getTitle(titleId: number): TitleDetail | null
  getContinueWatching(): ContinueItem[]
  searchTmdb(kind: TitleKind, query: string): TmdbCandidate[]
  matchTitle(titleId: number, tmdbId: number): void

  prepareStream(videoId: number, options: StreamOptions): StreamInfo
  saveProgress(videoId: number, position: number, duration: number): void
  setWatched(videoId: number, watched: boolean): void
  loadSubtitles(videoId: number, ref: string): Cue[]
  pickSubtitles(): { name: string; cues: Cue[] } | null
  openExternally(videoId: number): void

  searchPodcasts(query: string): PodcastResult[]
  followPodcast(feedUrl: string): number
  unfollowPodcast(id: number): void
  refreshPodcasts(): void
  getPodcasts(): Podcast[]
  getEpisodes(podcastId: number): Episode[]
  getRecentEpisodes(): Episode[]
  getEpisodesInProgress(): Episode[]
  saveEpisodeProgress(id: number, position: number, duration: number): void
  setEpisodeFinished(id: number, finished: boolean): void
  saveEpisodeOffline(id: number): void
  removeEpisodeOffline(id: number): void

  getBooks(): Book[]
  getBook(id: number): BookDetail | null
  saveBookProgress(id: number, fileId: number, position: number): void
  setBookFinished(id: number, finished: boolean): void

  getReads(): Read[]
  getRead(id: number): ReadDetail | null
  /** One EPUB chapter as HTML, ready for the reader's frame. */
  getChapter(id: number, section: number): string
  saveReadPlace(id: number, section: number, offset: number, progress: number): void

  findBooks(site: BookSite, query: string, page: number): { books: FreeBook[]; more: boolean }
  addFreeBook(id: string): number
  getNewerList(): NewerList
  fetchNewerList(): void
  addBookFiles(): number
  countNightstandBooks(): number
  importNightstand(): number
  searchInBooks(query: string): BookHits[]
  findInBook(id: number, query: string): BookHits
  saveBookCopy(id: number, format: 'pdf' | 'txt'): string | null

  getPhotos(): Photo[]
  setPhotoLiked(id: number, liked: boolean): void
  showPhoto(id: number): void
  deletePhoto(id: number): void

  getNotes(): Note[]
  createNote(): number
  saveNote(id: number, body: string): void
  setNotePinned(id: number, pinned: boolean): void
  deleteNote(id: number): void

  getDocuments(): DocumentInfo[]
  getDocument(id: number): DocumentFile | null
  createDocument(title: string, html: string): number
  saveDocument(id: number, title: string, html: string, preview: string): void
  deleteDocument(id: number): void
  /** Returns the file name, or null when the save dialog was closed. */
  savePdf(title: string, html: string): string | null
  makePdf(html: string): Uint8Array
  printDocument(html: string): void

  getDesigns(): DesignInfo[]
  getDesign(id: number): { name: string; content: DesignContent; imageBase: string } | null
  createDesign(name: string): number
  saveDesign(id: number, name: string, content: DesignContent, images: { name: string; data: Uint8Array }[], thumb: Uint8Array): void
  deleteDesign(id: number): void

  getSheets(): SheetInfo[]
  getSheet(id: number): { title: string; content: string } | null
  createSheet(title: string, content: string): number
  saveSheet(id: number, title: string, content: string): void
  deleteSheet(id: number): void

  getTasks(): Task[]
  saveTask(task: Omit<Task, 'id' | 'doneAt'> & { id: number | null }): void
  /** Finishing a repeating task moves it to its next date. */
  setTaskDone(id: number, done: boolean): void
  deleteTask(id: number): void

  getFilms(): FilmInfo[]
  getFilm(id: number): { name: string; content: string } | null
  createFilm(name: string, content: string): number
  saveFilm(id: number, name: string, content: string, duration: number, thumb: Uint8Array | null): void
  deleteFilm(id: number): void
  /** Opens a file picker when no paths are given. */
  importFilmMedia(paths: string[] | null): FilmMedia[]
  getFilmMedia(ids: string[]): FilmMedia[]
  importTrackToFilm(trackId: number): FilmMedia[]
  relinkFilmMedia(id: string): FilmMedia | null
  saveVoiceover(data: Uint8Array): FilmMedia[]
  /** Makes a new file from part of another one. */
  processFilmMedia(id: string, process: MediaProcess, from: number, duration: number): FilmMedia
  pickSubtitleFile(): { name: string; cues: Cue[] } | null
  /** Asks where to save and starts the encoder. Returns false when canceled. */
  startExport(spec: ExportSpec): boolean
  exportFrame(pixels: Uint8Array): void
  finishExport(): string
  cancelExport(): void

  pickMedia(): MediaFile | null
  /** Returns the saved file's name, or null when canceled. */
  runTool(job: ToolJob): string | null
  cancelTool(): void

  findFreeMovies(query: string): FreeMovie[]
  openFreeMovie(id: string): void

  /** Opens a file picker when no paths are given. */
  addConvertFiles(paths: string[] | null): ConvertFile[]
  readConvertFile(id: string): Uint8Array
  readEpubText(id: string): { title: string; author: string; blocks: ['h' | 'p' | 'v', string][] }
  decodePicture(id: string): Uint8Array
  /** These four give back where the new file is. */
  encodePicture(id: string, png: Uint8Array, to: 'bmp' | 'tiff' | 'gif' | 'avif' | 'ico', quality: ConvertOptions['quality'], folder: string | null): string
  writeConverted(id: string, extension: string, data: Uint8Array, folder: string | null, tail?: string): string
  convertHtml(id: string, html: string, to: 'pdf' | 'epub', folder: string | null): string
  convertMedia(id: string, to: string, options: ConvertOptions, folder: string | null): string
  cancelConvert(): void
  showConverted(path: string): void

  getSubscriptions(): Subscription[]
  saveSubscription(subscription: Omit<Subscription, 'id'> & { id: number | null }): void
  deleteSubscription(id: number): void

  getDecks(): Deck[]
  getCards(deckId: number): Card[]
  saveDeck(id: number | null, name: string, cards: { id: number | null; front: string; back: string }[]): number
  deleteDeck(id: number): void
  resetDeck(id: number): void
  gradeCard(id: number, grade: 'again' | 'hard' | 'good' | 'easy'): Card

  getMoneyAccounts(): MoneyAccount[]
  saveMoneyAccount(id: number | null, name: string, opening: number): number
  deleteMoneyAccount(id: number): void
  getMoneyCategories(): MoneyCategory[]
  saveMoneyCategory(category: Omit<MoneyCategory, 'id'> & { id: number | null }): void
  deleteMoneyCategory(id: number): void
  getMoneyEntries(): MoneyEntry[]
  saveMoneyEntry(entry: Omit<MoneyEntry, 'id'> & { id: number | null }): void
  deleteMoneyEntries(ids: number[]): void
  sortMoneyEntries(ids: number[], categoryId: number | null): void
  importMoneyRows(accountId: number, rows: { date: string; payee: string; amount: number }[]): { added: number; known: number }

  searchStations(query: string): Station[]
  getSavedStations(): Station[]
  setStationSaved(station: Station, saved: boolean): void

  scan(scope: ScanScope): void
  readyToClose(): void
  getSettings(): Settings
  saveSettings(patch: Partial<Settings>): Settings
  pickFolder(): string | null
  getPicturesFolder(): string
  checkTmdbKey(key: string): { ok: boolean; message: string }

  getHelpers(): HelperStatus[]
  installHelpers(force: boolean): void
  updateYtDlp(): string

  getSpeechPacks(): SpeechPack[]
  installSpeechPack(name: SpeechPackName): void
  removeSpeechPack(name: SpeechPackName): void
  /** One sentence or so as a WAV file. */
  speak(text: string, pack: 'voice' | 'voice-plus', voice: number, speed: number): Uint8Array
  transcribeFilm(mediaId: string, anyLanguage: boolean, from: number, duration: number): Word[]
  stopSpeech(): void

  getStorage(): StorageReport
  clearStorage(id: string): void

  /** Opens a file picker and reads what was chosen. */
  pickFiles(title: string, extensions: string[], many: boolean): PickedFile[]
  /** Asks where to save. Returns the file's name, or null when canceled. */
  saveFileAs(name: string, data: Uint8Array): string | null
  /** Asks for a folder and writes every file there. Returns the folder's name. */
  saveFilesAs(files: PickedFile[]): string | null

  getBackup(): BackupStatus
  backupNow(): void
  /** Brings back a copy and restarts Marquee. */
  restoreBackup(name: string): void

  getVaultState(): 'none' | 'locked' | 'open'
  createVault(password: string): void
  openVault(password: string): VaultItem[]
  readVault(): VaultItem[]
  saveVault(items: VaultItem[]): void
  lockVault(): void
  changeVaultPassword(before: string, after: string): void
  eraseVault(): void
  /** Copies a password and clears it from the clipboard 30 seconds later. */
  copySecret(text: string): void
  /** How many known leaks each password is in. Only the first 5 characters of a scrambled copy are sent. */
  countLeaks(passwords: string[]): number[]

  getPhone(): PhoneStatus
  setPhone(on: boolean): PhoneStatus
  forgetPhones(): PhoneStatus
  setNowPlaying(now: NowPlaying | null): void

  getMailAccounts(): MailAccount[]
  /** Signs in first, and saves only when that works. */
  addMailAccount(account: Omit<MailAccount, 'id'>, password: string): number
  removeMailAccount(id: number): void
  getMailFolders(accountId: number): MailFolder[]
  getMail(accountId: number, folder: string, before: number, search: string): { messages: MailSummary[]; more: boolean }
  getMailMessage(accountId: number, folder: string, uid: number): MailMessage
  saveMailAttachment(accountId: number, folder: string, uid: number, index: number): string | null
  flagMail(accountId: number, folder: string, uids: number[], flag: 'seen' | 'flagged', on: boolean): void
  moveMail(accountId: number, folder: string, uids: number[], to: string): void
  sendMail(accountId: number, draft: MailDraft): void

  getShows(): ShowInfo[]
  getShow(id: number): { title: string; content: string } | null
  createShow(title: string, content: string): number
  saveShow(id: number, title: string, content: string): void
  deleteShow(id: number): void

  /** Downloads a picture model the first time, then returns its address. */
  hasSubjectFinder(quality: 'fast' | 'best'): boolean
  findSubject(quality: 'fast' | 'best', pixels: Uint8Array): Uint8Array
  developRaw(data: Uint8Array | null, look: RawLook, small: boolean): RawPhoto
  fillHole(width: number, height: number, pixels: Uint8Array, hole: Uint8Array): Uint8Array
  /** Words spoken in a file on the Convert page. */
  transcribeConvert(id: string, anyLanguage: boolean): Word[]

  setWindowColors(background: string, symbols: string): void
  /** Asks for a picture or video to put behind the app. False when canceled. */
  pickBackdrop(): boolean
  getBackdropUrl(): string | null

  getUpdate(): UpdateStatus
  checkForUpdate(): UpdateStatus
  setUpdateKey(key: string): void
  /** Saves, closes, installs the new version and opens it. */
  restartToUpdate(): void
}

export type ApiName = keyof Api

/** The same calls as the interface sees them: always async. */
export type AsyncApi = {
  [K in ApiName]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>>
}

export interface Events {
  downloads: Download[]
  helpers: HelperStatus[]
  update: UpdateStatus
  'speech-packs': SpeechPack[]
  'speech-progress': number
  scan: ScanStatus
  'music-changed': null
  backup: BackupStatus
  'vault-locked': null
  remote: RemoteAction
  'mail-new': { accountId: number; folder: string }
  /** 0..1 */
  'cutout-progress': number
  'video-changed': null
  'podcasts-changed': null
  'books-changed': null
  'reads-changed': null
  'photos-changed': null
  'tasks-changed': null
  /** 0..1 */
  'tool-progress': number
  'film-media': FilmMedia
  'convert-progress': { id: string; value: number }
  /** The window is about to close: save, then call readyToClose. */
  closing: null
}

export type EventName = keyof Events

export interface Bridge {
  call: AsyncApi
  /** Where a file dropped onto the window is on disk. */
  pathFor(file: File): string
  on<K extends EventName>(name: K, listener: (payload: Events[K]) => void): () => void
}
