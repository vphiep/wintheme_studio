import { useEffect } from 'react';
import { subscribeToBackendState, useAppStore } from '../stores/useAppStore';

export function useSystemBootstrap() {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const toastMessage = useAppStore((s) => s.toastMessage);
  const clearToast = useAppStore((s) => s.clearToast);

  useEffect(() => {
    // Subscribe before the initial fetch so no change between the two is missed.
    const unsubscribe = subscribeToBackendState();
    void bootstrap();
    return unsubscribe;
  }, [bootstrap]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => clearToast(), 3600);
    return () => window.clearTimeout(timer);
  }, [toastMessage, clearToast]);
}
