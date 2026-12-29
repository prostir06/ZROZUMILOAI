"""Unit-тести спільного SSRF-безпечного HTTP-транспорту."""
import ipaddress
import socket
from unittest.mock import MagicMock

from django.test import SimpleTestCase
from urllib3.exceptions import NewConnectionError

from config.ssrf import connect_validated_socket, is_forbidden_ip


class SSRFTransportTests(SimpleTestCase):
    def test_is_forbidden_ip_blocks_private_loopback_link_local(self):
        self.assertTrue(is_forbidden_ip(ipaddress.ip_address('127.0.0.1')))
        self.assertTrue(is_forbidden_ip(ipaddress.ip_address('10.0.0.5')))
        self.assertTrue(is_forbidden_ip(ipaddress.ip_address('169.254.169.254')))
        self.assertFalse(is_forbidden_ip(ipaddress.ip_address('93.184.216.34')))

    def test_connect_validated_socket_blocks_rebinding_to_private_ip(self):
        conn = MagicMock(_dns_host='example.com', port=443, timeout=5)
        getaddrinfo = MagicMock(
            return_value=[
                (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('93.184.216.34', 443)),
                (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('127.0.0.1', 443)),
            ],
        )
        create_conn = MagicMock()

        with self.assertRaises(NewConnectionError):
            connect_validated_socket(
                conn,
                allow_private_setting='OPENAI_COMPAT_ALLOW_PRIVATE_URLS',
                service_label='LLM',
                getaddrinfo_fn=getaddrinfo,
                create_connection_fn=create_conn,
            )
        create_conn.assert_not_called()

    def test_connect_validated_socket_fails_over_across_multiple_public_ips(self):
        conn = MagicMock(
            _dns_host='example.com',
            host='example.com',
            port=443,
            timeout=5,
            source_address=None,
            socket_options=None,
        )
        getaddrinfo = MagicMock(
            return_value=[
                (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('93.184.216.34', 443)),
                (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('93.184.216.35', 443)),
            ],
        )
        ok_sock = MagicMock()
        create_conn = MagicMock(side_effect=[TimeoutError('timed out'), ok_sock])

        sock = connect_validated_socket(
            conn,
            allow_private_setting='OPENAI_COMPAT_ALLOW_PRIVATE_URLS',
            service_label='LLM',
            getaddrinfo_fn=getaddrinfo,
            create_connection_fn=create_conn,
        )

        self.assertIs(sock, ok_sock)
        self.assertEqual(create_conn.call_count, 2)
        self.assertEqual(create_conn.call_args_list[0].args[0], ('93.184.216.34', 443))
        self.assertEqual(create_conn.call_args_list[1].args[0], ('93.184.216.35', 443))
