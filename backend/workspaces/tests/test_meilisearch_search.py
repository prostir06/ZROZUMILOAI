"""Unit-тести Meilisearch Open edX пошуку."""
from unittest.mock import MagicMock, patch

from django.test import SimpleTestCase, override_settings

from workspaces.models import Workspace
from workspaces.rag.meilisearch_search import (
    build_course_filter,
    extract_openedx_hit_text,
    normalize_meilisearch_url,
    resolve_meilisearch_indexes,
    search_openedx_meilisearch,
    validate_meilisearch_url,
)


class MeilisearchHelperTests(SimpleTestCase):
    def test_normalize_meilisearch_url_adds_https(self):
        self.assertEqual(
            normalize_meilisearch_url('meilisearch.example.com'),
            'https://meilisearch.example.com',
        )

    def test_normalize_meilisearch_url_local_openedx_uses_http(self):
        self.assertEqual(
            normalize_meilisearch_url('meilisearch.local.openedx.io'),
            'http://meilisearch.local.openedx.io',
        )

    def test_normalize_meilisearch_url_rewrites_local_https_to_http(self):
        self.assertEqual(
            normalize_meilisearch_url('https://meilisearch.local.openedx.io'),
            'http://meilisearch.local.openedx.io',
        )
        self.assertEqual(
            normalize_meilisearch_url('https://meili.local.edly.io'),
            'http://meili.local.edly.io',
        )

    def test_normalize_meilisearch_url_keeps_public_edly_https(self):
        self.assertEqual(
            normalize_meilisearch_url('https://lms.edly.io'),
            'https://lms.edly.io',
        )

    def test_normalize_meilisearch_url_handles_bare_host_port(self):
        self.assertEqual(
            normalize_meilisearch_url('search.local.openedx.io:7700'),
            'http://search.local.openedx.io:7700',
        )
        self.assertEqual(
            normalize_meilisearch_url('search.example.com:7700'),
            'https://search.example.com:7700',
        )

    def test_validate_meilisearch_url_blocks_ssrf_hosts(self):
        for bad in (
            'http://127.0.0.1:7700',
            'http://169.254.169.254/latest/meta-data/',
            'https://100.64.0.1:7700',
            'http://ollama:11434',
            'http://meili.local.openedx.io:7700',
            'ftp://meili.example.com',
        ):
            with self.assertRaises(ValueError):
                validate_meilisearch_url(bad)

    @patch(
        'workspaces.rag.meilisearch_http.socket.getaddrinfo',
        side_effect=OSError('DNS resolution failed'),
    )
    def test_validate_meilisearch_url_raises_on_dns_oserror(self, _mock_getaddrinfo):
        with self.assertRaises(ValueError):
            validate_meilisearch_url('https://nonexistent.invalid')

    def test_get_meili_client_blocks_http_redirects(self):
        import requests

        from workspaces.rag.meilisearch_search import _get_meili_client

        _get_meili_client.cache_clear()
        client = _get_meili_client('https://search.example.com', 'k', 2.0)
        redirect_resp = MagicMock(status_code=302)
        with patch.object(
            client._no_redirect_session,
            'request',
            return_value=redirect_resp,
        ) as mock_request:
            with self.assertRaises(requests.exceptions.TooManyRedirects):
                client.http.send_request(requests.post, 'indexes/idx/search', {'q': 'hi'})
        self.assertFalse(mock_request.call_args.kwargs['allow_redirects'])
        redirect_resp.close.assert_called_once()
        _get_meili_client.cache_clear()

    def test_connect_validated_socket_blocks_dns_rebinding_and_pins_public_ip(self):
        from urllib3.exceptions import NewConnectionError

        from workspaces.rag.meilisearch_search import _connect_validated_socket

        conn = MagicMock(
            _dns_host='rebind.example.com',
            host='rebind.example.com',
            port=443,
            timeout=2.0,
            source_address=None,
            socket_options=None,
        )
        with (
            patch(
                'workspaces.rag.meilisearch_http.socket.getaddrinfo',
                return_value=[(2, 1, 6, '', ('169.254.169.254', 443))],
            ),
            patch('workspaces.rag.meilisearch_http.urllib3_conn.create_connection') as mock_conn,
        ):
            with self.assertRaises(NewConnectionError):
                _connect_validated_socket(conn)
            mock_conn.assert_not_called()

        with (
            patch(
                'workspaces.rag.meilisearch_http.socket.getaddrinfo',
                return_value=[(2, 1, 6, '', ('93.184.216.34', 443))],
            ),
            patch('workspaces.rag.meilisearch_http.urllib3_conn.create_connection') as mock_conn,
        ):
            _connect_validated_socket(conn)
            mock_conn.assert_called_once_with(
                ('93.184.216.34', 443),
                2.0,
                source_address=None,
                socket_options=None,
            )

    def test_get_meili_client_warns_when_send_request_missing(self):
        from workspaces.rag.meilisearch_search import _get_meili_client

        _get_meili_client.cache_clear()
        fake_client = MagicMock()
        fake_client.http.send_request = None
        with (
            patch('workspaces.rag.meilisearch_http.meilisearch.Client', return_value=fake_client),
            self.assertLogs('workspaces.rag.meilisearch_http', level='WARNING') as captured,
        ):
            _get_meili_client('https://search.example.com', 'k', 2.0)
        self.assertTrue(any('redirect protection unavailable' in msg for msg in captured.output))
        _get_meili_client.cache_clear()

    @patch('workspaces.rag.meilisearch_http.socket.getaddrinfo')
    def test_validate_meilisearch_url_blocks_dns_resolving_to_private_or_metadata_ip(
        self, mock_getaddrinfo,
    ):
        mock_getaddrinfo.return_value = [
            (2, 1, 6, '', ('169.254.169.254', 443)),
        ]
        with self.assertRaises(ValueError):
            validate_meilisearch_url('https://169.254.169.254.nip.io')

        mock_getaddrinfo.return_value = [
            (2, 1, 6, '', ('93.184.216.34', 443)),
        ]
        self.assertEqual(
            validate_meilisearch_url('https://search.example.com'),
            'https://search.example.com',
        )

    @patch('workspaces.rag.meilisearch_http.socket.getaddrinfo')
    def test_resolve_meilisearch_credentials_blocks_unsafe_url_at_runtime(
        self, mock_getaddrinfo,
    ):
        from workspaces.rag.meilisearch_search import resolve_meilisearch_credentials

        mock_getaddrinfo.return_value = [
            (2, 1, 6, '', ('127.0.0.1', 443)),
        ]
        ws = Workspace(
            meilisearch_url='https://127.0.0.1.sslip.io',
            meilisearch_api_key='enc:v1:invalid',
        )
        url, key = resolve_meilisearch_credentials(ws)
        self.assertEqual((url, key), ('', ''))

    def test_resolve_indexes_with_prefix(self):
        workspace = Workspace(
            meilisearch_index_prefix='tutor_',
            meilisearch_indexes=['course_info', 'courseware_content'],
        )
        self.assertEqual(
            resolve_meilisearch_indexes(workspace),
            ['tutor_course_info', 'tutor_courseware_content'],
        )

    def test_resolve_indexes_full_uid(self):
        workspace = Workspace(
            meilisearch_index_prefix='tutor_',
            meilisearch_indexes=['tutor_course_info'],
        )
        self.assertEqual(
            resolve_meilisearch_indexes(workspace),
            ['tutor_course_info'],
        )

    @override_settings(MEILISEARCH_INDEX_PREFIX='tutor_')
    def test_resolve_default_indexes(self):
        workspace = Workspace(meilisearch_indexes=[])
        self.assertEqual(
            resolve_meilisearch_indexes(workspace),
            ['tutor_course_info', 'tutor_courseware_content'],
        )

    def test_extract_openedx_hit_text(self):
        hit = {
            'course': 'course-v1:ORG+COURSE+RUN',
            'content': {
                'display_name': 'Вступ',
                'overview': '<p>Опис <strong>курсу</strong></p>',
            },
        }
        text = extract_openedx_hit_text(hit)
        self.assertIn('Вступ', text)
        self.assertIn('Опис курсу', text)
        self.assertNotIn('<p>', text)

    def test_build_course_filter_for_courseware(self):
        self.assertEqual(
            build_course_filter('course-v1:X', 'tutor_courseware_content'),
            'course = "course-v1:X"',
        )

    def test_build_course_filter_rejects_injection(self):
        """Спецсимволи filter DSL відхиляються."""
        self.assertIsNone(
            build_course_filter('x" OR course = "y', 'tutor_courseware_content'),
        )
        self.assertIsNone(
            build_course_filter('evil OR 1=1', 'tutor_course_info'),
        )

    def test_sanitize_accepts_openedx_course_id(self):
        from workspaces.rag.meilisearch_search import sanitize_meilisearch_course_id

        self.assertEqual(
            sanitize_meilisearch_course_id('course-v1:ORG+COURSE+RUN'),
            'course-v1:ORG+COURSE+RUN',
        )

    def test_sanitize_rejects_non_string(self):
        from workspaces.rag.meilisearch_search import sanitize_meilisearch_course_id

        self.assertIsNone(sanitize_meilisearch_course_id(None))
        self.assertIsNone(sanitize_meilisearch_course_id(123))



class MeilisearchSearchTests(SimpleTestCase):
    @override_settings(MEILISEARCH_ALLOW_PRIVATE_URLS=True)
    @patch('workspaces.rag.meilisearch_http.meilisearch.Client')
    def test_search_returns_ranked_chunks(self, mock_client_cls):
        workspace = Workspace(
            search_source=Workspace.SearchSource.MEILISEARCH,
            meilisearch_url='https://meilisearch.local.openedx.io',
            meilisearch_api_key='test-key',
            meilisearch_index_prefix='tutor_',
            meilisearch_indexes=['course_info'],
        )

        mock_index = MagicMock()
        mock_index.search.return_value = {
            'hits': [{
                'display_name': 'Demo Course',
                'content': {'overview': 'About demo'},
                '_rankingScore': 0.91,
                'course': 'course-v1:OpenedX+DemoX+DemoCourse',
            }],
        }
        mock_client = MagicMock()
        mock_client.index.return_value = mock_index
        mock_client_cls.return_value = mock_client

        results = search_openedx_meilisearch(workspace, 'demo course', top_k=2)

        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]['document_name'], 'Demo Course')
        self.assertIn('About demo', results[0]['content'])
        mock_index.search.assert_called_once()

    def test_search_skipped_for_internal_source(self):
        workspace = Workspace(search_source=Workspace.SearchSource.INTERNAL)
        self.assertEqual(search_openedx_meilisearch(workspace, 'test'), [])

    @override_settings(MEILISEARCH_ALLOW_PRIVATE_URLS=True)
    @patch('workspaces.rag.meilisearch_http.meilisearch.Client')
    def test_invalid_course_id_fails_closed_without_querying_meilisearch(self, mock_client_cls):
        workspace = Workspace(
            search_source=Workspace.SearchSource.MEILISEARCH,
            meilisearch_url='https://meilisearch.local.openedx.io',
            meilisearch_api_key='test-key',
            meilisearch_index_prefix='tutor_',
            meilisearch_indexes=['course_info'],
            meilisearch_course_id='course-v1:bad id with spaces',
        )

        results = search_openedx_meilisearch(workspace, 'demo course', top_k=3)

        self.assertEqual(results, [])
        mock_client_cls.assert_not_called()

    def test_serializers_reject_invalid_course_id(self):
        from rest_framework import serializers as drf_serializers

        from workspaces.serializers import WidgetTokenCreateSerializer, WorkspaceSerializer

        ws_ser = WorkspaceSerializer()
        with self.assertRaises(drf_serializers.ValidationError):
            ws_ser.validate_meilisearch_course_id('bad course id!')

        tok_ser = WidgetTokenCreateSerializer(
            data={'label': 'Tok', 'openedx_course_id': 'x" OR 1=1'},
        )
        self.assertFalse(tok_ser.is_valid())
        self.assertIn('openedx_course_id', tok_ser.errors)
