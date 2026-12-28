// src/services/session-cleanup.ts
//
// PO 27/12/2026: a lock or marker kept on the phone (entry/command journals, per-screen maps) never outlives
// the session that made it. Modules register a task here; it runs when the signed-in person signs out or the
// app switches to another account. Tasks must be quick and must not throw (a failing task is ignored).
import { useAuthStore } from '../store/auth.store';

type CleanupTask = () => void | Promise<unknown>;
const tasks = new Set<CleanupTask>();

/** Run `task` every time the current session ends (sign-out, refused refresh, another account). */
export function onSessionEnd(task: CleanupTask): () => void {
  tasks.add(task);
  return () => { tasks.delete(task); };
}

export async function runSessionEndTasks(): Promise<void> {
  await Promise.all([...tasks].map(async (task) => {
    try { await task(); } catch { /* one broken task must not keep the others' locks */ }
  }));
}

type SessionView = { isAuthenticated: boolean; user: { id: string } | null };

/** A session ended when a signed-in person signed out or was replaced by another account. */
export function sessionEnded(previous: SessionView, next: SessionView): boolean {
  if (!previous.isAuthenticated || !previous.user) return false;
  return !next.isAuthenticated || next.user?.id !== previous.user.id;
}

// Test suites that mock the store with a plain object have no subscribe.
if (typeof useAuthStore?.subscribe === 'function') {
  useAuthStore.subscribe((state, previous) => {
    if (sessionEnded(previous, state)) void runSessionEndTasks();
  });
}
