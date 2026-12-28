// src/store/auth.store.ts
import { create } from 'zustand';
import type { UserInfo } from '../types';

interface AuthState {
  technicianWorkspaceApproved: boolean;
  setTechnicianWorkspaceApproved: (approved: boolean, userId: string, generation: number) => void;
  token: string | null;
  user: UserInfo | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  sessionGeneration: number;

  // Actions
  beginSessionTransition: () => void;
  /** `technicianWorkspaceApproved`: already known at sign-in/restore, so the onboarding screen never mounts first. */
  setAuth: (token: string, user: UserInfo, options?: { technicianWorkspaceApproved?: boolean }) => void;
  logout: () => void;
  setLoading: (loading: boolean) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  technicianWorkspaceApproved: false,
  setTechnicianWorkspaceApproved: (approved, userId, generation) => set((state) =>
    state.isAuthenticated && state.user?.id === userId && state.sessionGeneration === generation
      ? { technicianWorkspaceApproved: approved } : {}),
  token: null,
  user: null,
  isAuthenticated: false,
  isLoading: true, // Start as loading to check stored token
  sessionGeneration: 0,

  beginSessionTransition: () =>
    set((state) => ({ sessionGeneration: state.sessionGeneration + 1 })),

  setAuth: (token: string, user: UserInfo, options?: { technicianWorkspaceApproved?: boolean }) =>
    set((state) => ({
      technicianWorkspaceApproved: options?.technicianWorkspaceApproved !== undefined
        ? options.technicianWorkspaceApproved
        : state.isAuthenticated && state.user?.id === user.id ? state.technicianWorkspaceApproved : false,
      token,
      user,
      isAuthenticated: true,
      isLoading: false,
      sessionGeneration:
        state.isAuthenticated && state.user?.id === user.id
          ? state.sessionGeneration
          : state.sessionGeneration + 1,
    })),

  logout: () =>
    set((state) => ({
      token: null,
      user: null,
      isAuthenticated: false,
      isLoading: false,
      technicianWorkspaceApproved: false,
      sessionGeneration: state.sessionGeneration + 1,
    })),

  setLoading: (isLoading: boolean) => set({ isLoading }),
}));