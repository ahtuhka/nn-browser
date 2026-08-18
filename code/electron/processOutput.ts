export function rethrowUnlessBrokenPipe(error: Error & { code?: string }): void {
  if (error.code !== "EPIPE") throw error;
}

export function guardProcessOutput(): void {
  process.stdout?.on("error", rethrowUnlessBrokenPipe);
  process.stderr?.on("error", rethrowUnlessBrokenPipe);
}
