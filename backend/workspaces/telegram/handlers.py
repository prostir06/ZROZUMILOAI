"""Telegram Update handlers for processing messages and callbacks."""
import hashlib
import hmac
import logging
from typing import Any

from django.conf import settings
from django.core.cache import cache
from django.db import DatabaseError, transaction

from chats.feedback import apply_feedback_fields, save_log_feedback
from chats.models import WorkspaceChatLog
from chats.services import extract_response_from_ollama_payload
from llm.chat import run_chat
from workspaces.models import TelegramBot, TelegramChatSession
from workspaces.telegram.client import TelegramClient

logger = logging.getLogger(__name__)


def _sign_telegram_feedback(bot_id: int, chat_id: int, log_id: int) -> str:
    """Підпис для callback_data відгуку (захист від підміни log_id/chat_id)."""
    secret = str(settings.SECRET_KEY).encode('utf-8')
    message = f'tgfb:{bot_id}:{chat_id}:{log_id}'.encode('utf-8')
    return hmac.new(secret, message, hashlib.sha256).hexdigest()[:12]


def _is_chat_rate_limited(bot_id: int, chat_id: int) -> bool:
    """Обмеження частоти запитів per (bot_id, chat_id) у кеші."""
    limit = int(getattr(settings, 'TELEGRAM_CHAT_RATE_LIMIT', 10))
    window = int(getattr(settings, 'TELEGRAM_CHAT_RATE_WINDOW_SECONDS', 60))
    if limit <= 0 or window <= 0:
        return False
    key = f'telegram:chat_rate:{bot_id}:{chat_id}'
    try:
        if cache.add(key, 1, timeout=window):
            return False
        count = cache.incr(key)
        return count > limit
    except Exception as exc:
        logger.warning('Telegram rate limit check skipped (cache error): %s', exc)
        return False


def _get_or_create_session(
    bot: TelegramBot,
    chat_id: int,
    username: str,
) -> TelegramChatSession | None:
    """Retrieve or create a Telegram chat session, returning None on DB failure."""
    try:
        session, _ = TelegramChatSession.objects.get_or_create(
            bot=bot,
            telegram_chat_id=chat_id,
            defaults={"telegram_username": username},
        )
        return session
    except Exception as exc:
        logger.error(
            "Error retrieving/creating chat session for bot %s chat %s: %s",
            bot.id,
            chat_id,
            exc,
            exc_info=True,
        )
        try:
            return TelegramChatSession.objects.filter(
                bot=bot,
                telegram_chat_id=chat_id,
            ).first()
        except DatabaseError as fallback_exc:
            logger.error(
                "Fallback session lookup failed for bot %s chat %s: %s",
                bot.id,
                chat_id,
                fallback_exc,
                exc_info=True,
            )
            return None


def handle_telegram_update(
    bot: TelegramBot,
    update: dict[str, Any],
    client: TelegramClient | None = None,
) -> None:
    """Process an incoming update from Telegram."""
    if client is None:
        client = TelegramClient()

    token = bot.get_token()
    if not token:
        logger.warning("Bot %s has no token configured", bot.id)
        return

    message = update.get("message")
    callback_query = update.get("callback_query")

    if not message and not callback_query:
        return

    if bot.workspace is None:
        if message:
            chat_id = message.get("chat", {}).get("id")
            if chat_id:
                client.send_message(
                    token,
                    chat_id,
                    "Бот наразі налаштовується адміністратором.",
                )
        elif callback_query:
            cq_id = callback_query.get("id")
            if cq_id:
                client.answer_callback_query(
                    token,
                    cq_id,
                    text="Бот наразі налаштовується адміністратором.",
                )
        return

    # Extract user and chat info
    chat_id: int | None = None
    username: str = ""
    tg_user_label: str = ""
    prompt: str = ""

    if callback_query:
        cq_id = callback_query.get("id", "")
        from_user = callback_query.get("from") or {}
        raw_tg_username = (from_user.get("username") or "").strip()
        raw_first_name = (from_user.get("first_name") or "").strip()
        username = from_user.get("username") or from_user.get("first_name") or ""
        tg_user_label = f"@{raw_tg_username}" if raw_tg_username else raw_first_name
        msg = callback_query.get("message") or {}
        chat_id = (msg.get("chat") or {}).get("id")
        message_id = msg.get("message_id")
        data = callback_query.get("data") or ""

        if not chat_id:
            return

        session = _get_or_create_session(bot, chat_id, username)
        if not session:
            return

        if username and session.telegram_username != username:
            session.telegram_username = username
            try:
                session.save(update_fields=["telegram_username", "updated_at"])
            except Exception as exc:
                logger.warning("Could not update username for session %s: %s", session.id, exc)

        # 1. Feedback action: fb:<log_id>:<action>:<sig>
        if data.startswith("fb:"):
            parts = data.split(":")
            action = ""
            if len(parts) == 4:
                _, log_id_str, action, sig = parts
                try:
                    log_id = int(log_id_str)
                    expected_sig = _sign_telegram_feedback(bot.id, chat_id, log_id)
                    if not hmac.compare_digest(sig, expected_sig):
                        logger.warning(
                            "Invalid feedback callback signature for log %s in bot %s",
                            log_id_str,
                            bot.id,
                        )
                    else:
                        log = WorkspaceChatLog.objects.filter(
                            id=log_id,
                            workspace=bot.workspace,
                            channel="telegram",
                        ).first()
                        if log:
                            if action in ("up", "down"):
                                apply_feedback_fields(log, {"feedback": action})
                            elif action == "handoff":
                                apply_feedback_fields(log, {"needs_handoff": True})
                            save_log_feedback(log)
                except (ValueError, TypeError) as exc:
                    logger.warning("Invalid log_id in callback: %s", exc)
                except Exception as exc:
                    # Log DB or feedback service errors without blocking callback response
                    logger.error(
                        "Failed to save feedback for log %s in bot %s: %s",
                        log_id_str,
                        bot.id,
                        exc,
                        exc_info=True,
                    )
            else:
                logger.warning("Rejected malformed/unsigned feedback callback in bot %s", bot.id)

            ans_text = "Запит передано фахівцю!" if action == "handoff" else "Дякуємо за відгук!"
            client.answer_callback_query(token, cq_id, text=ans_text)
            if message_id:
                client.edit_message_reply_markup(
                    token,
                    chat_id,
                    message_id,
                    reply_markup={"inline_keyboard": []},
                )
            return

        # 2. FAQ quick button: faq:<idx>
        if data.startswith("faq:"):
            client.answer_callback_query(token, cq_id)
            try:
                idx = int(data.split(":", 1)[1])
                faq_list = bot.workspace.embed_faq_questions or []
                if 0 <= idx < len(faq_list):
                    prompt = faq_list[idx]
                else:
                    return
            except (ValueError, IndexError) as exc:
                logger.warning('Invalid Telegram FAQ callback data %r: %s', data, exc)
                return
        else:
            client.answer_callback_query(token, cq_id)
            return

    elif message:
        from_user = message.get("from") or {}
        raw_tg_username = (from_user.get("username") or "").strip()
        raw_first_name = (from_user.get("first_name") or "").strip()
        username = from_user.get("username") or from_user.get("first_name") or ""
        tg_user_label = f"@{raw_tg_username}" if raw_tg_username else raw_first_name
        chat_id = (message.get("chat") or {}).get("id")
        text = (message.get("text") or "").strip()

        if not chat_id or not text:
            return

        session = _get_or_create_session(bot, chat_id, username)
        if not session:
            return

        if username and session.telegram_username != username:
            session.telegram_username = username
            try:
                session.save(update_fields=["telegram_username", "updated_at"])
            except Exception as exc:
                logger.warning("Could not update username for session %s: %s", session.id, exc)

        # Check commands: /start, /reset, /clear
        first_word = text.split()[0].lower()
        if first_word in ("/start", "/reset", "/clear") or first_word.startswith(
            ("/start@", "/reset@", "/clear@")
        ):
            session.messages = []
            try:
                session.save(update_fields=["messages", "updated_at"])
            except Exception as exc:
                logger.warning("Failed to reset session messages: %s", exc)

            greeting = (bot.workspace.embed_greeting or "").strip()
            if not greeting:
                greeting = f"Вітаю! Я помічник воркспейсу «{bot.workspace.name}». Поставте своє запитання."

            faq_list = bot.workspace.embed_faq_questions or []
            reply_markup = None
            if faq_list:
                inline_keyboard = [
                    [{"text": q[:64], "callback_data": f"faq:{i}"}]
                    for i, q in enumerate(faq_list[:10])
                ]
                reply_markup = {"inline_keyboard": inline_keyboard}

            client.send_message(token, chat_id, greeting, reply_markup=reply_markup)
            return

        prompt = text

    # Process prompt via run_chat
    if not prompt or not chat_id:
        return

    if _is_chat_rate_limited(bot.id, chat_id):
        client.send_message(
            token,
            chat_id,
            "Забагато запитів. Спробуйте ще раз за хвилину.",
        )
        return

    model_names = bot.workspace.model_names or []
    if not model_names or not model_names[0]:
        client.send_message(
            token,
            chat_id,
            "Бот наразі налаштовується адміністратором: модель не обрана.",
        )
        return

    model = model_names[0]
    client.send_chat_action(token, chat_id, action="typing")

    # Sliding context window: 12 messages preserve multi-turn context within Ollama RAM limits
    pre_chat_updated_at = session.updated_at
    history = session.messages[-12:] if session.messages else []
    messages = [*history, {"role": "user", "content": prompt}]

    user_part = tg_user_label or f"id:{chat_id}"
    bot_label = f"@{bot.bot_username}" if bot.bot_username else bot.name
    tg_sent_by = f"{user_part} ({bot_label})"[:150] if bot_label else user_part[:150]

    try:
        response = run_chat(
            model=model,
            messages=messages,
            stream=False,
            workspace=bot.workspace,
            user=None,
            sent_by=tg_sent_by,
            channel="telegram",
            prompt=prompt,
        )
    except Exception as exc:
        logger.exception("Error executing run_chat for bot %s: %s", bot.id, exc)
        client.send_message(
            token,
            chat_id,
            "Вибачте, виникла помилка під час обробки вашого запиту.",
        )
        return

    if response.status_code == 200:
        resp_data = response.data if hasattr(response, "data") else {}
        answer = extract_response_from_ollama_payload(resp_data)
        if not answer and isinstance(resp_data, dict):
            answer = (
                resp_data.get("response")
                or (resp_data.get("message") or {}).get("content", "")
                or ""
            )
        if not (answer or "").strip():
            answer = "Вибачте, не вдалося сформувати відповідь. Спробуйте переформулювати запитання."

        log_id = resp_data.get("log_id") if isinstance(resp_data, dict) else None

        try:
            with transaction.atomic():
                locked_session = (
                    TelegramChatSession.objects.select_for_update()
                    .filter(pk=session.pk)
                    .first()
                )
                if locked_session is not None:
                    was_reset = (
                        pre_chat_updated_at is not None
                        and locked_session.updated_at > pre_chat_updated_at
                        and locked_session.messages == []
                    )
                    if not was_reset:
                        live_history = list(locked_session.messages or [])
                        new_messages = [
                            *live_history,
                            {"role": "user", "content": prompt},
                            {"role": "assistant", "content": answer},
                        ]
                        locked_session.messages = new_messages[-12:]
                        locked_session.save(update_fields=["messages", "updated_at"])
        except Exception as exc:
            logger.warning("Failed to save session messages for chat %s: %s", chat_id, exc)

        reply_markup = None
        if log_id:
            sig = _sign_telegram_feedback(bot.id, chat_id, log_id)
            reply_markup = {
                "inline_keyboard": [
                    [
                        {"text": "👍 Корисно", "callback_data": f"fb:{log_id}:up:{sig}"},
                        {"text": "👎 Не допомогло", "callback_data": f"fb:{log_id}:down:{sig}"},
                        {"text": "🙋 До людини", "callback_data": f"fb:{log_id}:handoff:{sig}"},
                    ]
                ]
            }

        client.send_message(token, chat_id, answer, reply_markup=reply_markup)
    else:
        error_msg = "Вибачте, виникла помилка під час обробки вашого запиту."
        if (
            hasattr(response, "data")
            and isinstance(response.data, dict)
            and "error" in response.data
        ):
            error_msg = response.data["error"]
        client.send_message(token, chat_id, error_msg)
