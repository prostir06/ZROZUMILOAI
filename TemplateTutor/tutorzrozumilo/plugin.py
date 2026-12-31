"""Tutor plugin: Open edX settings + CSP для віджета ZrozumiloAI."""
from tutor import hooks

config = {
    'defaults': {
        'ZROZUMILOAI_WIDGET_JS_URL': 'https://chat.example.com/widget.js',
        'ZROZUMILOAI_WIDGET_TOKEN': 'wt_REPLACE_ME',
        'ZROZUMILOAI_WIDGET_TITLE': 'Підтримка',
        'ZROZUMILOAI_WIDGET_COLOR': '#0D9E96',
        # Origin віджета для CSP (без path), напр. https://chat.example.com
        'ZROZUMILOAI_WIDGET_ORIGIN': 'https://chat.example.com',
        # Turnkey Open edX Learning MFE (tutormfe >= 20 / FPF footer slot)
        'ZROZUMILOAI_MFE_ENABLED': True,
    },
}

hooks.Filters.ENV_PATCH.add_item(
    (
        'openedx-lms-common-settings',
        """
################# ZrozumiloAI widget #################
from urllib.parse import urlsplit as _zrozumilo_urlsplit

ZROZUMILOAI_WIDGET_JS_URL = {{ ZROZUMILOAI_WIDGET_JS_URL | tojson }}
ZROZUMILOAI_WIDGET_TOKEN = {{ ZROZUMILOAI_WIDGET_TOKEN | tojson }}
ZROZUMILOAI_WIDGET_TITLE = {{ ZROZUMILOAI_WIDGET_TITLE | tojson }}
ZROZUMILOAI_WIDGET_COLOR = {{ ZROZUMILOAI_WIDGET_COLOR | tojson }}

# CSP: дозволити script/frame/connect до origin віджета.
# Працює з django-csp / Open edX CSP settings (списки або tuples).
_ZROZUMILO_ORIGIN = {{ ZROZUMILOAI_WIDGET_ORIGIN | tojson }}.strip()
if not _ZROZUMILO_ORIGIN or _ZROZUMILO_ORIGIN == "https://chat.example.com":
    _parts = _zrozumilo_urlsplit(ZROZUMILOAI_WIDGET_JS_URL)
    if _parts.scheme and _parts.netloc:
        _ZROZUMILO_ORIGIN = f"{_parts.scheme}://{_parts.netloc}"

try:
    CSP_SCRIPT_SRC = tuple(CSP_SCRIPT_SRC) + (_ZROZUMILO_ORIGIN,)
except NameError:
    CSP_SCRIPT_SRC = ("'self'", _ZROZUMILO_ORIGIN)
try:
    CSP_FRAME_SRC = tuple(CSP_FRAME_SRC) + (_ZROZUMILO_ORIGIN,)
except NameError:
    CSP_FRAME_SRC = ("'self'", _ZROZUMILO_ORIGIN)
try:
    CSP_CONNECT_SRC = tuple(CSP_CONNECT_SRC) + (_ZROZUMILO_ORIGIN,)
except NameError:
    CSP_CONNECT_SRC = ("'self'", _ZROZUMILO_ORIGIN)
""",
    ),
)

hooks.Filters.ENV_PATCH.add_item(
    (
        'mfe-env-config-buildtime-learning',
        """
{% if ZROZUMILOAI_MFE_ENABLED %}
import { useEffect } from 'react';
import { PLUGIN_OPERATIONS } from '@openedx/frontend-plugin-framework';

function extractCourseIdFromPath(pathname) {
  const match = String(pathname || '').match(/(course-v1:[^/]+)/);
  if (!match) {
    return '';
  }
  try {
    return decodeURIComponent(match[1]);
  } catch (err) {
    return match[1];
  }
}

function ZrozumiloLearningFooterWidget() {
  useEffect(() => {
    const syncCourseId = () => {
      const nextCourseId = extractCourseIdFromPath(window.location.pathname);
      const existing = document.querySelector('script[data-zrozumilo-widget="1"]');
      if (existing) {
        if (existing.dataset.openedxCourseId !== nextCourseId) {
          existing.dataset.openedxCourseId = nextCourseId;
          window.dispatchEvent(
            new CustomEvent('zrozumiloai-course-change', { detail: { courseId: nextCourseId } }),
          );
        }
        return existing;
      }
      const script = document.createElement('script');
      script.src = {{ ZROZUMILOAI_WIDGET_JS_URL | tojson }};
      script.async = true;
      script.dataset.zrozumiloWidget = '1';
      script.dataset.widgetToken = {{ ZROZUMILOAI_WIDGET_TOKEN | tojson }};
      script.dataset.title = {{ ZROZUMILOAI_WIDGET_TITLE | tojson }};
      script.dataset.color = {{ ZROZUMILOAI_WIDGET_COLOR | tojson }};
      script.dataset.openedxCourseId = nextCourseId;
      document.body.appendChild(script);
      return script;
    };

    syncCourseId();
    const origPushState = window.history.pushState;
    const origReplaceState = window.history.replaceState;
    window.history.pushState = function (...args) {
      const res = origPushState.apply(this, args);
      syncCourseId();
      return res;
    };
    window.history.replaceState = function (...args) {
      const res = origReplaceState.apply(this, args);
      syncCourseId();
      return res;
    };
    window.addEventListener('popstate', syncCourseId);

    return () => {
      window.history.pushState = origPushState;
      window.history.replaceState = origReplaceState;
      window.removeEventListener('popstate', syncCourseId);
    };
  }, []);

  return null;
}

config.pluginSlots = {
  ...config.pluginSlots,
  'org.openedx.frontend.layout.footer.v1': {
    keepDefault: true,
    plugins: [
      ...(config.pluginSlots?.['org.openedx.frontend.layout.footer.v1']?.plugins || []),
      {
        op: PLUGIN_OPERATIONS.Insert,
        widget: {
          id: 'zrozumiloai_learning_widget',
          type: 'direct',
          RenderWidget: ZrozumiloLearningFooterWidget,
        },
      },
    ],
  },
};
{% endif %}
""",
    ),
)
