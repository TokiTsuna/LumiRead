/**
 * toastBus.ts - 应用级 Toast 消息总线（第五轮审计第 11 项）。
 *
 * 此前错误反馈散落 30+ 处原生 alert()：阻塞渲染进程（含在途写队列）、
 * frameless 窗口下体验突兀，且与 MarkdownViewer 内已有的 Toast 体系割裂。
 * 本模块提供进程内单例发布/订阅，任何上下文（hooks、事件回调、非 React
 * 模块）都可以 emit；唯一的 <ToastHost/> 挂载在 ReaderLayout 中消费。
 */

/**
 * Toast 语义类型：`status` 走礼貌播报（polite），`alert` 走即时播报（assertive）。
 * 默认 `status`，只有明确的错误/危险反馈才应传 `alert`。
 */
export type ToastType = 'status' | 'alert';

export type ToastListener = (message: string, type: ToastType) => void;

const listeners = new Set<ToastListener>();

/**
 * 发布一条 toast 消息（fire-and-forget）；单条监听者异常不影响其余监听者。
 * `type` 是可选第二参数，保持既有 `showToast(message)` 调用兼容。
 */
export function showToast(message: string, type: ToastType = 'status'): void {
  listeners.forEach(listener => {
    try {
      listener(message, type);
    } catch (err) {
      console.error('toastBus: listener threw:', err);
    }
  });
}

/** 订阅 toast 消息；返回幂等退订函数。 */
export function subscribeToast(listener: ToastListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 诊断/测试用：当前活跃订阅者数量（ToastHost 卸载后必须回落到基线）。 */
export function getToastListenerCount(): number {
  return listeners.size;
}
