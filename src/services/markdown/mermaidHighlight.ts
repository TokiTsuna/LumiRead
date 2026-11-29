import type { LanguageFn } from 'highlight.js';

export const mermaidHighlight: LanguageFn = hljs => ({
  name: 'Mermaid',
  keywords: {
    keyword:
      'flowchart graph sequenceDiagram classDiagram stateDiagram erDiagram gantt pie mindmap timeline gitGraph subgraph end participant actor class state alt else opt loop par critical section title commit branch checkout merge',
    literal: 'TD TB LR RL BT showData',
  },
  contains: [
    hljs.COMMENT('%%\\{', '\\}%%'),
    hljs.COMMENT('%%', '$'),
    hljs.QUOTE_STRING_MODE,
    hljs.NUMBER_MODE,
    { scope: 'operator', match: /(?:<?[-.=]+[>ox]?|[:|])/ },
  ],
});
