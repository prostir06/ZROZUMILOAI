"""Tests for Telegram Update handlers."""
from unittest.mock import MagicMock, patch

from django.db import DatabaseError
from django.test import TestCase
from rest_framework.response import Response

from chats.models import WorkspaceChatLog
from workspaces.models import TelegramBot, TelegramChatSession, Workspace
from workspaces.telegram.handlers import _sign_telegram_feedback, handle_telegram_update


class TelegramHandlerTests(TestCase):
    def setUp(self):
        self.workspace = Workspace.objects.create(
            name="Підтримка Студентів",
            embed_greeting="Привіт! Чим можу допомогти?",
            embed_faq_questions=["Розклад занять", "Як отримати довідку?"],
            model_names=["llama3"],
        )
        self.bot = TelegramBot.objects.create(
            name="HelpBot",
            workspace=self.workspace,
            bot_username="help_bot",
        )
        self.bot.set_token("123456:SECRET")
        self.bot.save()
        self.client_mock = MagicMock()

    def test_unassigned_bot_reply(self):
        unassigned_bot = TelegramBot.objects.create(name="OrphanBot")
        unassigned_bot.set_token("999999:SECRET")
        unassigned_bot.save()

        update = {
            "update_id": 1,
            "message": {
                "message_id": 10,
                "chat": {"id": 12345},
                "from": {"id": 12345, "username": "user1"},
                "text": "Привіт",
            },
        }

        handle_telegram_update(unassigned_bot, update, client=self.client_mock)
        self.client_mock.send_message.assert_called_once()
        args, kwargs = self.client_mock.send_message.call_args
        self.assertIn("налаштовується", kwargs.get("text", "") or args[2])

    def test_start_command_resets_session_and_sends_greeting_with_faq(self):
        # Pre-existing session with messages
        session = TelegramChatSession.objects.create(
            bot=self.bot,
            telegram_chat_id=12345,
            telegram_username="user1",
            messages=[{"role": "user", "content": "попереднє повідомлення"}],
        )

        update = {
            "update_id": 2,
            "message": {
                "message_id": 11,
                "chat": {"id": 12345},
                "from": {"id": 12345, "username": "user1"},
                "text": "/start",
            },
        }

        handle_telegram_update(self.bot, update, client=self.client_mock)

        session.refresh_from_db()
        self.assertEqual(session.messages, [])

        self.client_mock.send_message.assert_called_once()
        args, kwargs = self.client_mock.send_message.call_args
        sent_text = kwargs.get("text") or args[2]
        self.assertEqual(sent_text, "Привіт! Чим можу допомогти?")

        markup = kwargs.get("reply_markup")
        self.assertIsNotNone(markup)
        inline_kb = markup["inline_keyboard"]
        self.assertEqual(len(inline_kb), 2)
        self.assertEqual(inline_kb[0][0]["text"], "Розклад занять")
        self.assertEqual(inline_kb[0][0]["callback_data"], "faq:0")
        self.assertEqual(inline_kb[1][0]["text"], "Як отримати довідку?")
        self.assertEqual(inline_kb[1][0]["callback_data"], "faq:1")

    def test_reset_command_clears_session(self):
        session = TelegramChatSession.objects.create(
            bot=self.bot,
            telegram_chat_id=12345,
            telegram_username="user1",
            messages=[{"role": "user", "content": "hello"}],
        )

        update = {
            "update_id": 3,
            "message": {
                "message_id": 12,
                "chat": {"id": 12345},
                "from": {"id": 12345, "username": "user1"},
                "text": "/reset",
            },
        }

        handle_telegram_update(self.bot, update, client=self.client_mock)
        session.refresh_from_db()
        self.assertEqual(session.messages, [])
        self.client_mock.send_message.assert_called_once()

    @patch("workspaces.telegram.handlers.run_chat")
    def test_text_message_calls_run_chat_and_saves_history_and_feedback(self, mock_run_chat):
        log = WorkspaceChatLog.objects.create(
            workspace=self.workspace,
            prompt="Де знайти розклад?",
            response="Розклад знаходиться на сайті університету.",
        )
        mock_run_chat.return_value = Response(
            {
                "message": {"content": "Розклад знаходиться на сайті університету."},
                "log_id": log.id,
            },
            status=200,
        )

        update = {
            "update_id": 4,
            "message": {
                "message_id": 13,
                "chat": {"id": 12345},
                "from": {"id": 12345, "username": "student"},
                "text": "Де знайти розклад?",
            },
        }

        handle_telegram_update(self.bot, update, client=self.client_mock)

        # Verified typing indicator
        self.client_mock.send_chat_action.assert_called_once_with(
            "123456:SECRET",
            12345,
            action="typing",
        )

        # Verified run_chat call
        mock_run_chat.assert_called_once()
        _, rkwargs = mock_run_chat.call_args
        self.assertEqual(rkwargs["model"], "llama3")
        self.assertEqual(rkwargs["prompt"], "Де знайти розклад?")
        self.assertEqual(rkwargs["workspace"], self.workspace)
        self.assertEqual(rkwargs["channel"], "telegram")
        self.assertEqual(rkwargs["sent_by"], "@student (@help_bot)")
        self.assertEqual(
            rkwargs["messages"],
            [{"role": "user", "content": "Де знайти розклад?"}],
        )

        # Verified session history updated
        session = TelegramChatSession.objects.get(bot=self.bot, telegram_chat_id=12345)
        self.assertEqual(len(session.messages), 2)
        self.assertEqual(session.messages[0], {"role": "user", "content": "Де знайти розклад?"})
        self.assertEqual(
            session.messages[1],
            {"role": "assistant", "content": "Розклад знаходиться на сайті університету."},
        )

        # Verified message sent with feedback buttons
        self.client_mock.send_message.assert_called_once()
        args, sm_kwargs = self.client_mock.send_message.call_args
        msg_text = sm_kwargs.get("text") or (args[2] if len(args) > 2 else "")
        self.assertEqual(msg_text, "Розклад знаходиться на сайті університету.")
        markup = sm_kwargs.get("reply_markup") or (args[3] if len(args) > 3 else None)
        self.assertIsNotNone(markup)
        kb = markup["inline_keyboard"][0]
        expected_sig = _sign_telegram_feedback(self.bot.id, 12345, log.id)
        self.assertEqual(kb[0]["callback_data"], f"fb:{log.id}:up:{expected_sig}")
        self.assertEqual(kb[1]["callback_data"], f"fb:{log.id}:down:{expected_sig}")
        self.assertEqual(kb[2]["callback_data"], f"fb:{log.id}:handoff:{expected_sig}")

    @patch("workspaces.telegram.handlers.run_chat")
    def test_text_message_error_response(self, mock_run_chat):
        mock_run_chat.return_value = Response(
            {"error": "Сервер перевантажений, спробуйте пізніше."},
            status=429,
        )

        update = {
            "update_id": 5,
            "message": {
                "message_id": 14,
                "chat": {"id": 12345},
                "from": {"id": 12345, "username": "student"},
                "text": "Тест помилки",
            },
        }

        handle_telegram_update(self.bot, update, client=self.client_mock)
        self.client_mock.send_message.assert_called_once()
        args, kwargs = self.client_mock.send_message.call_args
        msg_text = kwargs.get("text") or (args[2] if len(args) > 2 else "")
        self.assertIn("перевантажений", msg_text)

    def test_feedback_callback_up(self):
        log = WorkspaceChatLog.objects.create(
            workspace=self.workspace,
            channel="telegram",
            prompt="Питання",
            response="Відповідь",
        )
        sig = _sign_telegram_feedback(self.bot.id, 12345, log.id)

        update = {
            "update_id": 6,
            "callback_query": {
                "id": "cq_up_1",
                "from": {"id": 12345, "username": "student"},
                "message": {"message_id": 100, "chat": {"id": 12345}},
                "data": f"fb:{log.id}:up:{sig}",
            },
        }

        handle_telegram_update(self.bot, update, client=self.client_mock)

        log.refresh_from_db()
        self.assertEqual(log.feedback, "up")
        self.assertFalse(log.needs_handoff)

        self.client_mock.answer_callback_query.assert_called_once_with(
            "123456:SECRET",
            "cq_up_1",
            text="Дякуємо за відгук!",
        )
        self.client_mock.edit_message_reply_markup.assert_called_once_with(
            "123456:SECRET",
            12345,
            100,
            reply_markup={"inline_keyboard": []},
        )

    def test_feedback_callback_handoff(self):
        log = WorkspaceChatLog.objects.create(
            workspace=self.workspace,
            channel="telegram",
            prompt="Складне питання",
            response="Не знаю",
        )
        sig = _sign_telegram_feedback(self.bot.id, 12345, log.id)

        update = {
            "update_id": 7,
            "callback_query": {
                "id": "cq_ho_1",
                "from": {"id": 12345, "username": "student"},
                "message": {"message_id": 101, "chat": {"id": 12345}},
                "data": f"fb:{log.id}:handoff:{sig}",
            },
        }

        handle_telegram_update(self.bot, update, client=self.client_mock)

        log.refresh_from_db()
        self.assertTrue(log.needs_handoff)

        self.client_mock.answer_callback_query.assert_called_once_with(
            "123456:SECRET",
            "cq_ho_1",
            text="Запит передано фахівцю!",
        )
        self.client_mock.edit_message_reply_markup.assert_called_once_with(
            "123456:SECRET",
            12345,
            101,
            reply_markup={"inline_keyboard": []},
        )

    def test_feedback_callback_rejects_forged_signature_and_web_channel(self):
        tg_log = WorkspaceChatLog.objects.create(
            workspace=self.workspace,
            channel="telegram",
            prompt="TG",
            response="A",
        )
        forged_update = {
            "update_id": 71,
            "callback_query": {
                "id": "cq_bad",
                "from": {"id": 12345, "username": "attacker"},
                "message": {"message_id": 101, "chat": {"id": 12345}},
                "data": f"fb:{tg_log.id}:down:bad_sig",
            },
        }
        handle_telegram_update(self.bot, forged_update, client=self.client_mock)
        tg_log.refresh_from_db()
        self.assertEqual(tg_log.feedback, "")

        web_log = WorkspaceChatLog.objects.create(
            workspace=self.workspace,
            channel="web",
            prompt="Web private",
            response="A",
        )
        web_sig = _sign_telegram_feedback(self.bot.id, 12345, web_log.id)
        web_update = {
            "update_id": 72,
            "callback_query": {
                "id": "cq_web",
                "from": {"id": 12345, "username": "attacker"},
                "message": {"message_id": 102, "chat": {"id": 12345}},
                "data": f"fb:{web_log.id}:down:{web_sig}",
            },
        }
        handle_telegram_update(self.bot, web_update, client=self.client_mock)
        web_log.refresh_from_db()
        self.assertEqual(web_log.feedback, "")

    @patch("workspaces.telegram.handlers.run_chat")
    def test_chat_rate_limit_blocks_spam_per_chat(self, mock_run_chat):
        from django.core.cache import cache
        from django.test import override_settings

        cache.clear()
        mock_run_chat.return_value = Response(
            {"message": {"content": "OK"}, "log_id": 1},
            status=200,
        )
        update = {
            "update_id": 73,
            "message": {
                "message_id": 15,
                "chat": {"id": 55555},
                "from": {"id": 55555, "username": "spammer"},
                "text": "Ping",
            },
        }
        with override_settings(TELEGRAM_CHAT_RATE_LIMIT=1, TELEGRAM_CHAT_RATE_WINDOW_SECONDS=60):
            handle_telegram_update(self.bot, update, client=self.client_mock)
            handle_telegram_update(self.bot, update, client=self.client_mock)

        mock_run_chat.assert_called_once()
        last_call = self.client_mock.send_message.call_args_list[-1]
        self.assertIn("Забагато запитів", last_call.args[2])

    @patch("workspaces.telegram.handlers.run_chat")
    def test_faq_callback_query(self, mock_run_chat):
        mock_run_chat.return_value = Response(
            {
                "response": "Розклад занять: понеділок-п'ятниця 9:00 - 16:00.",
                "log_id": 99,
            },
            status=200,
        )

        update = {
            "update_id": 8,
            "callback_query": {
                "id": "cq_faq_0",
                "from": {"id": 12345, "username": "student"},
                "message": {"message_id": 102, "chat": {"id": 12345}},
                "data": "faq:0",
            },
        }

        handle_telegram_update(self.bot, update, client=self.client_mock)

        self.client_mock.answer_callback_query.assert_called_once_with(
            "123456:SECRET",
            "cq_faq_0",
        )
        mock_run_chat.assert_called_once()
        _, rkwargs = mock_run_chat.call_args
        self.assertEqual(rkwargs["prompt"], "Розклад занять")

    @patch("workspaces.telegram.handlers.run_chat")
    def test_run_chat_exception_gracefully_handled(self, mock_run_chat):
        mock_run_chat.side_effect = RuntimeError("Ollama connection broke")

        update = {
            "update_id": 9,
            "message": {
                "message_id": 200,
                "chat": {"id": 12345},
                "from": {"id": 12345, "username": "student"},
                "text": "Як справи?",
            },
        }

        # Should not raise exception
        handle_telegram_update(self.bot, update, client=self.client_mock)

        self.client_mock.send_message.assert_called_once_with(
            "123456:SECRET",
            12345,
            "Вибачте, виникла помилка під час обробки вашого запиту.",
        )

    @patch("workspaces.telegram.handlers.save_log_feedback")
    def test_feedback_callback_exception_handled(self, mock_save_feedback):
        mock_save_feedback.side_effect = Exception("DB error saving feedback")
        log = WorkspaceChatLog.objects.create(
            workspace=self.workspace,
            prompt="Тестове питання",
            response="Тестова відповідь",
        )

        update = {
            "update_id": 10,
            "callback_query": {
                "id": "cq_err_1",
                "from": {"id": 12345, "username": "student"},
                "message": {"message_id": 103, "chat": {"id": 12345}},
                "data": f"fb:{log.id}:up",
            },
        }

        # Should not raise exception, answers callback query gracefully
        handle_telegram_update(self.bot, update, client=self.client_mock)

        self.client_mock.answer_callback_query.assert_called_once_with(
            "123456:SECRET",
            "cq_err_1",
            text="Дякуємо за відгук!",
        )

    @patch("workspaces.telegram.handlers.run_chat")
    def test_malformed_faq_callback_logs_warning(self, mock_run_chat):
        update = {
            "update_id": 11,
            "callback_query": {
                "id": "cq_faq_bad",
                "from": {"id": 12345, "username": "student"},
                "message": {"message_id": 104, "chat": {"id": 12345}},
                "data": "faq:not_a_number",
            },
        }

        with self.assertLogs("workspaces.telegram.handlers", level="WARNING") as captured:
            handle_telegram_update(self.bot, update, client=self.client_mock)

        self.client_mock.answer_callback_query.assert_called_once_with(
            "123456:SECRET",
            "cq_faq_bad",
        )
        mock_run_chat.assert_not_called()
        self.assertTrue(
            any("Invalid Telegram FAQ callback data" in msg for msg in captured.output),
        )

    @patch("workspaces.telegram.handlers.run_chat")
    @patch("workspaces.telegram.handlers.TelegramChatSession.objects")
    def test_session_db_error_propagates_while_integrity_error_falls_back(
        self,
        mock_sessions,
        mock_run_chat,
    ):
        from django.db import IntegrityError

        mock_sessions.get_or_create.side_effect = DatabaseError("db down")

        update = {
            "update_id": 12,
            "message": {
                "message_id": 201,
                "chat": {"id": 12345},
                "from": {"id": 12345, "username": "student"},
                "text": "Привіт",
            },
        }

        with self.assertRaises(DatabaseError):
            handle_telegram_update(self.bot, update, client=self.client_mock)

        mock_run_chat.assert_not_called()

        mock_sessions.get_or_create.side_effect = IntegrityError("duplicate key")
        mock_sessions.filter.return_value.first.return_value = None
        handle_telegram_update(self.bot, update, client=self.client_mock)
        mock_sessions.filter.return_value.first.assert_called_once()

    @patch("workspaces.telegram.handlers.run_chat")
    def test_inflight_chat_does_not_contaminate_reset_or_overwrite_concurrent_turn(
        self,
        mock_run_chat,
    ):
        from workspaces.models import TelegramChatSession

        def reset_midflight(**_kwargs):
            # Імітуємо /new під час виконання run_chat (з оновленням updated_at).
            sess = TelegramChatSession.objects.get(
                bot=self.bot,
                telegram_chat_id=12345,
            )
            sess.messages = []
            sess.save(update_fields=["messages", "updated_at"])
            return Response({"message": {"content": "Стара відповідь"}}, status=200)

        mock_run_chat.side_effect = reset_midflight
        update = {
            "update_id": 13,
            "message": {
                "message_id": 202,
                "chat": {"id": 12345},
                "from": {"id": 12345, "username": "student"},
                "text": "Старе питання",
            },
        }
        handle_telegram_update(self.bot, update, client=self.client_mock)

        session = TelegramChatSession.objects.get(bot=self.bot, telegram_chat_id=12345)
        self.assertEqual(session.messages, [])

        def append_concurrent(**_kwargs):
            sess = TelegramChatSession.objects.get(bot=self.bot, telegram_chat_id=12345)
            sess.messages = [{"role": "user", "content": "Паралельне"}]
            sess.save(update_fields=["messages", "updated_at"])
            return Response({"message": {"content": "Друга відповідь"}}, status=200)

        mock_run_chat.side_effect = append_concurrent
        update["update_id"] = 14
        update["message"]["text"] = "Друге питання"
        handle_telegram_update(self.bot, update, client=self.client_mock)

        session.refresh_from_db()
        self.assertEqual(
            [m["content"] for m in session.messages],
            ["Паралельне", "Друге питання", "Друга відповідь"],
        )

    def test_handle_telegram_update_closes_local_client_when_none_passed(self):
        with patch("workspaces.telegram.handlers.TelegramClient") as mock_client_cls:
            ctx_mgr = mock_client_cls.return_value
            ctx_mgr.__enter__.return_value = MagicMock()
            handle_telegram_update(self.bot, {"update_id": 99}, client=None)
        ctx_mgr.__enter__.assert_called_once()
        ctx_mgr.__exit__.assert_called_once()
