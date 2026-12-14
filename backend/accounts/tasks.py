"""Celery tasks for accounts app."""
from celery import shared_task
from django.core.management import call_command


@shared_task
def flush_expired_tokens():
    """Remove expired SimpleJWT OutstandingToken/BlacklistedToken rows."""
    call_command('flushexpiredtokens')
