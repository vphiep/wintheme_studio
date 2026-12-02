import { useEffect } from 'react';
import { useAppStore } from '../stores/useAppStore';

export function useSystemBootstrap() {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const toastMessage = useAppStore((s) => s.toastMessage);
  const clearToast = useAppStore((s) => s.clearToast);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => clearToast(), 3600);
    return () => window.clearTimeout(timer);
  }, [toastMessage, clearToast]);
}
