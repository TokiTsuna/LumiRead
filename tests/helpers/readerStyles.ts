import { fileURLToPath } from 'node:url';
import postcss, { type Root, type Rule } from 'postcss';
import tailwindcss from 'tailwindcss';
import readerCss from '../../src/index.css?raw';

let compiledStyles: Promise<Root> | undefined;

/** Compile the real stylesheet and Tailwind config so DOM tests consume emitted declarations. */
export function getReaderStyles(): Promise<Root> {
  compiledStyles ??= postcss([
    tailwindcss(fileURLToPath(new URL('../../tailwind.config.js', import.meta.url))),
  ])
    .process(readerCss, { from: fileURLToPath(new URL('../../src/index.css', import.meta.url)) })
    .then(result => postcss.parse(result.css));
  return compiledStyles;
}

/** Select complete top-level rules; retain declarations without depending on comments or offsets. */
export async function selectReaderStyleRules(matches: (rule: Rule) => boolean): Promise<string> {
  const sheet = await getReaderStyles();
  return sheet.nodes
    .filter((node): node is Rule => node.type === 'rule' && matches(node))
    .map(rule => rule.toString())
    .join('\n');
}
