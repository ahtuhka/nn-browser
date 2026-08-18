import fs from "node:fs"
import path from "node:path"

const root = process.cwd()
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8")
const fail = (message) => {
  console.error(message)
  process.exitCode = 1
}

const requiredTokenNames = [
  "--nn-font-sans",
  "--nn-type-body-size",
  "--nn-space-2",
  "--nn-space-4",
  "--nn-radius-control",
  "--nn-radius-card",
  "--nn-radius-dialog",
  "--nn-icon-sm",
  "--nn-icon-md",
  "--nn-icon-lg",
  "--nn-type-micro-size",
  "--nn-bg",
  "--nn-surface",
  "--nn-text",
  "--nn-border",
  "--nn-action",
  "--nn-accent",
  "--nn-results-action-accent",
  "--nn-start-action",
  "--nn-danger",
  "--nn-success",
  "--nn-warning",
  "--nn-route-good",
  "--nn-route-meh",
  "--nn-route-bad",
  "--nn-route-error",
  "--nn-shadow-dialog",
]

const tokenFile = "external-surfaces/product-design-system.css"
const tokens = read(tokenFile)
for (const token of requiredTokenNames) {
  if (!tokens.includes(token)) fail(`Missing product design token: ${token}`)
}
if (!tokens.includes(':root[data-theme="dark"]')) fail("Product design tokens must define first-class dark theme values")

const tokenImportExpectations = [
  ["src/index.css", "../external-surfaces/product-design-system.css"],
  ["src/hello-onboarding/hello-onboarding.css", "../../external-surfaces/product-design-system.css"],
  ["external-surfaces/settings-dialog/settings-dialog.css", "../product-design-system.css"],
  ["external-surfaces/settings-dialog/results-table/results-table.css", "../../product-design-system.css"],
  ["external-surfaces/journal-surface-v2/journal-surface-v2.css", "../product-design-system.css"],
  ["external-surfaces/global-blocker-modal/global-blocker-dialog.css", "../product-design-system.css"],
  ["external-surfaces/start-modal-for-collect/start-modal-for-collect.css", "../product-design-system.css"],
  ["external-surfaces/start-modal-for-collect-plus-process/start-modal-for-collect-plus-process.css", "../product-design-system.css"],
  ["external-surfaces/start-modal-shared/start-modal-base.css", "../product-design-system.css"],
]
for (const [file, expected] of tokenImportExpectations) {
  if (!read(file).includes(expected)) fail(`${file} must import the shared product design tokens`)
}

const forbiddenFragments = [
  ["src/settings-dialog-host.css", "Roboto !important", "Host must force the shared font token, not a literal Roboto family"],
  ["src/settings-dialog-host.css", "--font-family-base: Roboto;", "Settings host font must come from --nn-font-sans"],
  ["src/index.css", "background: #ff0002", "Start red must come from --nn-start-action"],
  ["src/index.css", "background: #e50002", "Start hover red must come from --nn-start-action-hover"],
  ["external-surfaces/settings-dialog/settings-dialog.css", "--settings-accent: #6445ff", "Settings accent must come from --nn-results-action-accent"],
  ["external-surfaces/settings-dialog/results-table/results-table.css", "--results-action-accent: #6445ff", "Results accent must come from --nn-results-action-accent"],
  ["external-surfaces/journal-surface-v2/journal-surface-v2.css", "--j2-accent: #6445ff", "Journal accent must come from --nn-results-action-accent"],
]
for (const [file, fragment, message] of forbiddenFragments) {
  if (read(file).includes(fragment)) fail(`${message}: ${file}`)
}

const darkCoverage = [
  ["external-surfaces/settings-dialog/settings-dialog.css", ':root[data-theme="dark"] .settings-ui-dialog-content'],
  ["external-surfaces/start-modal-shared/start-modal-base.css", ':root[data-theme="dark"] .smp-dialog'],
  ["external-surfaces/journal-surface-v2/journal-surface-v2.css", ':root[data-theme="dark"] .j2-page'],
  ["external-surfaces/global-blocker-modal/global-blocker-dialog.css", ':root[data-theme="dark"] .gbm-root'],
]
for (const [file, selector] of darkCoverage) {
  if (!read(file).includes(selector)) fail(`${file} must have explicit dark theme coverage for its surface`)
}

const appCss = read("src/index.css")
if (!appCss.includes(':root[data-theme="dark"] :where(svg[data-theme-monochrome])')) {
  fail("Dark theme must force marked inline/currentColor SVG icons to white")
}
if (!appCss.includes(':root[data-theme="dark"] :where(img[data-theme-monochrome]')) {
  fail("Dark theme must force marked external SVG image icons to white")
}

const componentDirs = [
  "src/shared-ui/components/ui",
  "external-surfaces/settings-dialog/ui",
]
for (const dir of componentDirs) {
  if (!fs.existsSync(path.join(root, dir))) fail(`Missing UI primitive directory: ${dir}`)
}

const cssFiles = (directory) => fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap((entry) => {
  const relativePath = path.join(directory, entry.name)
  return entry.isDirectory() ? cssFiles(relativePath) : entry.isFile() && entry.name.endsWith(".css") ? [relativePath] : []
})
const authoredStyles = [
  ...cssFiles("src"),
  ...cssFiles("external-surfaces"),
  ...cssFiles("../code/src/ui/electron"),
]
for (const file of authoredStyles) {
  const source = read(file)
  const tiny = [...source.matchAll(/font-size:\s*(\d*\.?\d+)(px|rem)\b/g)].filter((match) => {
    const pixels = Number(match[1]) * (match[2] === "rem" ? 16 : 1)
    return pixels < 11
  })
  if (tiny.length) fail(`${file} contains ${tiny.length} user-facing font sizes below 11px; use the product type scale`)
}

if (!process.exitCode) console.log("Visual consistency contracts OK")
