import type { HistoryKind } from "../history/models.js";

export type AppRoute =
  | { kind: "workspace" }
  | { kind: "task-assignment" }
  | { kind: "debate" }
  | { kind: "summary"; summaryId?: string }
  | { kind: "settings" }
  | { kind: "history"; tab: HistoryKind; recordId?: string };

export interface NavigationStore {
  snapshot(): AppRoute;
  subscribe(listener: (next: AppRoute) => void): () => void;
  navigate(next: AppRoute): void;
}

export function createNavigation(
  initial: AppRoute = { kind: "workspace" },
): NavigationStore {
  let route = initial;
  const listeners = new Set<(route: AppRoute) => void>();
  return {
    snapshot: () => route,
    subscribe(listener) {
      listeners.add(listener);
      listener(route);
      return () => listeners.delete(listener);
    },
    navigate(next) {
      route = next;
      for (const listener of listeners) listener(route);
    },
  };
}
