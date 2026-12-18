import { floatingWindowResizeEdges, useFloatingWindow } from '@/ui/useFloatingWindow';

export const agentResizeEdges = floatingWindowResizeEdges;

export function useAgentWindow() {
  return useFloatingWindow();
}
