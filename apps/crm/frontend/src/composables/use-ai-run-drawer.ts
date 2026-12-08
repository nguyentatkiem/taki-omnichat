/**
 * use-ai-run-drawer.ts — TAKI OmniChat GĐ3 bước 10: mở ngăn "Vì sao AI trả lời vậy" từ bất kỳ đâu (nhãn "AI" trên tin,
 * thanh nháp AI, thẻ chuyển người) mà không phải truyền props qua nhiều tầng. Ngăn gắn một lần trong khung chat.
 */
import { ref } from 'vue';

const runId = ref<string | null>(null);

export function useAiRunDrawer() {
  return {
    runId,
    open: (id: string | null | undefined) => { if (id) runId.value = id; },
    close: () => { runId.value = null; },
  };
}
