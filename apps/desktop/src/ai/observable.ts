import { useSyncExternalStore } from "react";

interface Observable<State> {
  readonly getState: () => State;
  readonly subscribe: (listener: () => void) => () => void;
}

/** State that lives outside React, so work continues while no component shows it. */
export class Store<State extends object> implements Observable<State> {
  private state: State;
  private readonly listeners = new Set<() => void>();

  constructor(initial: State) {
    this.state = initial;
  }

  readonly getState = () => this.state;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  protected set(next: Partial<State>) {
    this.state = { ...this.state, ...next };
    for (const listener of [...this.listeners]) listener();
  }
}

/**
 * Read one part of a store. The component renders again only when that part changes, so
 * `select` returns a value held by the state, never a new object.
 */
export function useStore<State, Part>(
  store: Observable<State>,
  select: (state: State) => Part,
): Part {
  return useSyncExternalStore(store.subscribe, () => select(store.getState()));
}
