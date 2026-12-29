"""Спільний SSRF-безпечний HTTP-транспорт (connect-time DNS pinning + multi-IP failover)."""
import ipaddress
import socket

from django.conf import settings
from requests.adapters import HTTPAdapter
from urllib3.connection import HTTPConnection, HTTPSConnection
from urllib3.connectionpool import HTTPConnectionPool, HTTPSConnectionPool
from urllib3.exceptions import ConnectTimeoutError, NameResolutionError, NewConnectionError
from urllib3.poolmanager import PoolManager
from urllib3.util import connection as urllib3_conn

INTERNAL_SERVICE_HOSTS = frozenset({
    'localhost',
    'backend',
    'db',
    'postgres',
    'redis',
    'ollama',
    'worker',
    'beat',
    'telegram_poller',
    'frontend',
    'caddy',
})


def is_forbidden_ip(ip) -> bool:
    """Перевірити, чи належить IP до приватного, loopback, link-local, multicast або reserved діапазону."""
    return (
        not ip.is_global
        or ip.is_multicast
        or ip.is_unspecified
    )


def connect_validated_socket(
    conn,
    *,
    allow_private_setting: str,
    service_label: str,
    getaddrinfo_fn=socket.getaddrinfo,
    create_connection_fn=urllib3_conn.create_connection,
):
    """
    Резолвити DNS один раз, перевірити всі IP та підключитись із multi-IP failover.

    Запобігає DNS rebinding: сокет відкривається напряму до перевірених IP.
    """
    host = conn._dns_host
    if not getattr(settings, allow_private_setting, False):
        try:
            addr_infos = getaddrinfo_fn(host, conn.port, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise NameResolutionError(conn.host, conn, exc) from exc
        if not addr_infos:
            raise NewConnectionError(conn, f'Cannot resolve {service_label} host: {host}')

        validated_ips = []
        seen = set()
        for info in addr_infos:
            ip_str = info[4][0].split('%', 1)[0]
            if is_forbidden_ip(ipaddress.ip_address(ip_str)):
                raise NewConnectionError(
                    conn,
                    f'Підключення до забороненої IP-адреси {service_label} заблоковано',
                )
            if ip_str not in seen:
                seen.add(ip_str)
                validated_ips.append(ip_str)
        target_hosts = validated_ips
    else:
        target_hosts = [host]

    last_exc = None
    for target_host in target_hosts:
        try:
            return create_connection_fn(
                (target_host, conn.port),
                conn.timeout,
                source_address=conn.source_address,
                socket_options=conn.socket_options,
            )
        except socket.gaierror as exc:
            last_exc = NameResolutionError(conn.host, conn, exc)
        except TimeoutError as exc:
            last_exc = ConnectTimeoutError(
                conn,
                f'Connection to {conn.host} timed out. (connect timeout={conn.timeout})',
            )
            last_exc.__cause__ = exc
        except OSError as exc:
            last_exc = NewConnectionError(conn, f'Failed to establish a new connection: {exc}')
            last_exc.__cause__ = exc

    raise last_exc


def make_ssrf_safe_adapter(connect_fn) -> type[HTTPAdapter]:
    """Створити HTTPAdapter, що використовує connect_fn для HTTP і HTTPS пулів."""

    class _SSRFSafeHTTPConnection(HTTPConnection):
        def _new_conn(self) -> socket.socket:
            return connect_fn(self)

    class _SSRFSafeHTTPSConnection(HTTPSConnection):
        def _new_conn(self) -> socket.socket:
            return connect_fn(self)

    class _SSRFSafeHTTPPool(HTTPConnectionPool):
        ConnectionCls = _SSRFSafeHTTPConnection

    class _SSRFSafeHTTPSPool(HTTPSConnectionPool):
        ConnectionCls = _SSRFSafeHTTPSConnection

    class _SSRFSafeHTTPAdapter(HTTPAdapter):
        def init_poolmanager(self, connections, maxsize, block=False, **pool_kwargs):
            self.poolmanager = PoolManager(
                num_pools=connections,
                maxsize=maxsize,
                block=block,
                **pool_kwargs,
            )
            self.poolmanager.pool_classes_by_scheme = {
                'http': _SSRFSafeHTTPPool,
                'https': _SSRFSafeHTTPSPool,
            }

    return _SSRFSafeHTTPAdapter
