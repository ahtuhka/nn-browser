import "../../../src/index.css"

import * as React from "react"
import { createRoot } from "react-dom/client"

import { ResultsTable, previewSourceFromLocation } from "./ResultsTable"

/*
  Fixture preview entrypoint.
  Продуктовый Settings Dialog должен импортировать ResultsTable/ResultsTableView
  from this folder instead of importing this file.
*/

function ResultsTablePreview() {
  const source = React.useMemo(() => previewSourceFromLocation(), [])
  return <ResultsTable source={source} />
}

const root = document.querySelector<HTMLElement>("[data-results-table-root]")

if (root) {
  createRoot(root).render(
    <React.StrictMode>
      <ResultsTablePreview />
    </React.StrictMode>,
  )
}
