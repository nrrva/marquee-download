import type { ApiName, EventName } from './types'

// `satisfies Record<...>` makes the compiler reject a missing or misspelled name.
const api = {
  getTracks: 1, setLiked: 1, markPlayed: 1, updateTrack: 1, deleteTrack: 1, showTrack: 1, getLyrics: 1, saveLyrics: 1, getSuggestions: 1,
  getPlaylists: 1, getPlaylistTracks: 1, createPlaylist: 1, renamePlaylist: 1, deletePlaylist: 1,
  addToPlaylist: 1, removeFromPlaylist: 1, reorderPlaylist: 1,
  searchCatalog: 1, getArtistSongs: 1, downloadSongs: 1, deleteClip: 1, importPlaylist: 1, getDownloads: 1, cancelDownload: 1,
  retryDownload: 1, cancelAllDownloads: 1, retryFailedDownloads: 1, clearFinishedDownloads: 1,
  getTitles: 1, getTitle: 1, getContinueWatching: 1, searchTmdb: 1, matchTitle: 1,
  prepareStream: 1, saveProgress: 1, setWatched: 1, loadSubtitles: 1, pickSubtitles: 1, openExternally: 1,
  searchPodcasts: 1, followPodcast: 1, unfollowPodcast: 1, refreshPodcasts: 1, getPodcasts: 1, getEpisodes: 1,
  getRecentEpisodes: 1, getEpisodesInProgress: 1, saveEpisodeProgress: 1, setEpisodeFinished: 1,
  saveEpisodeOffline: 1, removeEpisodeOffline: 1,
  getBooks: 1, getBook: 1, saveBookProgress: 1, setBookFinished: 1,
  getReads: 1, getRead: 1, getChapter: 1, saveReadPlace: 1,
  findBooks: 1, addFreeBook: 1, getNewerList: 1, fetchNewerList: 1, addBookFiles: 1, countNightstandBooks: 1, importNightstand: 1,
  searchInBooks: 1, findInBook: 1, saveBookCopy: 1,
  getPhotos: 1, setPhotoLiked: 1, showPhoto: 1, deletePhoto: 1,
  getNotes: 1, createNote: 1, saveNote: 1, setNotePinned: 1, deleteNote: 1,
  getDocuments: 1, getDocument: 1, createDocument: 1, saveDocument: 1, deleteDocument: 1, savePdf: 1, makePdf: 1, printDocument: 1,
  getDesigns: 1, getDesign: 1, createDesign: 1, saveDesign: 1, deleteDesign: 1,
  getSheets: 1, getSheet: 1, createSheet: 1, saveSheet: 1, deleteSheet: 1,
  getTasks: 1, saveTask: 1, setTaskDone: 1, deleteTask: 1, 
  getFilms: 1, getFilm: 1, createFilm: 1, saveFilm: 1, deleteFilm: 1, importFilmMedia: 1, getFilmMedia: 1, importTrackToFilm: 1,
  relinkFilmMedia: 1, saveVoiceover: 1, processFilmMedia: 1, pickSubtitleFile: 1, startExport: 1, exportFrame: 1, finishExport: 1, cancelExport: 1,
  pickMedia: 1, runTool: 1, cancelTool: 1,
  findFreeMovies: 1, openFreeMovie: 1,
  addConvertFiles: 1, readConvertFile: 1, readEpubText: 1, decodePicture: 1, encodePicture: 1, writeConverted: 1, convertHtml: 1, convertMedia: 1, cancelConvert: 1, showConverted: 1,
  getSubscriptions: 1, saveSubscription: 1, deleteSubscription: 1,
  getDecks: 1, getCards: 1, saveDeck: 1, deleteDeck: 1, resetDeck: 1, gradeCard: 1,
  getMoneyAccounts: 1, saveMoneyAccount: 1, deleteMoneyAccount: 1, getMoneyCategories: 1, saveMoneyCategory: 1, deleteMoneyCategory: 1, getMoneyEntries: 1, saveMoneyEntry: 1, deleteMoneyEntries: 1, sortMoneyEntries: 1, importMoneyRows: 1,
  searchStations: 1, getSavedStations: 1, setStationSaved: 1,
  scan: 1, readyToClose: 1, getSettings: 1, saveSettings: 1, pickFolder: 1, getPicturesFolder: 1, checkTmdbKey: 1,
  getHelpers: 1, installHelpers: 1, updateYtDlp: 1,
  getSpeechPacks: 1, installSpeechPack: 1, removeSpeechPack: 1, speak: 1, transcribeFilm: 1, stopSpeech: 1,
  getStorage: 1, clearStorage: 1, pickFiles: 1, saveFileAs: 1, saveFilesAs: 1, getBackup: 1, backupNow: 1, restoreBackup: 1, getVaultState: 1, createVault: 1, openVault: 1, readVault: 1, saveVault: 1, lockVault: 1, changeVaultPassword: 1, eraseVault: 1, copySecret: 1, countLeaks: 1, getPhone: 1, setPhone: 1, forgetPhones: 1, setNowPlaying: 1, getMailAccounts: 1, addMailAccount: 1, removeMailAccount: 1, getMailFolders: 1, getMail: 1, getMailMessage: 1, saveMailAttachment: 1, flagMail: 1, moveMail: 1, sendMail: 1, getShows: 1, getShow: 1, createShow: 1, saveShow: 1, deleteShow: 1, hasSubjectFinder: 1, findSubject: 1, developRaw: 1, fillHole: 1, transcribeConvert: 1,
  setWindowColors: 1, pickBackdrop: 1, getBackdropUrl: 1,
  getUpdate: 1, checkForUpdate: 1, setUpdateKey: 1, restartToUpdate: 1
} satisfies Record<ApiName, 1>

const events = {
  downloads: 1, helpers: 1, update: 1, 'speech-packs': 1, 'speech-progress': 1, scan: 1, 'music-changed': 1, 'video-changed': 1, 'podcasts-changed': 1, 'books-changed': 1, 'reads-changed': 1, 'photos-changed': 1, 'tasks-changed': 1, 'tool-progress': 1, 'film-media': 1, 'convert-progress': 1, closing: 1, backup: 1, 'vault-locked': 1, remote: 1, 'mail-new': 1, 'cutout-progress': 1
} satisfies Record<EventName, 1>

export const API_NAMES = Object.keys(api) as ApiName[]
export const EVENT_NAMES = Object.keys(events) as EventName[]
