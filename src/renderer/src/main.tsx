import '@fontsource-variable/archivo/wdth.css'
import './styles.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startClosing } from './state/closing'
import { applyLook, loadBackdropFile, useLook } from './theme'
import { startRemote } from './state/remote'
import { startData } from './state/data'

applyLook(useLook.getState().look)
void loadBackdropFile().catch(() => {})
startData()
startRemote()
startClosing()
createRoot(document.getElementById('root')!).render(<App />)
