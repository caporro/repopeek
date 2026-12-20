import { useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Icon } from './ui';
import { badgeStep, rowHeight } from '../shared/graph-layout';

type Column = 'refs' | 'graph';
interface Layout {
  pin?: string | null;
  refs?: number;
  graph?: number;
}

const limits = { refs: [95, 480], graph: [66, 680] };
function clamp(column: Column, value: number) {
  const [min, max] = limits[column];
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function useGraphLayout(path: string) {
  const key = 'repopeek.graph.' + path;
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(key) || '{}');
      return {
        pin: typeof raw?.pin === 'string' || raw?.pin === null ? raw.pin : undefined,
        refs: Number.isFinite(raw?.refs) ? clamp('refs', raw.refs) : undefined,
        graph: Number.isFinite(raw?.graph) ? clamp('graph', raw.graph) : undefined,
      };
    } catch {
      return {};
    }
  });
  const latest = useRef(layout);
  function update(patch: Layout, save = true) {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setLayout(next);
    if (save) {
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* Preferences still work when WebKit storage is unavailable. */
      }
    }
  }
  return { layout, update };
}

function Divider({
  column,
  label,
  value,
  resize,
}: {
  column: Column;
  label: string;
  value: number;
  resize: (width?: number, save?: boolean) => void;
}) {
  const origin = useRef<{ x: number; width: number; next?: number } | null>(null);
  return (
    <span
      className="graph-divider"
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      tabIndex={0}
      aria-valuemin={limits[column][0]}
      aria-valuemax={Math.max(limits[column][1], value)}
      aria-valuenow={value}
      title="Trascina per ridimensionare · doppio clic per ripristinare"
      onDoubleClick={() => resize()}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        origin.current = { x: event.clientX, width: value };
      }}
      onPointerMove={(event) => {
        if (!origin.current) return;
        const drag = origin.current;
        drag.next = clamp(column, drag.width + event.clientX - drag.x);
        resize(drag.next, false);
      }}
      onLostPointerCapture={() => {
        const width = origin.current?.next;
        origin.current = null;
        if (width !== undefined) resize(width);
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault();
          resize(clamp(column, value + (event.key === 'ArrowRight' ? 10 : -10)));
        } else if (event.key === 'Enter' || event.key === 'Home') resize();
      }}
    />
  );
}

type Props = ReturnType<typeof useGraphLayout> & { columns: number; pinned?: string; onJump: () => void };
export function graphDimensions(layout: Layout, columns: number, width: number) {
  const refs = layout.refs ?? (width < 540 ? 125 : 155);
  // Parallel histories can require extra lanes. Compress automatic spacing
  // before making the commit column scroll out of view.
  const autoGraph = Math.max(84, Math.min(columns * 22 + 14, width - refs - 250));
  const graph = Math.max(layout.graph ?? autoGraph, columns * 14 + 12);
  const spacing = columns === 1 ? 22 : Math.min(30, (graph - 32) / (columns - 1));
  return {
    refs,
    graph,
    spacing,
    style: {
      '--ref-width': refs + 'px',
      '--graph-width': graph + 'px',
      '--graph-row-height': rowHeight + 'px',
      '--badge-step': badgeStep + 'px',
    } as CSSProperties,
  };
}

export function GraphColumns({ layout, update, columns, width, pinned, onJump }: Props & { width: number }) {
  const { refs, graph } = graphDimensions(layout, columns, width);
  const label = pinned?.replace(/^refs\/(heads|remotes)\//, '');
  return (
    <div className="graph-columns">
      <span>
        Branch / Tag
        <Divider
          column="refs"
          label="Larghezza branch e tag"
          value={refs}
          resize={(refs, save) => update({ refs }, save)}
        />
      </span>
      <span>
        Grafo
        {label && (
          <button
            className="graph-pin"
            title={'Vai al branch fissato · ' + label}
            aria-label={'Vai al branch fissato ' + label}
            onClick={onJump}
          >
            <Icon name="pin" size={12} />
          </button>
        )}
        <Divider
          column="graph"
          label="Larghezza grafo"
          value={graph}
          resize={(graph, save) => update({ graph }, save)}
        />
      </span>
      <span>Commit</span>
    </div>
  );
}
