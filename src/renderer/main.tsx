import '@fontsource-variable/atkinson-hyperlegible-next/wght.css'
import '@fontsource-variable/atkinson-hyperlegible-next/wght-italic.css'
import 'katex/dist/katex.min.css'
import './styles.css'
import { createRoot } from 'react-dom/client'
import { App, start } from './App'
import { messageOf } from './store'

const root = createRoot(document.getElementById('root')!)

start().then(
  () => root.render(<App error={null} />),
  (error) => root.render(<App error={messageOf(error)} />)
)
