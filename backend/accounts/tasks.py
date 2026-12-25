"""Celery tasks for accounts app."""
from celery import shared_task
from django.core.management import call_command
from django.db import OperationalError


@shared_task(
    autoretry_for=(OperationalError,),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=3,
    soft_time_limit=120,
    time_limit=150,
)
def flush_expired_tokens():
    """Remove expired SimpleJWT OutstandingToken/BlacklistedToken rows."""
    call_command('flushexpiredtokens')
