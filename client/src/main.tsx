import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { FilePickerWindow } from './FilePicker.tsx'
import { installZoomKeys } from './zoom.ts'

installZoomKeys()

// The file picker's own window loads this page with the picker session in its address.
const filePickerId = new URLSearchParams(window.location.search).get('file-picker')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {filePickerId ? <FilePickerWindow id={filePickerId} /> : <App />}
  </StrictMode>,
)
