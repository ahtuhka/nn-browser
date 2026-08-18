import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { DesktopShell } from "./DesktopShell";
import { hydrateAccountAutomationPreferences } from "./accountAutomationPreferences";
import { hydrateFixturePreviewCockpitStorageSnapshot } from "../../../../interface/src/adapters/fixture-preview/fixturePreviewUiStorage";
import "../../../../interface/src/index.css";
import "./desktop.css";
import "./candidate-crm.css";
import "./candidate-crm2.css";

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("NN Browser root element not found");

const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
document.documentElement.setAttribute("data-theme", colorScheme.matches ? "dark" : "light");

void Promise.all([
  hydrateAccountAutomationPreferences(),
  hydrateFixturePreviewCockpitStorageSnapshot(),
]).finally(() => {
  createRoot(rootElement).render(
    <StrictMode>
      <DesktopShell />
    </StrictMode>,
  );
});
