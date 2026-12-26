import '@fontsource-variable/archivo/wdth.css'
import './styles.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { startClosing } from './state/closing'
import { startData } from './state/data'

startData()
startClosing()
createRoot(document.getElementById('root')!).render(<App />)
