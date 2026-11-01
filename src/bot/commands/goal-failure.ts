/** Lets a programmatic caller learn why /goal could not set or change the goal (reason is human-readable). */
export const goalFailureReporters = new WeakMap<object, (reason: string) => void>();
