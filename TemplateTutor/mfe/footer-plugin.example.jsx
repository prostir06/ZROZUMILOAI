/**
 * Приклад FPF footer slot для Learning MFE (Tutor 21+).
 *
 * НЕ підключається автоматично — скопіюйте в свій frontend plugin
 * і зареєструйте slot згідно документації Open edX Frontend Plugin Framework.
 *
 * Env (build-time):
 *   process.env.ZROZUMILOAI_WIDGET_JS_URL
 *   process.env.ZROZUMILOAI_WIDGET_TOKEN
 */
import { useEffect } from 'react';

const WIDGET_JS_URL = process.env.ZROZUMILOAI_WIDGET_JS_URL || '';
const WIDGET_TOKEN = process.env.ZROZUMILOAI_WIDGET_TOKEN || '';

export default function ZrozumiloFooterSlot({ courseId = '' }) {
  useEffect(() => {
    if (!WIDGET_JS_URL || !WIDGET_TOKEN) {
      return;
    }
    const nextCourseId = String(courseId || '').trim();
    const existingScript = document.querySelector('script[data-zrozumilo-widget="1"]');
    if (existingScript) {
      // Оновлюємо dataset перед подією на випадок, якщо async-скрипт ще завантажується.
      existingScript.dataset.openedxCourseId = nextCourseId;
      window.dispatchEvent(
        new CustomEvent('zrozumiloai-course-change', {
          detail: { courseId: nextCourseId },
        }),
      );
      return;
    }
    const script = document.createElement('script');
    script.src = WIDGET_JS_URL;
    script.async = true;
    script.dataset.zrozumiloWidget = '1';
    script.dataset.widgetToken = WIDGET_TOKEN;
    script.dataset.title = 'Підтримка';
    if (nextCourseId) {
      script.dataset.openedxCourseId = nextCourseId;
    }
    document.body.appendChild(script);
  }, [courseId]);

  return null;
}
