import { notifyWorkflowComplete } from '@/shared/providers/notification';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('desktop workflow notifications', () => {
  it('preserves workflow completion when native notification creation fails', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const Notification = vi.fn(function () {
      throw new Error('Native notifications unavailable');
    });
    vi.stubGlobal('Notification', Notification);
    vi.stubGlobal('window', { Notification, electronAPI: { focusWindow: vi.fn() } });

    expect(() => notifyWorkflowComplete('工作流执行完成', '1 成功')).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('handles delivery failure and still focuses the window on notification clicks', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const focusWindow = vi.fn();
    const notification = { onclick: () => {}, onerror: () => {} };
    const Notification = vi.fn(function () {
      return notification;
    });
    vi.stubGlobal('Notification', Notification);
    vi.stubGlobal('window', { Notification, electronAPI: { focusWindow } });

    notifyWorkflowComplete('工作流执行失败', '模型连接失败');
    notification.onerror();
    expect(warn).toHaveBeenCalledOnce();
    notification.onclick();
    expect(focusWindow).toHaveBeenCalledOnce();
    expect(Notification).toHaveBeenCalledWith('工作流执行失败', { body: '模型连接失败' });
  });
});
