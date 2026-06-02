interface CircuitState {
  failures: number;
  lastFailure: number;
  open: boolean;
}

export class CircuitBreaker {
  private state: CircuitState = { failures: 0, lastFailure: 0, open: false };

  constructor(
    private threshold: number = 3,
    private resetMs: number = 60000,
  ) {}

  async call<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state.open && Date.now() - this.state.lastFailure < this.resetMs) {
      throw new Error("Circuit open — service temporarily unavailable");
    }
    if (this.state.open) {
      this.state.open = false;
      this.state.failures = 0;
    }
    try {
      const result = await fn();
      this.state.failures = 0;
      return result;
    } catch (e) {
      this.state.failures++;
      this.state.lastFailure = Date.now();
      if (this.state.failures >= this.threshold) {
        this.state.open = true;
      }
      throw e;
    }
  }

  get isOpen() {
    return this.state.open;
  }
}
