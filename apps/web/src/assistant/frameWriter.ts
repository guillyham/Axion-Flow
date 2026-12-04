// Coalesces fast updates into one write per animation frame. A pointer can report moves far more
// often than the screen draws; writing each one makes the browser redo work no one ever sees.
export type FrameScheduler = {
  schedule: (callback: () => void) => number;
  cancel: (id: number) => void;
};

const animationFrames: FrameScheduler = {
  schedule: (callback) => requestAnimationFrame(callback),
  cancel: (id) => cancelAnimationFrame(id),
};

export type FrameWriter<Value> = {
  /** Keeps the value for the next frame, replacing any value still waiting. */
  push: (value: Value) => void;
  /** Drops the value still waiting, if any. */
  cancel: () => void;
};

export function createFrameWriter<Value>(
  write: (value: Value) => void,
  frames: FrameScheduler = animationFrames,
): FrameWriter<Value> {
  let waiting: { value: Value } | null = null;
  let frameId: number | null = null;

  const writeWaiting = () => {
    frameId = null;
    if (!waiting) return;
    const { value } = waiting;
    waiting = null;
    write(value);
  };

  return {
    push: (value) => {
      waiting = { value };
      if (frameId === null) frameId = frames.schedule(writeWaiting);
    },
    cancel: () => {
      waiting = null;
      if (frameId !== null) frames.cancel(frameId);
      frameId = null;
    },
  };
}
