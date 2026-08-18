import React from "react"
import ReactDOM from "react-dom/client"
import { Toaster } from "sonner"

import "../../src/index.css"

import { SettingsDialog } from "./SettingsDialog"

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <SettingsDialog />
    <Toaster position="top-center" richColors closeButton />
  </React.StrictMode>,
)
