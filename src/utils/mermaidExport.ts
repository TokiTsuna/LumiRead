import { sanitizeSvg, stripMermaidCssExternalReferences } from '@/services/mermaidService';
import { downloadBlob } from '@/utils/exporter';
import { sanitizeFilename } from '@/utils/htmlUtils';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_PNG_EDGE = 8192;
const MAX_PNG_PIXELS = 16 * 1024 * 1024;
const LOCAL_HREF = /^(?:#[\w.:-]+|data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+)$/i;

interface PngOptions {
  scale?: number;
  backgroundColor?: string;
}

interface Dimensions {
  width: number;
  height: number;
}

function positiveNumber(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function readSvgDimensions(svg: Element): Dimensions {
  const viewBox = svg
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    viewBox?.length === 4 &&
    viewBox.every(Number.isFinite) &&
    positiveNumber(viewBox[2]) &&
    positiveNumber(viewBox[3])
  ) {
    return { width: viewBox[2], height: viewBox[3] };
  }

  const pixelValue = (attr: string) => {
    const value = svg.getAttribute(attr)?.trim() ?? '';
    return /^\d+(?:\.\d+)?(?:px)?$/i.test(value) ? Number.parseFloat(value) : NaN;
  };
  const width = pixelValue('width');
  const height = pixelValue('height');
  if (!positiveNumber(width) || !positiveNumber(height)) throw new Error('图表缺少有效尺寸');
  return { width, height };
}

function removeExternalReferences(svg: Element): void {
  // SVG images are decoded from a local Blob. The same markup can safely be opened as a file.
  for (const node of [svg, ...svg.querySelectorAll('*')]) {
    for (const attr of Array.from(node.attributes)) {
      if (/^(?:href|src)$/i.test(attr.localName) && !LOCAL_HREF.test(attr.value.trim())) {
        node.removeAttributeNode(attr);
      } else if (attr.localName === 'base') {
        node.removeAttributeNode(attr);
      } else if (attr.localName === 'style' || /url\(|\\/i.test(attr.value)) {
        const safe = stripMermaidCssExternalReferences(attr.value);
        if (safe !== attr.value) {
          if (safe) attr.value = safe;
          else node.removeAttributeNode(attr);
        }
      }
    }
  }
}

function createExportSvg(
  svgHtml: string,
  backgroundColor = '#ffffff',
): Dimensions & { outer: SVGSVGElement } {
  const template = document.createElement('template');
  template.innerHTML = sanitizeSvg(svgHtml);
  const svg = template.content.querySelector('svg');
  if (!svg || svg.namespaceURI !== SVG_NS) throw new Error('图表 SVG 无效');
  const { width, height } = readSvgDimensions(svg);
  removeExternalReferences(svg);

  // The outer SVG supplies the scope and background without changing selectors or marker IDs.
  const outer = document.createElementNS(SVG_NS, 'svg');
  outer.setAttribute('data-lumi-diagram', '');
  outer.setAttribute('width', String(width));
  outer.setAttribute('height', String(height));
  outer.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const background = document.createElementNS(SVG_NS, 'rect');
  background.setAttribute('width', '100%');
  background.setAttribute('height', '100%');
  // The CSS color grammar excludes paint server URLs.
  background.style.color = backgroundColor;
  background.setAttribute('fill', background.style.color ? backgroundColor : '#ffffff');
  background.removeAttribute('style');
  for (const property of [
    'width',
    'height',
    'max-width',
    'max-height',
    'min-width',
    'min-height',
  ]) {
    svg.style.removeProperty(property);
  }
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  outer.append(background, svg);
  return { width, height, outer };
}

export function prepareMermaidSvgForExport(
  svgHtml: string,
  backgroundColor?: string,
): Dimensions & { markup: string } {
  const { width, height, outer } = createExportSvg(svgHtml, backgroundColor);
  return { width, height, markup: new window.XMLSerializer().serializeToString(outer) };
}

export function getMermaidPngDimensions(width: number, height: number, scale = 2): Dimensions {
  if (![width, height, scale].every(positiveNumber)) throw new Error('PNG 尺寸无效');
  const sizing = Math.min(
    scale,
    MAX_PNG_EDGE / Math.max(width, height),
    Math.sqrt(MAX_PNG_PIXELS) / Math.sqrt(width) / Math.sqrt(height),
  );
  return {
    width: Math.max(1, Math.floor(width * sizing)),
    height: Math.max(1, Math.floor(height * sizing)),
  };
}

export function exportMermaidSvg(
  svgHtml: string,
  filename = 'mermaid.svg',
  backgroundColor?: string,
): void {
  const { markup } = prepareMermaidSvgForExport(svgHtml, backgroundColor);
  downloadBlob(
    new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }),
    sanitizeFilename(filename),
  );
}

export async function renderMermaidSvgToPngBlob(
  svgHtml: string,
  { scale, backgroundColor }: PngOptions = {},
): Promise<Blob> {
  const { width, height, outer } = createExportSvg(svgHtml, backgroundColor);
  const dimensions = getMermaidPngDimensions(width, height, scale);
  outer.setAttribute('width', String(dimensions.width));
  outer.setAttribute('height', String(dimensions.height));
  const markup = new window.XMLSerializer().serializeToString(outer);
  const canvas = document.createElement('canvas');
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('画布不可用');
  const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = document.createElement('img');
    image.src = url;
    await image.decode();
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error('PNG 编码失败'));
      }, 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function copyMermaidPngToClipboard(
  svgHtml: string,
  backgroundColor?: string,
): Promise<void> {
  const api = window.electronAPI;
  if (api?.writeClipboardPng) {
    const png = await renderMermaidSvgToPngBlob(svgHtml, { backgroundColor });
    if (!(await api.writeClipboardPng(await png.arrayBuffer()))) throw new Error('PNG 复制失败');
    return;
  }
  if (!navigator.clipboard?.write || typeof ClipboardItem !== 'function') {
    throw new Error('当前环境无法复制 PNG');
  }
  // Writing immediately preserves the click's user activation while the PNG is rasterized.
  const png = renderMermaidSvgToPngBlob(svgHtml, { backgroundColor });
  const item = new ClipboardItem({ 'image/png': png });
  await Promise.all([navigator.clipboard.write([item]), png]);
}
