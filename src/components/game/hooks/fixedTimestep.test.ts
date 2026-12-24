import { describe, expect, it } from 'vitest';
import { createFixedTimestep, MAX_STEPS_PER_FRAME } from './fixedTimestep';

const stepsPerFrame = (intervals: number[]) => {
  const takeSteps = createFixedTimestep(0);
  let now = 0;
  return intervals.map(interval => takeSteps((now += interval)));
};
const total = (steps: number[]) => steps.reduce((sum, count) => sum + count, 0);

describe('fixed timestep', () => {
  it('runs 600 steps in ten seconds at any refresh rate', () => {
    for (const hz of [24, 30, 60, 75, 120, 144, 240]) {
      const steps = total(stepsPerFrame(Array(hz * 10).fill(1000 / hz)));
      expect(Math.abs(steps - 600), `${hz} Hz`).toBeLessThanOrEqual(1);
    }
  });

  it('runs exactly one step per frame on a jittery 60 Hz display', () => {
    const intervals = Array.from({ length: 600 }, (_, i) => 1000 / 60 + (i % 2 ? 0.4 : -0.4));
    expect(new Set(stepsPerFrame(intervals))).toEqual(new Set([1]));
  });

  it('caps catch-up after a stall and does not owe the rest later', () => {
    expect(stepsPerFrame([30_000, 1000 / 60, 1000 / 60])).toEqual([MAX_STEPS_PER_FRAME, 1, 1]);
  });

  it('ignores a frame timestamp earlier than the start time', () => {
    const takeSteps = createFixedTimestep(100);
    expect(takeSteps(95)).toBe(0);
  });
});
