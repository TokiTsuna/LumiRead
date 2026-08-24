# Mermaid Rendering & Markdown Parser Architecture Design

## 1. Context & Motivation

The previous approach to rendering Markdown integrated Mermaid diagram generation directly into the HTML string output and manipulated the raw DOM sequentially. This resulted in several critical bugs:

- **Stringification Bug (`[object Object]`)**: Marked v15 passes AST node objects rather than pre-rendered strings to custom renderers. The table renderer concatenated these arrays directly, breaking document rendering.
- **Render Deadlock ("一直卡在正在生成图表...")**: Sequential async calls to Mermaid (`for...await`) caused the entire page to freeze if a single diagram hung. Additionally, repeated calls to `mermaid.initialize` interrupted Mermaid's internal dynamic import module loading.

## 2. Architecture: React Root Parallel Mounting

To resolve these issues, diagram rendering will be completely decoupled from the Markdown HTML generation pipeline.

### 2.1. Markdown Parser (`markdownParser.ts`)

- **Table Bug Fix**: The `table` renderer will correctly traverse and recursively parse `token.header` and `token.rows` using `this.parser.parseInline(cell.tokens)`.
- **Diagram Placeholder**: The `code` renderer, when encountering `lang === 'mermaid'`, will strictly output an empty target container with encoded metadata:
  `<div class="lumi-mermaid-root" data-mermaid-code="ENCODED_CODE"></div>`

### 2.2. Isolated React Component (`MermaidDiagram.tsx`)

A new autonomous React component will govern the lifecycle of a single diagram.

- **Props**: `code` (string), `theme` ('light' | 'dark' | etc.)
- **State**: `status` ('loading' | 'success' | 'error'), `svgContent` (string).
- **Behavior**:
  - On mount, decodes the syntax and calls `renderMermaidSvg` asynchronously.
  - Implements a strict independent 3-second timeout.
  - Catches rendering exceptions locally, displaying an inline error state that does not break the parent application.
- **UI**: Renders a skeleton/spinner during load, and gracefully fallback to an error UI on failure.

### 2.3. DOM-to-React Bridge (`MarkdownViewer.tsx`)

`MarkdownViewer` will act as a host, injecting real React component trees into the raw HTML string provided by Marked.

- **Mounting**: A `useEffect` hooks into the rendered HTML, querying all `.lumi-mermaid-root` elements.
- **Bridging**: For each element, it instantiates a React root via `createRoot(node)`.
- **Parallelism**: `root.render(<MermaidDiagram />)` operates synchronously to trigger React's lifecycle, resulting in all diagrams requesting renders in parallel without blocking each other.
- **Cleanup (Crucial)**: A `Map<HTMLElement, Root>` is kept in a React `useRef`. Whenever the Markdown document unmounts or changes, `root.unmount()` is systematically called on all tracked roots to prevent React memory leaks.

## 3. Mermaid Service Reliability (`mermaidService.ts`)

- `mermaid.initialize` will be protected by a strict `isInitialized` flag, ensuring it is only ever called **once** per application lifecycle. Theme switching will rely solely on config overrides passed directly into `mermaid.render()` dynamically.

## 4. Verification Plan

- Verify tables render normally without `[object Object]` artifacts.
- Verify 3+ Mermaid diagrams in a single markdown file render concurrently and rapidly.
- Inject an intentionally malformed Mermaid diagram and verify it shows a localized error box while other diagrams render successfully.
- Profile memory by repeatedly switching between markdown documents to ensure React roots are properly unmounted.
