import type { GraphData, GraphLink, GraphMode, GraphNode } from "~~/shared/graph";
import { nextTick, onBeforeUnmount, onMounted, watch, type MaybeRefOrGetter } from "vue";

type ForceNode = GraphNode & {
  x?: number;
  y?: number;
};

type ForceLink = GraphLink & {
  source: ForceNode | number | string;
  target: ForceNode | number | string;
};

type ForceGraphData = {
  nodes: ForceNode[];
  links: ForceLink[];
};

type ForceGraphInstance = {
  graphData: {
    (): ForceGraphData;
    (data: ForceGraphData): ForceGraphInstance;
  };
  width: (value?: number) => ForceGraphInstance | number;
  height: (value?: number) => ForceGraphInstance | number;
  nodeVal: (value: (node: ForceNode) => number) => ForceGraphInstance;
  nodeRelSize: (value: number) => ForceGraphInstance;
  nodeLabel: (value: (node: ForceNode) => string) => ForceGraphInstance;
  nodeColor: (value: (node: ForceNode) => string) => ForceGraphInstance;
  nodeCanvasObject: (
    value: (node: ForceNode, ctx: CanvasRenderingContext2D, globalScale: number) => void,
  ) => ForceGraphInstance;
  nodeCanvasObjectMode: (value: () => "replace" | "before" | "after") => ForceGraphInstance;
  nodePointerAreaPaint: (
    value: (node: ForceNode, color: string, ctx: CanvasRenderingContext2D) => void,
  ) => ForceGraphInstance;
  linkDirectionalArrowLength: (value: number) => ForceGraphInstance;
  linkColor: (value: (link: ForceLink) => string) => ForceGraphInstance;
  linkWidth: (value: (link: ForceLink) => number) => ForceGraphInstance;
  backgroundColor: (value: string) => ForceGraphInstance;
  onNodeClick: (value: (node: ForceNode) => void) => ForceGraphInstance;
  onNodeHover: (value: (node: ForceNode | null) => void) => ForceGraphInstance;
  onEngineStop: (value: () => void) => ForceGraphInstance;
  enableZoomInteraction: (value: boolean) => ForceGraphInstance;
  enablePanInteraction: (value: boolean) => ForceGraphInstance;
  zoomToFit: (durationMs?: number, padding?: number) => ForceGraphInstance;
  warmupTicks: (value: number) => ForceGraphInstance;
  cooldownTicks: (value: number) => ForceGraphInstance;
  d3ReheatSimulation?: () => ForceGraphInstance;
  _destructor?: () => void;
};

function getThemeColor(variable: string, fallback: string) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();

  return value || fallback;
}

/** Apply an alpha to a CSS color (`oklch(...)`, `rgb(...)`, `#rrggbb`, …). */
function withAlpha(color: string, alpha: number) {
  const fn = color.match(/^([a-z]+)\((.*)\)$/i);

  if (fn && !fn[2]!.includes("/")) {
    return `${fn[1]}(${fn[2]} / ${alpha})`;
  }

  if (/^#[0-9a-f]{6}$/i.test(color)) {
    return `${color}${Math.round(alpha * 255)
      .toString(16)
      .padStart(2, "0")}`;
  }

  return color;
}

function linkEndpointId(endpoint: ForceLink["source"] | ForceLink["target"]) {
  return typeof endpoint === "object" && endpoint !== null ? endpoint.id : endpoint;
}

export function useForceGraphCanvas(
  graphData: MaybeRefOrGetter<GraphData | null>,
  mode: MaybeRefOrGetter<GraphMode>,
  onNodeClick: (node: GraphNode) => void,
) {
  const containerRef = ref<HTMLDivElement | null>(null);

  let graph: ForceGraphInstance | null = null;

  let resizeObserver: ResizeObserver | null = null;

  let hoverNode: ForceNode | null = null;

  let neighborIds = new Set<number | string>();

  let zoomFitTimer: ReturnType<typeof setTimeout> | null = null;

  let themeCache: { at: number; value: ReturnType<typeof readColors> } | null = null;

  function readColors() {
    return {
      foreground: getThemeColor("--color-foreground", "oklch(20% 0 0)"),
      muted: getThemeColor("--color-muted-foreground", "oklch(55% 0 0)"),
      border: getThemeColor("--color-border", "oklch(85% 0 0)"),
    };
  }

  /** Theme colors, re-read at most every 250ms (paint runs per node per frame). */
  function colors() {
    const now = performance.now();

    if (!themeCache || now - themeCache.at > 250) {
      themeCache = { at: now, value: readColors() };
    }

    return themeCache.value;
  }

  function rebuildNeighbors(node: ForceNode | null) {
    neighborIds = new Set();

    if (!node || !graph) {
      return;
    }

    neighborIds.add(node.id);

    for (const link of graph.graphData().links) {
      const sourceId = linkEndpointId(link.source);

      const targetId = linkEndpointId(link.target);

      if (sourceId === node.id) {
        neighborIds.add(targetId);
      }

      if (targetId === node.id) {
        neighborIds.add(sourceId);
      }
    }
  }

  function isHighlighted(nodeId: number | string) {
    return !hoverNode || neighborIds.has(nodeId);
  }

  function scheduleZoomToFit() {
    if (zoomFitTimer) {
      clearTimeout(zoomFitTimer);
    }

    zoomFitTimer = setTimeout(() => {
      graph?.zoomToFit(400, 72);
      zoomFitTimer = null;
    }, 50);
  }

  function paintNode(node: ForceNode, ctx: CanvasRenderingContext2D, globalScale: number) {
    const theme = colors();

    const highlighted = isHighlighted(node.id);

    const radius = Math.sqrt(Math.max(1, node.val)) * 3.2;

    const x = node.x ?? 0;

    const y = node.y ?? 0;

    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI, false);
    ctx.fillStyle =
      node.kind === "broken"
        ? highlighted
          ? theme.muted
          : withAlpha(theme.muted, 0.33)
        : highlighted
          ? theme.foreground
          : withAlpha(theme.foreground, 0.25);
    ctx.fill();

    const fontSize = Math.max(12 / globalScale, 2.5);

    ctx.font = `${fontSize}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = highlighted ? theme.foreground : withAlpha(theme.muted, 0.6);
    ctx.fillText(node.title, x, y + radius + 1.5);
  }

  function paintPointerArea(node: ForceNode, color: string, ctx: CanvasRenderingContext2D) {
    const radius = Math.sqrt(Math.max(1, node.val)) * 3.2 + 4;

    ctx.beginPath();
    ctx.arc(node.x ?? 0, node.y ?? 0, radius, 0, 2 * Math.PI, false);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function configureGraph(instance: ForceGraphInstance) {
    instance
      .nodeVal((node) => node.val)
      .nodeRelSize(4)
      .nodeLabel((node) => node.title)
      .nodeCanvasObjectMode(() => "replace")
      .nodeCanvasObject(paintNode)
      .nodePointerAreaPaint(paintPointerArea)
      .linkColor((link) => {
        const theme = colors();

        if (!hoverNode) {
          return theme.muted;
        }

        const sourceId = linkEndpointId(link.source);

        const targetId = linkEndpointId(link.target);

        const active = neighborIds.has(sourceId) && neighborIds.has(targetId);

        return active ? theme.foreground : withAlpha(theme.border, 0.4);
      })
      .linkWidth((link) => {
        if (!hoverNode) {
          return 1.75;
        }

        const sourceId = linkEndpointId(link.source);

        const targetId = linkEndpointId(link.target);

        const active = neighborIds.has(sourceId) && neighborIds.has(targetId);

        return active ? 2.5 : 1;
      })
      .linkDirectionalArrowLength(0)
      .backgroundColor("transparent")
      .warmupTicks(80)
      .cooldownTicks(40)
      .enableZoomInteraction(true)
      .enablePanInteraction(true)
      .onNodeClick((node) => onNodeClick(node))
      .onNodeHover((node) => {
        hoverNode = node;
        rebuildNeighbors(node);
        // force-graph pauses redraws once the simulation settles and a hover
        // change alone does not schedule one; re-setting a paint accessor does.
        graph?.nodeCanvasObject(paintNode);
      })
      .onEngineStop(() => {
        scheduleZoomToFit();
      });
  }

  function updateDimensions() {
    if (!graph || !containerRef.value) {
      return;
    }

    const { clientWidth, clientHeight } = containerRef.value;

    if (clientWidth <= 0 || clientHeight <= 0) {
      return;
    }

    graph.width(clientWidth);
    graph.height(clientHeight);
  }

  function applyGraphData() {
    const data = toValue(graphData);

    if (!graph || !data?.nodes.length) {
      return;
    }

    hoverNode = null;
    neighborIds = new Set();

    graph.graphData({
      nodes: data.nodes.map((node) => ({ ...node })),
      links: data.links.map((link) => ({ ...link })),
    });
    updateDimensions();
    scheduleZoomToFit();
  }

  async function refreshGraphView() {
    await nextTick();
    updateDimensions();
    applyGraphData();
  }

  async function mountGraph() {
    if (!containerRef.value) {
      return;
    }

    const { default: ForceGraph } = await import("force-graph");

    graph = ForceGraph()(containerRef.value) as ForceGraphInstance;
    configureGraph(graph);

    resizeObserver = new ResizeObserver(() => {
      updateDimensions();
      scheduleZoomToFit();
    });
    resizeObserver.observe(containerRef.value);

    await refreshGraphView();
    requestAnimationFrame(() => {
      void refreshGraphView();
    });
  }

  onMounted(() => {
    void mountGraph();
  });

  watch(
    () => toValue(graphData),
    () => {
      void refreshGraphView();
    },
    { deep: true },
  );

  watch(
    () => toValue(mode),
    () => {
      void refreshGraphView();
    },
  );

  onBeforeUnmount(() => {
    if (zoomFitTimer) {
      clearTimeout(zoomFitTimer);
    }

    resizeObserver?.disconnect();
    graph?._destructor?.();
    graph = null;
  });

  return { containerRef };
}
