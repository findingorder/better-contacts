import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import type { PhotoCrop } from "./api";
import { stageMargin } from "./contactPhoto";

const smallest = 0.02;

function clamped(crop: PhotoCrop): PhotoCrop {
  const size = Math.min(1, Math.max(smallest, crop.size));
  return { size, x: Math.min(1 - size, Math.max(0, crop.x)), y: Math.min(1 - size, Math.max(0, crop.y)) };
}

/**
 * The whole image, with a square to save from it: drag the square to move it, drag its corner to resize it, or use the
 * arrow keys and + and − with it focused. The dashed circle is what the round avatar shows.
 */
export function PhotoCropper({ url, crop, background, transparent, staged, onChange }: {
  url: string;
  crop: PhotoCrop;
  background?: string;
  /** Shows a checkerboard where the image is see-through, as it will be saved. */
  transparent?: boolean;
  /** The image is already the whole stage, with the room around the image filled. */
  staged?: boolean;
  onChange: (crop: PhotoCrop) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: "move" | "resize"; x: number; y: number; start: PhotoCrop; side: number }>(undefined);

  function begin(event: ReactPointerEvent<HTMLElement>, kind: "move" | "resize") {
    const side = stageRef.current?.getBoundingClientRect().width;
    if (!side || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { kind, x: event.clientX, y: event.clientY, start: crop, side };
  }

  function move(event: ReactPointerEvent<HTMLElement>) {
    const current = drag.current;
    if (!current) return;
    const dx = (event.clientX - current.x) / current.side;
    const dy = (event.clientY - current.y) / current.side;
    const { start } = current;
    if (current.kind === "move") onChange(clamped({ ...start, x: start.x + dx, y: start.y + dy }));
    else {
      const room = 1 - Math.max(start.x, start.y);
      onChange(clamped({ ...start, size: Math.min(room, start.size + Math.max(dx, dy)) }));
    }
  }

  function end() { drag.current = undefined; }

  return <div className={transparent ? "photo-cropper photo-transparent" : "photo-cropper"} ref={stageRef}
    style={transparent ? undefined : { background }}>
    <img src={url} alt="" draggable={false} style={{ padding: staged ? 0 : `${(stageMargin / (1 + 2 * stageMargin)) * 100}%` }} />
    <div className="photo-cropper-box" tabIndex={0} role="group"
      aria-label="Part of the image to use. Arrow keys move it; plus and minus resize it."
      style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.size * 100}%`, height: `${crop.size * 100}%` }}
      onPointerDown={(event) => begin(event, "move")} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 0.05 : 0.01;
        const changes: Record<string, Partial<PhotoCrop>> = {
          ArrowLeft: { x: crop.x - step }, ArrowRight: { x: crop.x + step }, ArrowUp: { y: crop.y - step }, ArrowDown: { y: crop.y + step },
          "+": { size: crop.size + step, x: crop.x - step / 2, y: crop.y - step / 2 }, "=": { size: crop.size + step, x: crop.x - step / 2, y: crop.y - step / 2 },
          "-": { size: crop.size - step, x: crop.x + step / 2, y: crop.y + step / 2 },
        };
        const change = changes[event.key];
        if (!change) return;
        event.preventDefault();
        event.stopPropagation();
        onChange(clamped({ ...crop, ...change }));
      }}>
      <span className="photo-cropper-handle" aria-hidden="true"
        onPointerDown={(event) => begin(event, "resize")} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
    </div>
  </div>;
}
