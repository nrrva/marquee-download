import { basename } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { Api, ApiName } from '@shared/types'
import * as backup from './backup'
import * as books from './books'
import { getArtistSongs, getSuggestions, searchCatalog } from './catalog'
import * as convert from './convert'
import * as cutout from './cutout'
import { get, run } from './db'
import * as designs from './designs'
import * as documents from './documents'
import * as downloads from './downloads'
import { emit } from './events'
import * as files from './files'
import * as film from './film'
import * as filmExport from './filmExport'
import * as freeBooks from './freeBooks'
import { findFreeMovies } from './freeMovies'
import { getHelpers, installHelpers, updateYtDlp } from './helpers'
import * as library from './library'
import { getLyrics, saveLyrics } from './lyrics'
import * as look from './look'
import * as mail from './mail'
import * as money from './money'
import * as music from './music'
import * as personal from './personal'
import * as phone from './phone'
import * as photos from './photos'
import * as podcasts from './podcasts'
import * as radio from './radio'
import * as reads from './reads'
import { scan } from './scan'
import { getSettings, saveSettings } from './settings'
import * as shows from './shows'
import * as speech from './speech'
import * as storage from './storage'
import * as study from './study'
import * as tasks from './tasks'
import * as tools from './tools'
import { loadSubtitles, prepareStream, readSubtitleFile } from './stream'
import { checkForUpdate, getUpdate, restartToUpdate, setUpdateKey } from './updates'
import * as vault from './vault'
import { checkTmdbKey, matchTitle, searchTmdb } from './tmdb'

type Handlers = {
  [K in ApiName]: (...args: Parameters<Api[K]>) => ReturnType<Api[K]> | Promise<ReturnType<Api[K]>>
}

const musicChanged = () => emit('music-changed', null)

const handlers: Handlers = {
  getTracks: music.getTracks,
  setLiked(id, liked) {
    run('UPDATE tracks SET liked = ? WHERE id = ?', liked ? 1 : 0, id)
    musicChanged()
  },
  markPlayed(id) {
    run('UPDATE tracks SET play_count = play_count + 1, last_played_at = ? WHERE id = ?', Date.now(), id)
    musicChanged()
  },
  updateTrack(id, { title, artist, album }) {
    run('UPDATE tracks SET title = ?, artist = ?, album = ? WHERE id = ?', title.trim() || 'Untitled', artist.trim() || 'Unknown artist', album.trim(), id)
    musicChanged()
  },
  async deleteTrack(id) {
    await shell.trashItem(music.trackPath(id))
    run('DELETE FROM tracks WHERE id = ?', id)
    musicChanged()
  },
  showTrack: (id) => shell.showItemInFolder(music.trackPath(id)),

  getLyrics,
  saveLyrics,
  getSuggestions,

  getPlaylists: music.getPlaylists,
  getPlaylistTracks: music.getPlaylistTracks,
  createPlaylist(name) {
    const id = music.createPlaylist(name)
    musicChanged()
    return id
  },
  renamePlaylist(id, name) {
    if (name.trim()) run('UPDATE playlists SET name = ? WHERE id = ?', name.trim(), id)
    musicChanged()
  },
  deletePlaylist(id) {
    run('DELETE FROM playlists WHERE id = ?', id)
    musicChanged()
  },
  addToPlaylist(id, trackIds) {
    music.addToPlaylist(id, trackIds)
    musicChanged()
  },
  removeFromPlaylist(id, trackId) {
    run('DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?', id, trackId)
    musicChanged()
  },
  reorderPlaylist(id, trackIds) {
    music.reorderPlaylist(id, trackIds)
    musicChanged()
  },

  searchCatalog,
  getArtistSongs,
  downloadSongs(songs, playlistName) {
    const result = downloads.downloadSongs(songs, playlistName)
    musicChanged()
    return result
  },
  async deleteClip(titleId) {
    const row = get(`SELECT v.path FROM videos v JOIN titles t ON t.id = v.title_id WHERE t.id = ? AND t.kind = 'clip'`, titleId)
    if (!row) return
    await shell.trashItem(row.path)
    run('DELETE FROM titles WHERE id = ?', titleId)
    emit('video-changed', null)
  },
  async importPlaylist(url) {
    const result = await downloads.importPlaylist(url)
    musicChanged()
    return result
  },
  getDownloads: downloads.getDownloads,
  cancelDownload: downloads.cancelDownload,
  retryDownload: downloads.retryDownload,
  cancelAllDownloads: downloads.cancelAllDownloads,
  retryFailedDownloads: downloads.retryFailedDownloads,
  clearFinishedDownloads: downloads.clearFinishedDownloads,

  getTitles: library.getTitles,
  getTitle: library.getTitle,
  getContinueWatching: library.getContinueWatching,
  searchTmdb,
  async matchTitle(titleId, tmdbId) {
    await matchTitle(titleId, tmdbId)
    emit('video-changed', null)
  },

  prepareStream: (id, options) => prepareStream(id, library.videoPath(id), options),
  saveProgress: library.saveProgress,
  setWatched: library.setWatched,
  loadSubtitles: (id, ref) => loadSubtitles(library.videoPath(id), ref),
  pickSubtitles: pickSubtitleFile,
  async openExternally(id) {
    const problem = await shell.openPath(library.videoPath(id))
    if (problem) throw new Error(problem)
    run('UPDATE videos SET last_watched_at = ? WHERE id = ?', Date.now(), id)
  },

  searchPodcasts: podcasts.searchPodcasts,
  followPodcast: podcasts.followPodcast,
  unfollowPodcast: podcasts.unfollowPodcast,
  refreshPodcasts: podcasts.refreshPodcasts,
  getPodcasts: podcasts.getPodcasts,
  getEpisodes: podcasts.getEpisodes,
  getRecentEpisodes: podcasts.getRecentEpisodes,
  getEpisodesInProgress: podcasts.getEpisodesInProgress,
  saveEpisodeProgress: podcasts.saveEpisodeProgress,
  setEpisodeFinished: podcasts.setEpisodeFinished,
  saveEpisodeOffline: (id) => void podcasts.saveEpisodeOffline(id),
  removeEpisodeOffline: podcasts.removeEpisodeOffline,

  getBooks: books.getBooks,
  getBook: books.getBook,
  saveBookProgress: books.saveBookProgress,
  setBookFinished: books.setBookFinished,

  getReads: reads.getReads,
  getRead: reads.getRead,
  getChapter: reads.getChapter,
  saveReadPlace: reads.saveReadPlace,

  findBooks: freeBooks.findBooks,
  addFreeBook: freeBooks.addFreeBook,
  getNewerList: freeBooks.getNewerList,
  fetchNewerList: freeBooks.fetchNewerList,
  addBookFiles: freeBooks.addBookFiles,
  countNightstandBooks: freeBooks.countNightstandBooks,
  importNightstand: freeBooks.importNightstand,
  searchInBooks: freeBooks.searchInBooks,
  findInBook: freeBooks.findInBook,
  saveBookCopy: freeBooks.saveBookCopy,

  getPhotos: photos.getPhotos,
  setPhotoLiked: (id, liked) => void run('UPDATE photos SET liked = ? WHERE id = ?', liked ? 1 : 0, id),
  showPhoto: (id) => shell.showItemInFolder(photos.photoPath(id)),
  async deletePhoto(id) {
    await shell.trashItem(photos.photoPath(id))
    run('DELETE FROM photos WHERE id = ?', id)
    emit('photos-changed', null)
  },

  getNotes: personal.getNotes,
  createNote: personal.createNote,
  saveNote: personal.saveNote,
  setNotePinned: personal.setNotePinned,
  deleteNote: personal.deleteNote,
  getDocuments: documents.getDocuments,
  getDocument: documents.getDocument,
  createDocument: documents.createDocument,
  saveDocument: documents.saveDocument,
  deleteDocument: documents.deleteDocument,
  savePdf: documents.savePdf,
  makePdf: documents.makePdf,
  printDocument: documents.printDocument,

  getDesigns: designs.getDesigns,
  getDesign: designs.getDesign,
  createDesign: designs.createDesign,
  saveDesign: designs.saveDesign,
  deleteDesign: designs.deleteDesign,

  getSheets: personal.getSheets,
  getSheet: personal.getSheet,
  createSheet: personal.createSheet,
  saveSheet: personal.saveSheet,
  deleteSheet: personal.deleteSheet,

  getTasks: tasks.getTasks,
  saveTask: tasks.saveTask,
  setTaskDone: tasks.setTaskDone,
  deleteTask: tasks.deleteTask,

  getFilms: film.getFilms,
  getFilm: film.getFilm,
  createFilm: film.createFilm,
  saveFilm: film.saveFilm,
  deleteFilm: film.deleteFilm,
  importFilmMedia: film.importFilmMedia,
  getFilmMedia: film.getFilmMedia,
  importTrackToFilm: (trackId) => film.importFilmMedia([music.trackPath(trackId)]),
  relinkFilmMedia: film.relinkFilmMedia,
  saveVoiceover: film.saveVoiceover,
  processFilmMedia: film.processFilmMedia,
  pickSubtitleFile,
  startExport: filmExport.startExport,
  exportFrame: filmExport.exportFrame,
  finishExport: filmExport.finishExport,
  cancelExport: filmExport.cancelExport,

  pickMedia: tools.pickMedia,
  runTool: tools.runTool,
  cancelTool: tools.cancelTool,

  findFreeMovies,
  // Their player needs YouTube's own page: these are copy-protected, and some ask you to be signed in.
  openFreeMovie: (id) => { if (/^[\w-]{11}$/.test(id)) return shell.openExternal(`https://www.youtube.com/watch?v=${id}`) },

  addConvertFiles: convert.addConvertFiles,
  readConvertFile: convert.readConvertFile,
  readEpubText: convert.readEpubText,
  decodePicture: convert.decodePicture,
  encodePicture: async (...a) => convert.remember(await convert.encodePicture(...a)),
  writeConverted: async (...a) => convert.remember(await convert.writeConverted(...a)),
  convertHtml: async (...a) => convert.remember(await convert.convertHtml(...a)),
  convertMedia: async (...a) => convert.remember(await convert.convertMedia(...a)),
  cancelConvert: convert.cancelConvert,
  showConverted: convert.showConverted,

  getSubscriptions: personal.getSubscriptions,
  saveSubscription: personal.saveSubscription,
  deleteSubscription: personal.deleteSubscription,

  getDecks: study.getDecks,
  getCards: study.getCards,
  saveDeck: study.saveDeck,
  deleteDeck: study.deleteDeck,
  resetDeck: study.resetDeck,
  gradeCard: study.gradeCard,

  getMoneyAccounts: money.getMoneyAccounts,
  saveMoneyAccount: money.saveMoneyAccount,
  deleteMoneyAccount: money.deleteMoneyAccount,
  getMoneyCategories: money.getMoneyCategories,
  saveMoneyCategory: money.saveMoneyCategory,
  deleteMoneyCategory: money.deleteMoneyCategory,
  getMoneyEntries: money.getMoneyEntries,
  saveMoneyEntry: money.saveMoneyEntry,
  deleteMoneyEntries: money.deleteMoneyEntries,
  sortMoneyEntries: money.sortMoneyEntries,
  importMoneyRows: money.importMoneyRows,

  searchStations: radio.searchStations,
  getSavedStations: radio.getSavedStations,
  setStationSaved: radio.setStationSaved,

  scan: (scope) => void scan(scope),
  readyToClose: () => BrowserWindow.getAllWindows().forEach((window) => window.destroy()),
  getSettings,
  saveSettings(patch) {
    const before = getSettings()
    const after = saveSettings(patch)
    const differs = (...keys: (keyof typeof after)[]) => keys.some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    if (differs('musicFolder', 'extraMusicFolders')) void scan('music')
    if (differs('audiobookFolders')) void scan('books')
    if (differs('readingFolders', 'bookFolder')) void scan('reads')
    if (differs('photoFolders')) void scan('photos')
    if (differs('tmdbKey')) run('UPDATE titles SET fetched_at = NULL WHERE tmdb_id IS NULL')
    if (differs('movieFolders', 'tvFolders', 'clipFolder', 'tmdbKey')) void scan('video')
    return after
  },
  async pickFolder() {
    const { filePaths } = await openDialog({ properties: ['openDirectory', 'createDirectory'] })
    return filePaths[0] ?? null
  },
  getPicturesFolder: () => app.getPath('pictures'),
  checkTmdbKey,

  getHelpers,
  installHelpers: (force) => installHelpers(force),
  updateYtDlp,

  getSpeechPacks: speech.getSpeechPacks,
  installSpeechPack: speech.installSpeechPack,
  removeSpeechPack: speech.removeSpeechPack,
  speak: speech.speak,
  transcribeFilm: speech.transcribeFilm,
  stopSpeech: speech.stopSpeech,

  getStorage: storage.getStorage,
  clearStorage: storage.clearStorage,

  pickFiles: files.pickFiles,
  saveFileAs: files.saveFileAs,
  saveFilesAs: files.saveFilesAs,

  getVaultState: vault.getVaultState,
  createVault: vault.createVault,
  openVault: vault.openVault,
  readVault: vault.readVault,
  saveVault: vault.saveVault,
  lockVault: vault.lockVault,
  changeVaultPassword: vault.changeVaultPassword,
  eraseVault: vault.eraseVault,
  copySecret: vault.copySecret,
  countLeaks: vault.countLeaks,

  getPhone: phone.getPhone,
  setPhone: phone.setPhone,
  forgetPhones: phone.forgetPhones,
  setNowPlaying: phone.setNowPlaying,

  getMailAccounts: mail.getMailAccounts,
  addMailAccount: mail.addMailAccount,
  removeMailAccount: mail.removeMailAccount,
  getMailFolders: mail.getMailFolders,
  getMail: mail.getMail,
  getMailMessage: mail.getMailMessage,
  saveMailAttachment: mail.saveMailAttachment,
  flagMail: mail.flagMail,
  moveMail: mail.moveMail,
  sendMail: mail.sendMail,

  getShows: shows.getShows,
  getShow: shows.getShow,
  createShow: shows.createShow,
  saveShow: shows.saveShow,
  deleteShow: shows.deleteShow,

  hasSubjectFinder: cutout.hasSubjectFinder,
  findSubject: cutout.findSubject,
  developRaw: cutout.developRaw,
  fillHole: cutout.fillHole,

  transcribeConvert: speech.transcribeConvert,

  getBackup: backup.getBackup,
  backupNow: () => void backup.backupNow(),
  async restoreBackup(name) {
    await backup.restoreBackup(name)
    BrowserWindow.getAllWindows().forEach((window) => window.close())
  },

  setWindowColors: look.setWindowColors,
  pickBackdrop: look.pickBackdrop,
  getBackdropUrl: look.getBackdropUrl,

  getUpdate,
  checkForUpdate,
  setUpdateKey,
  restartToUpdate() {
    if (restartToUpdate()) BrowserWindow.getAllWindows().forEach((window) => window.close())
  }
}

async function pickSubtitleFile() {
  const { filePaths } = await openDialog({ title: 'Choose a subtitle file', properties: ['openFile'], filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt'] }] })
  if (!filePaths[0]) return null
  const cues = await readSubtitleFile(filePaths[0])
  if (!cues.length) throw new Error('No subtitles were found in that file.')
  return { name: basename(filePaths[0]), cues }
}

function openDialog(options: Electron.OpenDialogOptions) {
  const window = BrowserWindow.getFocusedWindow()
  return window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options)
}

export function registerIpc(): void {
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle(`api:${name}`, (_event, ...args) => (handler as (...a: unknown[]) => unknown)(...args))
  }
}

export const databaseWorks = () => get('SELECT COUNT(*) AS n FROM tracks') !== undefined
