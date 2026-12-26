import { api } from '../api'
import { useData } from './data'
import { current, next, playTracks, previous, setVolume, toggle, usePlayer } from './player'

/** Lets a phone on the same Wi-Fi see what's playing here, and control it. */
export function startRemote(): void {
  window.marquee.on('remote', (action) => {
    if (action.do === 'toggle') toggle()
    else if (action.do === 'next') next()
    else if (action.do === 'previous') previous()
    else if (action.do === 'volume') setVolume(action.value)
    else if (action.do === 'play') { const track = useData.getState().tracks.find((t) => t.id === action.trackId); if (track) playTracks([track]) }
  })
  let sent = ''
  usePlayer.subscribe((s) => {
    const item = current(s)
    const now = item ? { title: item.title, artist: item.subtitle, art: item.art, playing: s.playing, volume: s.muted ? 0 : s.volume } : null
    const text = JSON.stringify(now)
    if (text === sent) return
    sent = text
    void api.setNowPlaying(now).catch(() => {})
  })
}
