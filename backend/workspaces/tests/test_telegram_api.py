from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import DatabaseError
from rest_framework import status
from rest_framework.test import APITestCase

from workspaces.models import TelegramBot, Workspace

User = get_user_model()


class TelegramBotAPITests(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser('admin', 'admin@example.com', 'adminpass')
        self.regular_user = User.objects.create_user('user', 'user@example.com', 'userpass')
        self.workspace = Workspace.objects.create(name='Main WS')
        self.client.force_authenticate(user=self.admin)

    def test_anonymous_and_regular_user_forbidden(self):
        self.client.logout()
        res = self.client.get('/api/telegram-bots/')
        self.assertEqual(res.status_code, status.HTTP_401_UNAUTHORIZED)

        self.client.force_authenticate(user=self.regular_user)
        res = self.client.get('/api/telegram-bots/')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    @patch('workspaces.telegram.client.TelegramClient.get_me')
    def test_create_and_list_telegram_bot(self, mock_get_me):
        mock_get_me.return_value = {'ok': True, 'result': {'username': 'zrozumilo_bot'}}

        payload = {
            'name': 'Довідка',
            'token': '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11',
            'workspace': self.workspace.id,
            'is_active': True,
        }
        res = self.client.post('/api/telegram-bots/', payload)
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res.data['bot_username'], 'zrozumilo_bot')
        self.assertEqual(res.data['token_masked'], '123456:***ew11')
        self.assertNotIn('token', res.data)

        # Check list
        list_res = self.client.get('/api/telegram-bots/')
        self.assertEqual(len(list_res.data), 1)
        self.assertEqual(list_res.data[0]['name'], 'Довідка')
        self.assertEqual(list_res.data[0]['workspace_name'], 'Main WS')

    @patch('workspaces.telegram.client.TelegramClient.get_me')
    def test_verify_token_endpoint(self, mock_get_me):
        mock_get_me.return_value = {'ok': True, 'result': {'username': 'verified_bot'}}
        bot = TelegramBot(name='Bot 1', workspace=self.workspace)
        bot.set_token('12345:validtoken123456789')
        bot.save()

        res = self.client.post(f'/api/telegram-bots/{bot.id}/verify/')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        bot.refresh_from_db()
        self.assertEqual(bot.bot_username, 'verified_bot')
        self.assertEqual(bot.last_error, '')

    def test_workspace_serializer_syncs_telegram_bot_ids(self):
        bot1 = TelegramBot.objects.create(name='Bot 1')
        bot2 = TelegramBot.objects.create(name='Bot 2')

        # Link both bots via workspace update
        ws_res = self.client.patch(
            f'/api/workspaces/{self.workspace.id}/',
            {'telegram_bot_ids': [bot1.id, bot2.id]},
            format='json',
        )
        self.assertEqual(ws_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(ws_res.data.get('telegram_bots', [])), 2)

        bot1.refresh_from_db()
        bot2.refresh_from_db()
        self.assertEqual(bot1.workspace_id, self.workspace.id)
        self.assertEqual(bot2.workspace_id, self.workspace.id)

        # Remove bot1 by passing only bot2
        self.client.patch(
            f'/api/workspaces/{self.workspace.id}/',
            {'telegram_bot_ids': [bot2.id]},
            format='json',
        )
        bot1.refresh_from_db()
        bot2.refresh_from_db()
        self.assertIsNone(bot1.workspace)
        self.assertEqual(bot2.workspace_id, self.workspace.id)

    @patch('workspaces.telegram.client.TelegramClient.get_me', side_effect=RuntimeError('unexpected error'))
    def test_verify_token_handles_unexpected_exception(self, _mock_get_me):
        bot = TelegramBot(name='Bot Err', workspace=self.workspace)
        bot.set_token('12345:validtoken123456789')
        bot.save()

        res = self.client.post(f'/api/telegram-bots/{bot.id}/verify/')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        bot.refresh_from_db()
        self.assertEqual(bot.last_error, 'Помилка мережі Telegram')

    @patch('workspaces.telegram.client.TelegramClient.get_me', return_value={'ok': True, 'result': None})
    def test_verify_token_handles_malformed_result(self, _mock_get_me):
        bot = TelegramBot(name='Bot Malformed', workspace=self.workspace)
        bot.set_token('12345:validtoken123456789')
        bot.save()

        res = self.client.post(f'/api/telegram-bots/{bot.id}/verify/')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        bot.refresh_from_db()
        self.assertEqual(bot.last_error, 'Некоректна відповідь Telegram API')

    @patch(
        'workspaces.telegram.client.TelegramClient.get_me',
        return_value={'ok': True, 'result': {'username': 'ok_bot'}},
    )
    def test_verify_token_handles_database_error_on_save(self, _mock_get_me):
        bot = TelegramBot(name='Bot DB', workspace=self.workspace)
        bot.set_token('12345:validtoken123456789')
        bot.save()

        with patch.object(TelegramBot, 'save', side_effect=DatabaseError('db down')):
            res = self.client.post(f'/api/telegram-bots/{bot.id}/verify/')
        self.assertEqual(res.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)

    @patch('workspaces.telegram.client.TelegramClient.get_me', side_effect=RuntimeError('api down'))
    def test_create_bot_handles_get_me_unexpected_exception(self, _mock_get_me):
        payload = {
            'name': 'Бот при збої Telegram',
            'token': '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11',
            'workspace': self.workspace.id,
            'is_active': True,
        }
        res = self.client.post('/api/telegram-bots/', payload)
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res.data['last_error'], 'api down')

    def test_list_bots_supports_optional_limit_offset_pagination(self):
        TelegramBot.objects.create(workspace=self.workspace, name='Bot A', is_active=False)
        TelegramBot.objects.create(workspace=self.workspace, name='Bot B', is_active=False)

        plain = self.client.get('/api/telegram-bots/')
        self.assertEqual(plain.status_code, status.HTTP_200_OK)
        self.assertIsInstance(plain.data, list)
        self.assertEqual(len(plain.data), 2)

        paginated = self.client.get('/api/telegram-bots/?limit=1')
        self.assertEqual(paginated.status_code, status.HTTP_200_OK)
        self.assertEqual(paginated.data['count'], 2)
        self.assertEqual(len(paginated.data['results']), 1)

    def test_curator_forbidden_from_telegram_bots(self):
        curator = User.objects.create_user('curator_tg', 'c@example.com', 'pass')
        self.workspace.curators.add(curator)
        self.client.force_authenticate(user=curator)
        res = self.client.get('/api/telegram-bots/')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    @patch('workspaces.telegram.client.TelegramClient.get_me')
    def test_patch_keep_or_rotate_token_and_delete(self, mock_get_me):
        mock_get_me.return_value = {'ok': True, 'result': {'username': 'rotated_bot'}}
        bot = TelegramBot(name='Old Name', workspace=self.workspace)
        bot.set_token('111111:ABC-DEF1234ghIkl-zyx57W2v1u123ew11')
        bot.save()

        # PATCH without token keeps existing token
        patch_name = self.client.patch(
            f'/api/telegram-bots/{bot.id}/',
            {'name': 'New Name'},
            format='json',
        )
        self.assertEqual(patch_name.status_code, status.HTTP_200_OK)
        bot.refresh_from_db()
        self.assertEqual(bot.name, 'New Name')
        self.assertEqual(bot.get_token(), '111111:ABC-DEF1234ghIkl-zyx57W2v1u123ew11')

        # PATCH with new token rotates it
        patch_tok = self.client.patch(
            f'/api/telegram-bots/{bot.id}/',
            {'token': '222222:XYZ-DEF1234ghIkl-zyx57W2v1u123ew22'},
            format='json',
        )
        self.assertEqual(patch_tok.status_code, status.HTTP_200_OK)
        bot.refresh_from_db()
        self.assertEqual(bot.get_token(), '222222:XYZ-DEF1234ghIkl-zyx57W2v1u123ew22')

        del_res = self.client.delete(f'/api/telegram-bots/{bot.id}/')
        self.assertEqual(del_res.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(TelegramBot.objects.filter(pk=bot.id).exists())

    def test_verify_tokenless_bot_returns_400(self):
        bot = TelegramBot.objects.create(name='No Token Bot', workspace=self.workspace)
        res = self.client.post(f'/api/telegram-bots/{bot.id}/verify/')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_malformed_token_rejected_on_create_and_patch(self):
        create_res = self.client.post(
            '/api/telegram-bots/',
            {
                'name': 'Bad Token Bot',
                'workspace': self.workspace.id,
                'token': 'not-a-token',
            },
            format='json',
        )
        self.assertEqual(create_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('token', create_res.data)

        bot = TelegramBot(name='Valid Bot', workspace=self.workspace)
        bot.set_token('111111:ABC-DEF1234ghIkl-zyx57W2v1u123ew11')
        bot.save()

        patch_res = self.client.patch(
            f'/api/telegram-bots/{bot.id}/',
            {'token': 'not-a-token'},
            format='json',
        )
        self.assertEqual(patch_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('token', patch_res.data)

    @patch('workspaces.telegram.client.TelegramClient.get_me')
    def test_verify_redacts_raw_token_from_last_error(self, mock_get_me):
        raw_token = '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11'
        mock_get_me.side_effect = RuntimeError(
            f'Request failed for https://api.telegram.org/bot{raw_token}/getMe',
        )
        bot = TelegramBot(name='Leak Check Bot', workspace=self.workspace)
        bot.set_token(raw_token)
        bot.save()

        res = self.client.post(f'/api/telegram-bots/{bot.id}/verify/')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        bot.refresh_from_db()
        self.assertNotIn(raw_token, bot.last_error)
