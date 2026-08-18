export class SerialMutationQueue {
  #tail: Promise<void> = Promise.resolve();
  #pending = 0;

  run<T>(operation: () => Promise<T>): Promise<T> {
    this.#pending += 1;
    const result = this.#tail.then(operation);
    const settled = () => {
      this.#pending -= 1;
    };
    this.#tail = result.then(settled, settled);
    return result;
  }

  isIdle(): boolean {
    return this.#pending === 0;
  }

  waitForIdle(): Promise<void> {
    return this.#tail;
  }
}
