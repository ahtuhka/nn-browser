import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { PrivetBootSplash } from './hello-onboarding/HelloOnboarding.tsx'
import { hydrateFixturePreviewCockpitStorageSnapshot } from './adapters/fixture-preview/fixturePreviewUiStorage.ts'

const previewParams = new URLSearchParams(window.location.search)
const previewPrivet = import.meta.env.DEV && previewParams.has('privet')
if (previewPrivet) document.documentElement.dataset.theme = previewParams.get('theme') === 'dark' ? 'dark' : 'light'

void hydrateFixturePreviewCockpitStorageSnapshot().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      {previewPrivet ? <PrivetBootSplash /> : <App />}
    </StrictMode>,
  )
})
