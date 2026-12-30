"""PostgreSQL backup and restore engine."""
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Dict, Optional, Union

logger = logging.getLogger(__name__)

_PG_IDENT_RE = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*$')
_DISALLOWED_PSQL_META_RE = re.compile(r'^\s*\\!')
_COPY_STDIN_RE = re.compile(r'^\s*COPY\b.*\bFROM\s+stdin\s*;?\s*$', re.IGNORECASE)


def _sanitize_psql_stderr(raw: str) -> str:
    """Відфільтрувати DETAIL/CONTEXT-рядки psql, щоб не логувати дані рядків дампа."""
    if not raw:
        return ''
    safe_lines = [
        line for line in raw.splitlines()
        if not line.lstrip().startswith(('DETAIL:', 'CONTEXT:'))
    ]
    return '\n'.join(safe_lines)[:500]


def quote_pg_ident(ident: str) -> str:
    """Екранувати ідентифікатор PostgreSQL (без метакоманд psql)."""
    name = (ident or '').strip()
    if not _PG_IDENT_RE.fullmatch(name):
        raise ValueError("Недопустиме ім'я користувача БД")
    return f'"{name}"'


def run_psql(
    db_config: Dict[str, Any],
    *extra_args: str,
    timeout: int = 300,
) -> subprocess.CompletedProcess:
    """Виконати команду psql з налаштуваннями БД."""
    env = os.environ.copy()
    env['PGPASSWORD'] = db_config.get('PASSWORD', '')

    command = [
        'psql',
        '-h', db_config.get('HOST', 'localhost'),
        '-p', str(db_config.get('PORT', '5432')),
        '-U', db_config.get('USER', ''),
        '-d', db_config.get('NAME', ''),
        '-v', 'ON_ERROR_STOP=1',
        *extra_args,
    ]

    try:
        result = subprocess.run(
            command,
            env=env,
            capture_output=True,
            text=True,
            check=False,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        logger.error('psql timed out after %ss', timeout)
        raise RuntimeError('psql перевищив ліміт часу') from exc
    except OSError as exc:
        logger.error('psql unavailable: %s', exc)
        raise RuntimeError('psql недоступний') from exc

    if result.returncode != 0:
        logger.error(
            'psql failed (rc=%s): %s',
            result.returncode,
            (result.stderr or '')[:500],
        )
        raise RuntimeError('psql завершився з помилкою')

    return result


def dump_postgresql(
    target_filepath: Union[Path, str],
    db_config: Dict[str, Any],
    timeout: int = 300,
) -> None:
    """Створити дамп бази даних PostgreSQL через pg_dump."""
    env = os.environ.copy()
    env['PGPASSWORD'] = db_config.get('PASSWORD', '')

    command = [
        'pg_dump',
        '-h', db_config.get('HOST', 'localhost'),
        '-p', str(db_config.get('PORT', '5432')),
        '-U', db_config.get('USER', ''),
        '-d', db_config.get('NAME', ''),
        '-f', str(target_filepath),
        '--clean',
        '--if-exists',
        '--no-owner',
        '--no-acl',
    ]

    try:
        result = subprocess.run(
            command,
            env=env,
            capture_output=True,
            text=True,
            check=False,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        logger.error('pg_dump timed out after %ss', timeout)
        raise RuntimeError('pg_dump перевищив ліміт часу') from exc
    except OSError as exc:
        logger.error('pg_dump unavailable: %s', exc)
        raise RuntimeError('pg_dump недоступний') from exc

    if result.returncode != 0:
        logger.error(
            'pg_dump failed (rc=%s): %s',
            result.returncode,
            (result.stderr or '')[:500],
        )
        raise RuntimeError('pg_dump завершився з помилкою')


def _stream_restore_psql(
    filepath: Union[Path, str],
    db_config: Dict[str, Any],
    quoted_user: str,
    timeout: int = 300,
) -> None:
    """Потокове відновлення через stdin psql без блокування pipe-буферів."""
    env = os.environ.copy()
    env['PGPASSWORD'] = db_config.get('PASSWORD', '')

    command = [
        'psql',
        '-q',
        '-h', db_config.get('HOST', 'localhost'),
        '-p', str(db_config.get('PORT', '5432')),
        '-U', db_config.get('USER', ''),
        '-d', db_config.get('NAME', ''),
        '-v', 'ON_ERROR_STOP=1',
    ]

    with tempfile.TemporaryFile(mode='w+t', encoding='utf-8', errors='replace') as err_file:
        try:
            proc = subprocess.Popen(
                command,
                env=env,
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=err_file,
                text=True,
            )
        except OSError as exc:
            logger.error('psql unavailable: %s', exc)
            raise RuntimeError('psql недоступний') from exc

        timed_out = threading.Event()

        def _on_timeout() -> None:
            timed_out.set()
            try:
                proc.kill()
            except OSError as exc:
                logger.debug('psql kill on timeout skipped: %s', exc)

        watchdog = threading.Timer(timeout, _on_timeout)
        watchdog.daemon = True
        watchdog.start()

        try:
            assert proc.stdin is not None
            try:
                proc.stdin.write('BEGIN;\n')
                proc.stdin.write('DROP SCHEMA IF EXISTS public CASCADE;\n')
                proc.stdin.write('CREATE SCHEMA public;\n')
                proc.stdin.write(f'GRANT ALL ON SCHEMA public TO {quoted_user};\n')
                proc.stdin.write('GRANT ALL ON SCHEMA public TO public;\n')
                in_copy = False
                with Path(filepath).open('r', encoding='utf-8', errors='replace') as src:
                    for line in src:
                        if in_copy:
                            if line.rstrip('\r\n') == r'\.':
                                in_copy = False
                        else:
                            if _DISALLOWED_PSQL_META_RE.match(line):
                                raise ValueError('Недозволена мета-команда psql у дампі')
                            if _COPY_STDIN_RE.match(line):
                                in_copy = True
                        proc.stdin.write(line)
                proc.stdin.write('\nCOMMIT;\n')
            except BrokenPipeError:
                pass  # psql завершив роботу завчасно; нижче перевіряємо returncode та stderr
            finally:
                try:
                    proc.stdin.close()
                except OSError as exc:
                    logger.debug('psql stdin close skipped: %s', exc)
            proc.wait()
        except BaseException:
            try:
                proc.kill()
            except OSError as exc:
                logger.debug('psql kill on cleanup skipped: %s', exc)
            proc.wait()
            raise
        finally:
            watchdog.cancel()

        if timed_out.is_set():
            logger.error('psql timed out after %ss', timeout)
            raise RuntimeError('psql перевищив ліміт часу')

        if proc.returncode != 0:
            err_file.seek(0)
            raw_err = err_file.read(4096)
            logger.error(
                'psql failed (rc=%s): %s',
                proc.returncode,
                _sanitize_psql_stderr(raw_err),
            )
            raise RuntimeError('psql завершився з помилкою')


def restore_postgresql(
    filepath: Union[Path, str],
    db_config: Dict[str, Any],
    backup_dir: Optional[Union[Path, str]] = None,
    run_psql_fn: Optional[Callable[..., Any]] = None,
) -> None:
    """
    DROP + restore в одному psql-скрипті з транзакцією.

    Якщо restore падає — ROLLBACK, схема не лишається порожньою.
    """
    db_user = db_config.get('USER', '')
    quoted_user = quote_pg_ident(db_user)

    if run_psql_fn is None:
        _stream_restore_psql(filepath, db_config, quoted_user)
        return

    target_dir = Path(backup_dir) if backup_dir else Path(filepath).parent
    combined = target_dir / f'.restore_tmp_{datetime.now().strftime("%Y%m%d%H%M%S%f")}.sql'

    try:
        with combined.open('w', encoding='utf-8') as out:
            out.write('BEGIN;\n')
            out.write('DROP SCHEMA IF EXISTS public CASCADE;\n')
            out.write('CREATE SCHEMA public;\n')
            out.write(f'GRANT ALL ON SCHEMA public TO {quoted_user};\n')
            out.write('GRANT ALL ON SCHEMA public TO public;\n')
            with Path(filepath).open('r', encoding='utf-8', errors='replace') as src:
                shutil.copyfileobj(src, out)
            out.write('\nCOMMIT;\n')
        run_psql_fn('-v', 'ON_ERROR_STOP=1', '-f', str(combined))
    finally:
        try:
            combined.unlink(missing_ok=True)
        except OSError as exc:
            logger.warning('Failed to remove temp SQL restore file %s: %s', combined, exc)
