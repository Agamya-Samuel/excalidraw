import { randomBytes, randomInt } from "node:crypto";

/**
 * Minimal builders for native Excalidraw elements. The client loads stored
 * scenes through `restoreElements()`, which fills defaults and repairs
 * bindings, so we only need to emit well-formed elements with sane geometry.
 */

const genId = () => randomBytes(15).toString("base64url").slice(0, 20);

const nonce = () => randomInt(1, 2 ** 31);
const seed = () => randomInt(1, 2 ** 31);

export type Element = Record<string, unknown> & { id: string; type: string };

export type NodeSpec = {
  id: string;
  label?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  color?: string;
};

export type EdgeSpec = {
  from: string;
  to: string;
  label?: string;
};

const baseElement = (type: string) => ({
  id: genId(),
  type,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 2,
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  groupIds: [] as string[],
  frameId: null as string | null,
  roundness: null as null | { type: number },
  seed: seed(),
  version: 1,
  versionNonce: nonce(),
  isDeleted: false,
  boundElements: [] as { type: string; id: string }[] | null,
  updated: Date.now(),
  link: null as string | null,
  locked: false,
});

const FONT_SIZE = 20;
const LINE_HEIGHT = 1.25;
// Average glyph advance for the hand-drawn font, good enough for centering.
const GLYPH_FACTOR = 0.55;

const textSize = (text: string) => {
  const lines = text.split("\n");
  const width =
    Math.max(...lines.map((line) => line.length), 1) * FONT_SIZE * GLYPH_FACTOR +
    8;
  return { width, height: lines.length * FONT_SIZE * LINE_HEIGHT };
};

export const createLabel = (
  container: Element,
  text: string,
): Element => {
  const { width, height } = textSize(text);
  return {
    ...baseElement("text"),
    id: genId(),
    x: (container.x as number) + ((container.width as number) - width) / 2,
    y: (container.y as number) + ((container.height as number) - height) / 2,
    width,
    height,
    strokeColor: container.strokeColor,
    backgroundColor: "transparent",
    text,
    rawText: text,
    originalText: text,
    fontSize: FONT_SIZE,
    fontFamily: 1,
    textAlign: "center",
    verticalAlign: "middle",
    containerId: container.id,
    lineHeight: LINE_HEIGHT,
    baseline: FONT_SIZE * 0.9,
    boundElements: null,
  };
};

export const createRectangle = ({
  x,
  y,
  width,
  height,
  color,
  label,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  label?: string;
}): Element[] => {
  const rect: Element = {
    ...baseElement("rectangle"),
    id: genId(),
    x,
    y,
    width,
    height,
    roundness: { type: 3 },
    backgroundColor: color ?? "#a5d8ff",
  };

  if (!label) {
    return [rect];
  }

  const text = createLabel(rect, label);
  rect.boundElements = [{ type: "text", id: text.id }];
  return [rect, text];
};

const center = (element: Element) => ({
  x: (element.x as number) + (element.width as number) / 2,
  y: (element.y as number) + (element.height as number) / 2,
});

const boundElementsOf = (
  element: Element,
): { type: string; id: string }[] => {
  if (Array.isArray(element.boundElements)) {
    return element.boundElements as { type: string; id: string }[];
  }
  const created: { type: string; id: string }[] = [];
  element.boundElements = created;
  return created;
};

export const createArrow = (
  from: Element,
  to: Element,
  label?: string,
): Element[] => {
  const fromCenter = center(from);
  const toCenter = center(to);
  const dx = toCenter.x - fromCenter.x;
  const dy = toCenter.y - fromCenter.y;

  // Connect the nearest edges instead of the centers, so arrows don't cross
  // the boxes they link.
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const start = horizontal
    ? {
        x:
          (dx >= 0
            ? (from.x as number) + (from.width as number)
            : (from.x as number)),
        y: fromCenter.y,
      }
    : {
        x: fromCenter.x,
        y:
          (dy >= 0
            ? (from.y as number) + (from.height as number)
            : (from.y as number)),
      };
  const end = horizontal
    ? {
        x: dx >= 0 ? (to.x as number) : (to.x as number) + (to.width as number),
        y: toCenter.y,
      }
    : {
        x: toCenter.x,
        y: dy >= 0 ? (to.y as number) : (to.y as number) + (to.height as number),
      };

  const pointsDx = end.x - start.x;
  const pointsDy = end.y - start.y;

  const arrow: Element = {
    ...baseElement("arrow"),
    id: genId(),
    x: start.x,
    y: start.y,
    width: Math.abs(pointsDx),
    height: Math.abs(pointsDy),
    roundness: { type: 2 },
    points: [
      [0, 0],
      [pointsDx, pointsDy],
    ],
    lastCommittedPoint: null,
    startBinding: { elementId: from.id, focus: 0, gap: 8 },
    endBinding: { elementId: to.id, focus: 0, gap: 8 },
    startArrowhead: null,
    endArrowhead: "arrow",
    elbowed: false,
  };

  boundElementsOf(from).push({ type: "arrow", id: arrow.id });
  boundElementsOf(to).push({ type: "arrow", id: arrow.id });

  if (!label) {
    return [arrow];
  }

  const text = createLabel(arrow, label);
  arrow.boundElements = [{ type: "text", id: text.id }];
  return [arrow, text];
};

const DEFAULT_NODE_WIDTH = 180;
const DEFAULT_NODE_HEIGHT = 80;
const COLUMN_GAP = 120;
const ROW_GAP = 80;
const PER_ROW = 4;

export const buildDiagram = ({
  nodes,
  edges = [],
}: {
  nodes: NodeSpec[];
  edges?: EdgeSpec[];
}): Element[] => {
  const elements: Element[] = [];
  const byId = new Map<string, Element>();

  nodes.forEach((node, index) => {
    const x =
      node.x ?? (index % PER_ROW) * (DEFAULT_NODE_WIDTH + COLUMN_GAP);
    const y =
      node.y ??
      Math.floor(index / PER_ROW) * (DEFAULT_NODE_HEIGHT + ROW_GAP);
    const built = createRectangle({
      x,
      y,
      width: node.width ?? DEFAULT_NODE_WIDTH,
      height: node.height ?? DEFAULT_NODE_HEIGHT,
      color: node.color,
      label: node.label ?? node.id,
    });
    elements.push(...built);
    byId.set(node.id, built[0]!);
  });

  for (const edge of edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) {
      continue;
    }
    elements.push(...createArrow(from, to, edge.label));
  }

  return elements;
};
